/**
 * Backend test-suite.
 *   Part A: calls the extraction library directly against the local stand-in server.
 *   Part B: (if the app is running at BASE_URL) calls the real /api routes, downloads the files
 *           and validates them with ffprobe / an image decoder.
 *
 * Run:  RIZ_TEST_ALLOWED_HOSTS=127.0.0.1:4010 npm test
 * For Part B start the app first:  RIZ_TEST_ALLOWED_HOSTS=127.0.0.1:4010 npm run dev
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DIR, ORIGIN, PINS, makeFixtures, startMock } from "./mock-pinterest";

process.env.RIZ_TEST_ALLOWED_HOSTS ||= "127.0.0.1:4010";
process.env.UPSTREAM_TIMEOUT_MS ||= "5000";

import { AppError } from "../src/lib/errors";
import { extractPin, parseUserInput } from "../src/lib/pinterest";

let pass = 0;
let fail = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    failures.push(name);
    console.log(`  ✗ ${name} ${detail}`);
  }
}
async function expectCode(name: string, fn: () => Promise<unknown> | unknown, code: string) {
  try {
    await fn();
    check(name, false, `(no error thrown, expected ${code})`);
  } catch (e) {
    const got = e instanceof AppError ? e.code : String(e);
    check(name, got === code, `(got ${got}, expected ${code})`);
  }
}
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
const fixture = (f: string) => fs.readFileSync(path.join(DIR, f));
const pinUrl = (id: string) => `${ORIGIN}/pin/${id}/`;

async function partA() {
  console.log("\nPART A - extraction library");

  console.log("\n[normal image pin]");
  const img = await extractPin(pinUrl(PINS.image));
  check("type is image", img.type === "image");
  check("picks the /originals/ png, not the 736px jpg", img.mediaUrl.includes("/originals/") && img.format === "png", img.mediaUrl);
  check("reports original resolution 1600x2400", img.width === 1600 && img.height === 2400, `${img.width}x${img.height}`);
  check("reports file size", img.size === fixture("orig.png").length, String(img.size));
  check("ignores the related/decoy pin in the page JSON", !img.mediaUrl.includes("decoy") && img.title === "Test image pin");
  check("filename is pinterest-<id>.png", img.filename === `pinterest-${PINS.image}.png`, img.filename);
  check("no quality warning for a true original", img.note === null, String(img.note));

  console.log("\n[video pin]");
  const vid = await extractPin(pinUrl(PINS.video));
  check("type is video / mp4", vid.type === "video" && vid.format === "mp4");
  check("chooses highest quality (1080x1920) over 720p and HLS", vid.mediaUrl.includes("/1080p/") && vid.width === 1080 && vid.height === 1920, vid.mediaUrl);
  check("reports file size", vid.size === fixture("vid1080.mp4").length, String(vid.size));
  check("has a thumbnail", !!vid.thumbnailUrl);

  console.log("\n[pin.it style short link]");
  const short = await extractPin(`${ORIGIN}/short/good`);
  check("short link resolves to the same pin", short.pinId === PINS.image && short.format === "png", short.pinId);
  await expectCode("short link redirecting to an internal address is refused", () => extractPin(`${ORIGIN}/short/evil`), "UPSTREAM_ERROR");
  await expectCode("dead short link -> NOT_FOUND", () => extractPin(`${ORIGIN}/short/dead`), "NOT_FOUND");

  console.log("\n[URL formats]");
  const fmt = await extractPin(`Check out this pin!! ${pinUrl(PINS.image)} (so pretty)`);
  check("URL embedded in pasted text", fmt.pinId === PINS.image);
  const slug = await extractPin(`${ORIGIN}/pin/some-title--${PINS.image}/?utm_source=x`);
  check("slug-style pin URL with tracking params", slug.pinId === PINS.image);
  check("scheme-less pinterest URL is accepted & upgraded to https", parseUserInput("pinterest.com/pin/123456789012/").protocol === "https:");
  check("regional domains accepted", ["in.pinterest.com", "www.pinterest.co.uk", "pinterest.de", "pinterest.com.au", "br.pinterest.com"].every((h) => parseUserInput(`https://${h}/pin/123456789012/`).hostname === h));
  check("pin.it accepted", parseUserInput("https://pin.it/4AbCdEf").hostname === "pin.it");

  console.log("\n[invalid input]");
  await expectCode("empty input", () => parseUserInput("   "), "EMPTY_INPUT");
  await expectCode("plain text", () => parseUserInput("hello world"), "INVALID_URL");
  await expectCode("ftp:// scheme", () => parseUserInput("ftp://pinterest.com/pin/123456789012/"), "INVALID_URL");
  await expectCode("other website", () => parseUserInput("https://example.com/pin/123456789012/"), "UNSUPPORTED_HOST");
  await expectCode("lookalike host pinterest.com.evil.com", () => parseUserInput("https://pinterest.com.evil.com/pin/123456789012/"), "UNSUPPORTED_HOST");
  await expectCode("lookalike host evilpinterest.com", () => parseUserInput("https://evilpinterest.com/pin/123456789012/"), "UNSUPPORTED_HOST");
  await expectCode("credentials-in-URL trick (host is really evil.com) is rejected", () => parseUserInput("https://pinterest.com@evil.com/pin/123456789012/"), "INVALID_URL");
  await expectCode("localhost / internal IP", () => parseUserInput("http://localhost:8080/pin/123456789012/"), "UNSUPPORTED_HOST");
  await expectCode("board URL (not a pin)", () => extractPin(`${ORIGIN}/someuser/some-board/`), "NOT_A_PIN");

  console.log("\n[unavailable pins]");
  await expectCode("deleted pin (HTTP 404)", () => extractPin(pinUrl(PINS.deleted)), "NOT_FOUND");
  await expectCode("pin page with no media", () => extractPin(pinUrl(PINS.noMedia)), "NO_MEDIA");
  await expectCode("page JSON that only holds OTHER pins is not trusted", () => extractPin(pinUrl(PINS.decoyOnly)), "NO_MEDIA");
  await expectCode("unknown pin id", () => extractPin(pinUrl("424242424242")), "NOT_FOUND");

  console.log("\n[fallback strategies]");
  const meta = await extractPin(pinUrl(PINS.metaOnly));
  check("meta-tag fallback upgrades 736px jpg -> /originals/ png", meta.mediaUrl.includes("/originals/") && meta.format === "png", meta.mediaUrl);
  check("og:title entities decoded", meta.title === "Meta & fallback", String(meta.title));
  const api = await extractPin(pinUrl(PINS.apiOnly));
  check("JSON-endpoint fallback works when page has no embedded JSON", api.title === "API pin" && api.width === 1600, `${api.title} ${api.width}`);
  const hls = await extractPin(pinUrl(PINS.hlsOnly));
  check("HLS-only pin: finds the sibling mp4 and verifies it", hls.type === "video" && hls.mediaUrl.endsWith("/720p/hl/hl/hl/hlsvid.mp4"), hls.mediaUrl);
  const fake = await extractPin(pinUrl(PINS.fakeImage));
  check("(extraction itself trusts content-type; the download proxy catches fake files - see Part B)", fake.type === "image");
  console.log("\n[VIDEO regression: video pins must never come back as a jpg]");
  const cover = await extractPin(pinUrl(PINS.coverOnlyJson));
  check("page JSON has only the cover image -> video is found via Pinterest's JSON endpoint", cover.type === "video" && cover.format === "mp4" && cover.width === 1080, `${cover.type} ${cover.format} ${cover.mediaUrl}`);
  check("...and the filename ends in .mp4", cover.filename === `pinterest-${PINS.coverOnlyJson}.mp4`, cover.filename);
  await expectCode("video pin whose video can't be found errors out (no jpg fallback)", () => extractPin(pinUrl(PINS.videoUnavailable)), "NO_MEDIA");
  const iht = await extractPin(pinUrl(PINS.ihtLayout));
  check("iht layout: HLS url -> sibling expMp4 file", iht.type === "video" && iht.mediaUrl.endsWith("/expMp4/ab/cd/ef/vidiht_720w.mp4"), iht.mediaUrl);
  const odd = await extractPin(pinUrl(PINS.oddKey));
  check("video URL under an unusual JSON key is still found", odd.type === "video" && odd.mediaUrl.endsWith("/odd.mp4"), odd.mediaUrl);
  const mv = await extractPin(pinUrl(PINS.metaVideo));
  check("og:video meta tag only -> video", mv.type === "video" && mv.format === "mp4", mv.type);
  const hlsOnly2 = await extractPin(pinUrl(PINS.hlsNoMp4));
  check("playlist-only video (no sibling mp4) -> video via ffmpeg conversion, named .mp4", hlsOnly2.type === "video" && hlsOnly2.filename.endsWith(".mp4") && hlsOnly2.mediaUrl.endsWith(".m3u8"), `${hlsOnly2.type} ${hlsOnly2.mediaUrl}`);
  const still = await extractPin(pinUrl(PINS.imageWithVideoDecoy));
  check("image pin whose page also mentions another pin's video is STILL an image", still.type === "image" && still.format === "png", `${still.type} ${still.format}`);

  const gif = await extractPin(pinUrl(PINS.gif));
  check("GIF original keeps .gif extension", gif.format === "gif" && gif.mime === "image/gif", gif.format);
}

async function partB(base: string) {
  console.log(`\nPART B - HTTP API against ${base}`);
  const post = (url: string) =>
    fetch(`${base}/api/extract`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });

  console.log("\n[POST /api/extract]");
  let r = await post(pinUrl(PINS.image));
  let j: any = await r.json();
  check("image: 200 + ok", r.status === 200 && j.ok === true, JSON.stringify(j).slice(0, 200));
  check("raw CDN URL is not exposed as a top-level field", j.media && j.media.mediaUrl === undefined);
  const imgMedia = j.media;

  r = await post(pinUrl(PINS.video));
  j = await r.json();
  check("video: 200 + ok", r.status === 200 && j.ok === true);
  const vidMedia = j.media;

  r = await post(`${ORIGIN}/short/good`);
  j = await r.json();
  check("short link: 200 + ok", r.status === 200 && j.ok === true && j.media.pinId === PINS.image);

  r = await post("not a url");
  j = await r.json();
  check("invalid URL -> 400 INVALID_URL", r.status === 400 && j.error.code === "INVALID_URL", JSON.stringify(j));
  r = await post(pinUrl(PINS.deleted));
  j = await r.json();
  check("deleted pin -> 404 NOT_FOUND", r.status === 404 && j.error.code === "NOT_FOUND", JSON.stringify(j));
  r = await post("https://example.com/pin/123456789012/");
  j = await r.json();
  check("foreign host -> 400 UNSUPPORTED_HOST", r.status === 400 && j.error.code === "UNSUPPORTED_HOST");
  r = await fetch(`${base}/api/extract`, { method: "POST", body: "{not json" });
  check("malformed JSON body -> 400", r.status === 400);

  console.log("\n[GET /api/download - image]");
  r = await fetch(`${base}${imgMedia.downloadUrl}`);
  const imgBytes = Buffer.from(await r.arrayBuffer());
  check("200 + attachment disposition", r.status === 200 && /attachment; filename="pinterest-111111111111\.png"/.test(r.headers.get("content-disposition") || ""), r.headers.get("content-disposition") || "");
  check("content-type image/png", r.headers.get("content-type") === "image/png");
  check("downloaded bytes are identical to the original file", sha(imgBytes) === sha(fixture("orig.png")));
  fs.writeFileSync(path.join(DIR, "dl-image.png"), imgBytes);
  try {
    const out = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", path.join(DIR, "dl-image.png")]).toString().trim();
    check("image opens in a decoder (ffprobe): png,1600,2400", out === "png,1600,2400", out);
  } catch (e) {
    check("image opens in a decoder", false, String(e));
  }

  console.log("\n[GET /api/download - video]");
  r = await fetch(`${base}${vidMedia.downloadUrl}`);
  const vidBytes = Buffer.from(await r.arrayBuffer());
  check("200 + video/mp4 + attachment", r.status === 200 && r.headers.get("content-type") === "video/mp4" && /attachment/.test(r.headers.get("content-disposition") || ""));
  check("downloaded bytes are identical to the 1080p source", sha(vidBytes) === sha(fixture("vid1080.mp4")));
  fs.writeFileSync(path.join(DIR, "dl-video.mp4"), vidBytes);
  try {
    const out = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", path.join(DIR, "dl-video.mp4")]).toString().trim();
    check("video opens in a decoder (ffprobe): h264,1080,1920", out === "h264,1080,1920", out);
    execFileSync("ffmpeg", ["-v", "error", "-i", path.join(DIR, "dl-video.mp4"), "-f", "null", "-"]);
    check("video decodes end-to-end without errors (ffmpeg)", true);
  } catch (e) {
    check("video opens in a decoder", false, String(e));
  }

  console.log("\n[playlist-only video converted to a real MP4]");
  r = await post(pinUrl(PINS.hlsNoMp4));
  j = await r.json();
  check("extract: type video", r.status === 200 && j.ok && j.media.type === "video" && j.media.format === "mp4", JSON.stringify(j).slice(0, 200));
  r = await fetch(`${base}${j.media.downloadUrl}`);
  const hb = Buffer.from(await r.arrayBuffer());
  check("download: 200, video/mp4, attachment .mp4", r.status === 200 && r.headers.get("content-type") === "video/mp4" && /attachment; filename="pinterest-121212121212\.mp4"/.test(r.headers.get("content-disposition") || ""), `${r.status} ${r.headers.get("content-type")} ${r.headers.get("content-disposition")}`);
  check("file starts with an MP4 'ftyp' box (not a jpg / playlist)", hb.subarray(4, 8).toString() === "ftyp");
  fs.writeFileSync(path.join(DIR, "dl-hls.mp4"), hb);
  try {
    const out = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", path.join(DIR, "dl-hls.mp4")]).toString().trim();
    check("converted file opens (ffprobe): h264,1080,1920", out === "h264,1080,1920", out);
    execFileSync("ffmpeg", ["-v", "error", "-i", path.join(DIR, "dl-hls.mp4"), "-f", "null", "-"]);
    check("converted file decodes end-to-end", true);
  } catch (e) {
    check("converted file opens", false, String(e));
  }
  r = await fetch(`${base}${j.media.previewUrl}`, { headers: { range: "bytes=0-99" } });
  check("converted video supports Range (preview/seek)", r.status === 206 && (await r.arrayBuffer()).byteLength === 100, String(r.status));

  r = await post(pinUrl(PINS.coverOnlyJson));
  j = await r.json();
  r = await fetch(`${base}${j.media.downloadUrl}`);
  const cb = Buffer.from(await r.arrayBuffer());
  check("cover-only-JSON video pin downloads as an MP4 (ftyp), not a jpg", r.headers.get("content-type") === "video/mp4" && cb.subarray(4, 8).toString() === "ftyp" && !(cb[0] === 0xff && cb[1] === 0xd8), r.headers.get("content-type") || "");

  console.log("\n[preview / range support - needed for <video> seeking and iOS Safari]");
  r = await fetch(`${base}${vidMedia.previewUrl}`, { headers: { range: "bytes=0-99" } });
  const part = Buffer.from(await r.arrayBuffer());
  check("Range request -> 206 with 100 bytes", r.status === 206 && part.length === 100, `${r.status} ${part.length}`);
  check("inline disposition for preview", /^inline/.test(r.headers.get("content-disposition") || ""));
  check("Content-Range header present", /^bytes 0-99\/\d+$/.test(r.headers.get("content-range") || ""), r.headers.get("content-range") || "");
  r = await fetch(`${base}${vidMedia.previewUrl}`, { headers: { range: "bytes=1000-1099" } });
  const mid = Buffer.from(await r.arrayBuffer());
  check("Range from the middle of the file returns the right bytes", r.status === 206 && mid.equals(fixture("vid1080.mp4").subarray(1000, 1100)));
  if (imgMedia.thumbUrl) {
    r = await fetch(`${base}${imgMedia.thumbUrl}`);
    check("thumbnail endpoint serves an image", r.status === 200 && (r.headers.get("content-type") || "").startsWith("image/"));
  }

  console.log("\n[download proxy security & integrity]");
  const q = (u: string) => `${base}/api/download?u=${encodeURIComponent(u)}&name=x.jpg`;
  r = await fetch(q("https://example.com/a.jpg"));
  check("refuses non-Pinterest hosts (400)", r.status === 400);
  r = await fetch(q("http://169.254.169.254/latest/meta-data/"));
  check("refuses cloud-metadata address (400)", r.status === 400);
  r = await fetch(q("file:///etc/passwd"));
  check("refuses file:// (400)", r.status === 400);
  r = await fetch(`${base}/api/download`);
  check("missing u param -> 400", r.status === 400);
  r = await fetch(q(`${ORIGIN}/736x/fa/ke/fa/fake.jpg`));
  j = await r.json().catch(() => null);
  check("HTML disguised as image/jpeg is rejected (502 BAD_MEDIA)", r.status === 502 && j?.error?.code === "BAD_MEDIA", `${r.status} ${JSON.stringify(j)}`);
  r = await fetch(q(`${ORIGIN}/736x/does/not/exist.jpg`));
  check("missing file -> 404", r.status === 404);
  r = await fetch(`${base}/api/download?u=${encodeURIComponent(`${ORIGIN}/736x/ab/cd/ef/img1.jpg`)}&name=${encodeURIComponent('../../etc/pass"wd\r\nX-Evil: 1')}`);
  const cd = r.headers.get("content-disposition") || "";
  check("hostile filename is sanitised (no traversal / header injection)", r.status === 200 && !/[\r\n]/.test(cd) && !cd.includes("..") && !/X-Evil/i.test(r.headers.get("x-evil") || "") && /filename="[A-Za-z0-9._-]+"/.test(cd), cd);
  await r.arrayBuffer();
}

async function main() {
  makeFixtures();
  const server = await startMock();
  try {
    await partA();
    const base = process.env.BASE_URL || "http://localhost:3000";
    const up = await fetch(base, { signal: AbortSignal.timeout(3000) }).then(() => true, () => false);
    if (up) await partB(base);
    else console.log(`\nPART B skipped: no app running at ${base} (start it with RIZ_TEST_ALLOWED_HOSTS=127.0.0.1:4010 npm run dev)`);
  } finally {
    server.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) {
    console.log("FAILED:\n - " + failures.join("\n - "));
    process.exit(1);
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

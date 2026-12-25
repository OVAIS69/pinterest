/**
 * LOCAL TEST FIXTURE ONLY - not part of the app.
 * A stand-in for Pinterest used because the build sandbox cannot reach pinterest.com.
 * It serves pin pages shaped like Pinterest's (embedded JSON, Open Graph tags, JSON endpoint)
 * plus real image/video files, and simulates failure modes.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const PORT = 4010;
export const ORIGIN = `http://127.0.0.1:${PORT}`;
export const DIR = path.resolve(".test-tmp");

export const PINS = {
  image: "111111111111",
  video: "222222222222",
  metaOnly: "333333333333",
  apiOnly: "444444444444",
  deleted: "555555555555",
  noMedia: "666666666666",
  fakeImage: "777777777777",
  hlsOnly: "888888888888",
  decoyOnly: "999999999999",
  gif: "101010101010",
  hlsNoMp4: "121212121212", // only an HLS playlist exists -> must be converted to a real MP4
  coverOnlyJson: "131313131313", // page JSON has ONLY the cover image; video is only in the JSON endpoint
  videoUnavailable: "141414141414", // is_video but no video file anywhere -> must error, never return the jpg
  ihtLayout: "151515151515", // /videos/iht/hls + /videos/iht/expMp4 layout
  oddKey: "161616161616", // video URL under an unusual key
  metaVideo: "171717171717", // only og:video meta tag
  imageWithVideoDecoy: "181818181818", // image pin whose page also mentions OTHER pins' videos -> stays an image
};

export function makeFixtures() {
  fs.mkdirSync(DIR, { recursive: true });
  const ff = (args: string[]) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args]);
  const out = (f: string) => path.join(DIR, f);
  if (!fs.existsSync(out("orig.png"))) ff(["-f", "lavfi", "-i", "testsrc2=size=1600x2400", "-frames:v", "1", out("orig.png")]);
  if (!fs.existsSync(out("736.jpg"))) ff(["-i", out("orig.png"), "-vf", "scale=736:-1", "-frames:v", "1", out("736.jpg")]);
  if (!fs.existsSync(out("236.jpg"))) ff(["-i", out("orig.png"), "-vf", "scale=236:-1", "-frames:v", "1", out("236.jpg")]);
  if (!fs.existsSync(out("decoy.jpg"))) ff(["-f", "lavfi", "-i", "color=c=red:size=640x640", "-frames:v", "1", out("decoy.jpg")]);
  if (!fs.existsSync(out("vid1080.mp4")))
    ff(["-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=30", "-t", "2", "-pix_fmt", "yuv420p", "-c:v", "libx264", out("vid1080.mp4")]);
  if (!fs.existsSync(out("vid720.mp4")))
    ff(["-f", "lavfi", "-i", "testsrc=size=720x1280:rate=30", "-t", "2", "-pix_fmt", "yuv420p", "-c:v", "libx264", out("vid720.mp4")]);
  if (!fs.existsSync(out("anim.gif")))
    ff(["-f", "lavfi", "-i", "testsrc=size=320x320:rate=10", "-t", "1", out("anim.gif")]);
  fs.writeFileSync(out("fake.jpg"), "<html><body>Access denied</body></html>");
  if (!fs.existsSync(out("hls/index.m3u8"))) {
    fs.mkdirSync(out("hls"), { recursive: true });
    ff(["-i", out("vid1080.mp4"), "-c", "copy", "-f", "hls", "-hls_time", "1", "-hls_playlist_type", "vod",
        "-hls_segment_filename", out("hls/seg%d.ts"), out("hls/index.m3u8")]);
  }
}

/** path -> [file, content-type] */
const FILES: Record<string, [string, string]> = {
  "/originals/ab/cd/ef/img1.png": ["orig.png", "image/png"],
  "/736x/ab/cd/ef/img1.jpg": ["736.jpg", "image/jpeg"],
  "/236x/ab/cd/ef/img1.jpg": ["236.jpg", "image/jpeg"],
  "/736x/zz/yy/xx/meta1.jpg": ["736.jpg", "image/jpeg"],
  "/originals/zz/yy/xx/meta1.png": ["orig.png", "image/png"], // original has a different extension than the resized copy
  "/736x/qq/rr/ss/api1.jpg": ["736.jpg", "image/jpeg"],
  "/originals/qq/rr/ss/api1.jpg": ["orig.png", "image/jpeg"], // (served as jpeg-typed in this fixture; bytes are PNG, sniffing is exercised elsewhere)
  "/736x/vv/ww/xx/vidthumb.jpg": ["736.jpg", "image/jpeg"],
  "/videos/mc/720p/ab/cd/ef/vid.mp4": ["vid720.mp4", "video/mp4"],
  "/videos/mc/1080p/ab/cd/ef/vid.mp4": ["vid1080.mp4", "video/mp4"],
  "/videos/mc/720p/hl/hl/hl/hlsvid.mp4": ["vid720.mp4", "video/mp4"],
  "/736x/fa/ke/fa/fake.jpg": ["fake.jpg", "image/jpeg"], // HTML bytes labelled as image/jpeg
  "/originals/ga/ga/ga/anim.gif": ["anim.gif", "image/gif"],
  "/736x/ga/ga/ga/anim.jpg": ["736.jpg", "image/jpeg"],
  "/736x/dd/dd/dd/decoy.jpg": ["decoy.jpg", "image/jpeg"],
  "/736x/co/co/co/cover.jpg": ["736.jpg", "image/jpeg"],
  "/videos/iht/expMp4/ab/cd/ef/vidiht_720w.mp4": ["vid720.mp4", "video/mp4"],
  "/videos/mc/720p/od/od/od/odd.mp4": ["vid720.mp4", "video/mp4"],
  "/videos/mc/720p/me/me/me/metavid.mp4": ["vid720.mp4", "video/mp4"],
  "/videos/mc/1080p/co/co/co/coveronly.mp4": ["vid1080.mp4", "video/mp4"],
};

const img = (u: string, w: number, h: number) => ({ url: `${ORIGIN}${u}`, width: w, height: h });

function pinPage(id: string, jsonPins: object[], meta = ""): string {
  const data = { props: { initialReduxState: { pins: Object.fromEntries(jsonPins.map((p: any) => [p.id, p])) } } };
  const script = jsonPins.length
    ? `<script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify(data)}</script>`
    : "";
  return `<!doctype html><html><head><title>Pin ${id}</title>${meta}</head><body>${script}</body></html>`;
}

const decoy = {
  id: "123123123123",
  title: "RELATED PIN (must never be returned)",
  images: { orig: img("/736x/dd/dd/dd/decoy.jpg", 640, 640) },
};

export function startMock(): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || "/", ORIGIN);
    const p = u.pathname;
    const html = (status: number, body: string) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
      res.end(body);
    };

    // ---- media files (HEAD / GET / Range)
    const file = FILES[p];
    if (file) {
      const buf = fs.readFileSync(path.join(DIR, file[0]));
      const range = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
      if (range) {
        const s = Number(range[1]);
        const e = range[2] ? Math.min(Number(range[2]), buf.length - 1) : buf.length - 1;
        res.writeHead(206, {
          "content-type": file[1],
          "content-range": `bytes ${s}-${e}/${buf.length}`,
          "content-length": e - s + 1,
          "accept-ranges": "bytes",
        });
        return res.end(req.method === "HEAD" ? undefined : buf.subarray(s, e + 1));
      }
      res.writeHead(200, { "content-type": file[1], "content-length": buf.length, "accept-ranges": "bytes" });
      return res.end(req.method === "HEAD" ? undefined : buf);
    }
    if (p.startsWith("/videos/mc/hls/zz/zz/zz/")) {
      const name = path.basename(p);
      const f = path.join(DIR, "hls", name === "nomp4.m3u8" ? "index.m3u8" : name);
      if (!fs.existsSync(f)) {
        res.writeHead(404);
        return res.end();
      }
      const buf = fs.readFileSync(f);
      res.writeHead(200, { "content-type": name.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t", "content-length": buf.length });
      return res.end(req.method === "HEAD" ? undefined : buf);
    }
    if (p.startsWith("/originals/") || p.startsWith("/736x/") || p.startsWith("/videos/")) {
      res.writeHead(404);
      return res.end();
    }

    // ---- short links
    if (p === "/short/good") {
      res.writeHead(302, { location: `/pin/${PINS.image}/sent/?invite_code=abc&sfo=1` });
      return res.end();
    }
    if (p === "/short/evil") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
      return res.end();
    }
    if (p === "/short/dead") return html(404, "gone");

    // ---- JSON endpoint used as a fallback
    if (p === "/resource/PinResource/get/") {
      const id = JSON.parse(u.searchParams.get("data") || "{}")?.options?.id;
      if (id === PINS.apiOnly) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            resource_response: {
              status: "success",
              data: { id, title: "API pin", images: { orig: img("/originals/qq/rr/ss/api1.jpg", 1600, 2400), "736x": img("/736x/qq/rr/ss/api1.jpg", 736, 1104) } },
            },
          }),
        );
      }
      if (id === PINS.coverOnlyJson) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            resource_response: {
              status: "success",
              data: {
                id,
                title: "Cover-only pin",
                images: { "736x": img("/736x/co/co/co/cover.jpg", 736, 1104) },
                videos: { video_list: { V_720P: { url: `${ORIGIN}/videos/mc/1080p/co/co/co/coveronly.mp4`, width: 1080, height: 1920 } } },
              },
            },
          }),
        );
      }
      if (id === PINS.imageWithVideoDecoy) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({ resource_response: { status: "success", data: { id, title: "Plain image", videos: null, images: { orig: img("/originals/ab/cd/ef/img1.png", 1600, 2400) } } } }),
        );
      }
      return html(404, "{}");
    }

    // ---- pin pages
    const m = p.match(/^\/pin\/(?:[^/]*--)?(\d+)\/?/);
    if (m) {
      const id = m[1];
      switch (id) {
        case PINS.image:
          return html(
            200,
            pinPage(id, [
              decoy,
              {
                id,
                title: "Test image pin",
                images: {
                  orig: img("/originals/ab/cd/ef/img1.png", 1600, 2400),
                  "736x": img("/736x/ab/cd/ef/img1.jpg", 736, 1104),
                  "236x": img("/236x/ab/cd/ef/img1.jpg", 236, 354),
                },
              },
            ]),
          );
        case PINS.video:
          return html(
            200,
            pinPage(id, [
              decoy,
              {
                id,
                title: "Test video pin",
                images: { "736x": img("/736x/vv/ww/xx/vidthumb.jpg", 736, 1104) },
                videos: {
                  video_list: {
                    V_720P: { url: `${ORIGIN}/videos/mc/720p/ab/cd/ef/vid.mp4`, width: 720, height: 1280 },
                    V_1080P: { url: `${ORIGIN}/videos/mc/1080p/ab/cd/ef/vid.mp4`, width: 1080, height: 1920 },
                    V_HLSV3_MOBILE: { url: `${ORIGIN}/videos/mc/hls/ab/cd/ef/vid.m3u8`, width: 720, height: 1280 },
                  },
                },
              },
            ]),
          );
        case PINS.metaOnly:
          return html(
            200,
            pinPage(id, [], `<meta property="og:title" content="Meta &amp; fallback"><meta property="og:image" content="${ORIGIN}/736x/zz/yy/xx/meta1.jpg">`),
          );
        case PINS.apiOnly:
          return html(200, pinPage(id, [], `<meta property="og:image" content="${ORIGIN}/736x/qq/rr/ss/api1.jpg">`));
        case PINS.deleted:
          return html(404, "Not found");
        case PINS.noMedia:
          return html(200, pinPage(id, [], "<meta property=\"og:title\" content=\"nothing here\">"));
        case PINS.fakeImage:
          return html(200, pinPage(id, [{ id, images: { orig: img("/736x/fa/ke/fa/fake.jpg", 736, 736) } }]));
        case PINS.hlsOnly:
          return html(
            200,
            pinPage(id, [
              {
                id,
                videos: { video_list: { V_HLSV3_MOBILE: { url: `${ORIGIN}/videos/mc/hls/hl/hl/hl/hlsvid.m3u8`, width: 720, height: 1280 } } },
              },
            ]),
          );
        case PINS.decoyOnly:
          // page whose JSON only contains OTHER pins -> must not return their media
          return html(200, pinPage(id, [decoy]));
        case PINS.hlsNoMp4:
          return html(
            200,
            pinPage(id, [
              { id, title: "HLS only", images: { "736x": img("/736x/vv/ww/xx/vidthumb.jpg", 736, 1104) },
                videos: { video_list: { V_HLSV3_MOBILE: { url: `${ORIGIN}/videos/mc/hls/zz/zz/zz/nomp4.m3u8`, width: 1080, height: 1920 } } } },
            ]),
          );
        case PINS.coverOnlyJson:
          // page JSON: cover image only. A related pin on the same page has videos (realistic), so the page "mentions" video_list.
          return html(
            200,
            pinPage(id, [
              { id: "999000999000", videos: { video_list: { V_720P: { url: `${ORIGIN}/videos/mc/720p/ab/cd/ef/vid.mp4`, width: 720, height: 1280 } } } },
              { id, title: "Cover-only pin", images: { "736x": img("/736x/co/co/co/cover.jpg", 736, 1104) } },
            ]),
          );
        case PINS.videoUnavailable:
          return html(
            200,
            pinPage(id, [{ id, is_video: true, title: "Broken video", images: { orig: img("/736x/co/co/co/cover.jpg", 736, 1104) } }]),
          );
        case PINS.ihtLayout:
          return html(
            200,
            pinPage(id, [
              { id, title: "iht layout", images: { "736x": img("/736x/vv/ww/xx/vidthumb.jpg", 736, 1104) },
                videos: { video_list: { V_HLSV4: { url: `${ORIGIN}/videos/iht/hls/ab/cd/ef/vidiht_v2.m3u8`, width: 720, height: 1280 } } } },
            ]),
          );
        case PINS.oddKey:
          return html(
            200,
            pinPage(id, [
              { id, title: "odd key", images: { "736x": img("/736x/vv/ww/xx/vidthumb.jpg", 736, 1104) },
                player_blob: { nested: [{ src: `${ORIGIN}/videos/mc/720p/od/od/od/odd.mp4` }] } },
            ]),
          );
        case PINS.metaVideo:
          return html(
            200,
            pinPage(id, [], `<meta property="og:title" content="Meta video"><meta property="og:image" content="${ORIGIN}/736x/vv/ww/xx/vidthumb.jpg"><meta property="og:video" content="${ORIGIN}/videos/mc/720p/me/me/me/metavid.mp4">`),
          );
        case PINS.imageWithVideoDecoy:
          return html(
            200,
            pinPage(id, [
              { id: "999000999000", videos: { video_list: { V_720P: { url: `${ORIGIN}/videos/mc/720p/ab/cd/ef/vid.mp4`, width: 720, height: 1280 } } } },
              { id, title: "Plain image", images: { orig: img("/originals/ab/cd/ef/img1.png", 1600, 2400) } },
            ]),
          );
        case PINS.gif:
          return html(
            200,
            pinPage(id, [{ id, images: { orig: img("/originals/ga/ga/ga/anim.gif", 320, 320), "736x": img("/736x/ga/ga/ga/anim.jpg", 736, 736) } }]),
          );
      }
      return html(404, "Not found");
    }
    return html(404, "Not found");
  });
  return new Promise((resolve) => server.listen(PORT, "127.0.0.1", () => resolve(server)));
}

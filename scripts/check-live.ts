/**
 * Live check against REAL Pinterest, run this on your own machine / server:
 *
 *   npm run check:live -- https://www.pinterest.com/pin/XXXXXXXX/ https://pin.it/XXXXXXX
 *
 * For each URL it extracts the media, downloads the actual file into ./live-check/,
 * verifies the file signature (JPEG/PNG/GIF/WebP/MP4/WebM) and prints a report.
 * If ffprobe is installed it also confirms the file decodes.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { AppError } from "../src/lib/errors";
import { extractPin } from "../src/lib/pinterest";
import { sniff } from "../src/lib/proxy";

async function main() {
  const urls = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  if (!urls.length) {
    console.log("Usage: npm run check:live -- <pinterest pin url or pin.it link> [more urls...]");
    process.exit(2);
  }
  const outDir = path.resolve("live-check");
  fs.mkdirSync(outDir, { recursive: true });
  let bad = 0;

  for (const u of urls) {
    console.log(`\n=== ${u}`);
    try {
      const m = await extractPin(u);
      console.log(`  pin id     : ${m.pinId}`);
      console.log(`  type       : ${m.type}  (${m.format})`);
      console.log(`  resolution : ${m.width && m.height ? `${m.width}x${m.height}` : "unknown"}`);
      console.log(`  size       : ${m.size ? (m.size / 1024 / 1024).toFixed(2) + " MB" : "unknown"}`);
      console.log(`  source     : ${m.mediaUrl}`);
      if (m.note) console.log(`  note       : ${m.note}`);

      const res = await fetch(m.mediaUrl, {
        headers: { "User-Agent": "Mozilla/5.0", Referer: "https://www.pinterest.com/" },
      });
      if (!res.ok) throw new Error(`media download failed: HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const kind = sniff(buf.subarray(0, 16));
      const file = path.join(outDir, m.filename);
      fs.writeFileSync(file, buf);
      console.log(`  saved      : ${file} (${buf.length} bytes)`);
      if (!kind) {
        bad++;
        console.log("  RESULT     : FAIL - downloaded bytes are not a recognised image/video");
        continue;
      }
      console.log(`  signature  : ${kind.mime} OK`);
      try {
        const out = execFileSync(
          "ffprobe",
          ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", file],
          { stdio: ["ignore", "pipe", "pipe"] },
        )
          .toString()
          .trim();
        console.log(`  decodes    : ${out}`);
      } catch {
        console.log("  decodes    : (ffprobe not installed or could not open - open the file manually)");
      }
      console.log("  RESULT     : PASS");
    } catch (e) {
      bad++;
      if (e instanceof AppError) console.log(`  RESULT     : FAIL [${e.code}] ${e.message}`);
      else console.log(`  RESULT     : FAIL ${(e as Error).message}`);
    }
  }
  process.exit(bad ? 1 : 0);
}
main();

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, rename, stat, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { AppError, E } from "./errors";
import { ffmpegPath, hasFfmpeg } from "./ffmpeg";
import { isMediaHost } from "./hosts";

const maxBytes = () => (Number(process.env.MAX_DOWNLOAD_MB) || 500) * 1024 * 1024;
const timeoutMs = () => Number(process.env.UPSTREAM_TIMEOUT_MS) || 15000;

export interface Sniffed {
  kind: "image" | "video";
  mime: string;
  ext: string;
}

/** Identifies a file by its magic bytes so we never serve an HTML error page as a "download". */
export function sniff(b: Uint8Array): Sniffed | null {
  const at = (i: number) => b[i] ?? -1;
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return { kind: "image", mime: "image/jpeg", ext: "jpg" };
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47)
    return { kind: "image", mime: "image/png", ext: "png" };
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38)
    return { kind: "image", mime: "image/gif", ext: "gif" };
  if (
    at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 &&
    at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50
  )
    return { kind: "image", mime: "image/webp", ext: "webp" };
  if (at(4) === 0x66 && at(5) === 0x74 && at(6) === 0x79 && at(7) === 0x70)
    return { kind: "video", mime: "video/mp4", ext: "mp4" };
  if (at(0) === 0x1a && at(1) === 0x45 && at(2) === 0xdf && at(3) === 0xa3)
    return { kind: "video", mime: "video/webm", ext: "webm" };
  return null;
}

export function safeFilename(name: string | null, fallbackExt: string): string {
  const base = (name || "").replace(/[^A-Za-z0-9._-]/g, "_").replace(/\.{2,}/g, ".").replace(/^\.+/, "").slice(0, 100);
  if (!base) return `pinterest-download.${fallbackExt}`;
  return /\.[A-Za-z0-9]{2,5}$/.test(base) ? base : `${base}.${fallbackExt}`;
}

/* ------------------------------------------------------------------ */
/* HLS playlists -> one MP4 file (needs ffmpeg)                         */
/* ------------------------------------------------------------------ */

const UA =
  process.env.PINTEREST_USER_AGENT ||
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const HLS_DIR = path.join(os.tmpdir(), "riz-hls");
const HLS_TTL_MS = 15 * 60_000;
const inflight = new Map<string, Promise<string>>();
let running = 0;

async function cleanOldHls() {
  try {
    for (const f of await readdir(HLS_DIR)) {
      const full = path.join(HLS_DIR, f);
      const s = await stat(full).catch(() => null);
      if (s && Date.now() - s.mtimeMs > 2 * HLS_TTL_MS) await unlink(full).catch(() => {});
    }
  } catch {
    /* directory may not exist yet */
  }
}

/** Downloads the playlist's segments and remuxes them (no re-encoding) into a temp .mp4. Cached for a few minutes. */
async function remuxHls(target: URL): Promise<string> {
  if (!hasFfmpeg()) {
    throw new AppError("NO_MEDIA", "This video needs FFmpeg on the server to be saved as an MP4 file.", 422);
  }
  const key = createHash("sha1").update(target.toString()).digest("hex");
  const out = path.join(HLS_DIR, `${key}.mp4`);
  await mkdir(HLS_DIR, { recursive: true });
  try {
    const s = await stat(out);
    if (s.size > 0 && Date.now() - s.mtimeMs < HLS_TTL_MS) return out;
  } catch {
    /* not cached */
  }
  const existing = inflight.get(key);
  if (existing) return existing;
  if (running >= 3) throw E.rate();

  const job = (async () => {
    running++;
    void cleanOldHls();
    const tmp = path.join(HLS_DIR, `${key}.${process.pid}.part.mp4`);
    try {
      await new Promise<void>((resolve, reject) => {
        const p = spawn(
          ffmpegPath(),
          [
            "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
            "-protocol_whitelist", "http,https,tcp,tls,crypto",
            "-user_agent", UA,
            "-headers", "Referer: https://www.pinterest.com/\r\n",
            "-i", target.toString(),
            "-c", "copy", "-movflags", "+faststart", "-f", "mp4", tmp,
          ],
          { stdio: ["ignore", "ignore", "pipe"] },
        );
        let err = "";
        p.stderr.on("data", (d) => {
          if (err.length < 2000) err += d;
        });
        const timer = setTimeout(() => p.kill("SIGKILL"), 120_000);
        p.on("error", (e) => {
          clearTimeout(timer);
          reject(e);
        });
        p.on("close", (code) => {
          clearTimeout(timer);
          code === 0 ? resolve() : reject(new Error(err.trim() || `ffmpeg exited with ${code}`));
        });
      });
      const s = await stat(tmp);
      if (!s.size) throw E.badMedia();
      if (s.size > maxBytes()) throw E.tooLarge();
      await rename(tmp, out);
      return out;
    } catch (e) {
      await unlink(tmp).catch(() => {});
      if (e instanceof AppError) throw e;
      console.error("[hls] ffmpeg failed:", (e as Error).message);
      throw E.upstream("The video couldn't be converted to MP4.");
    } finally {
      running--;
      inflight.delete(key);
    }
  })();
  inflight.set(key, job);
  return job;
}

async function proxyHls(req: Request, target: URL, filename: string | null, inline: boolean) {
  const file = await remuxHls(target);

  const fh = await open(file, "r");
  const head = new Uint8Array(16);
  await fh.read(head, 0, 16, 0);
  await fh.close();
  if (sniff(head)?.kind !== "video") throw E.badMedia();

  const size = (await stat(file)).size;
  let start = 0;
  let end = size - 1;
  let status = 200;
  const r = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (r && (r[1] || r[2])) {
    if (r[1] === "") start = Math.max(0, size - Number(r[2]));
    else {
      start = Number(r[1]);
      if (r[2]) end = Math.min(Number(r[2]), size - 1);
    }
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    status = 206;
  }

  const name = safeFilename(filename, "mp4");
  const headers = new Headers({
    "Content-Type": "video/mp4",
    "Content-Length": String(end - start + 1),
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=600",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  if (status === 206) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  const body = Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, { status, headers });
}

async function fetchMedia(start: URL, range: string | null): Promise<Response> {
  let url = start;
  for (let hop = 0; hop < 4; hop++) {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          "User-Agent":
            process.env.PINTEREST_USER_AGENT ||
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Referer: "https://www.pinterest.com/",
          Accept: "*/*",
          ...(range ? { Range: range } : {}),
        },
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs()),
      });
    } catch (e) {
      if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) throw E.timeout();
      throw E.upstream();
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!loc) throw E.upstream();
      const next = new URL(loc, url);
      if (!isMediaHost(next)) throw E.upstream("Unexpected redirect target.");
      url = next;
      continue;
    }
    return res;
  }
  throw E.upstream("Too many redirects.");
}

/**
 * Streams a Pinterest CDN file to the browser.
 * - only pinimg.com hosts are allowed
 * - verifies the first bytes are really an image/video
 * - supports HTTP Range (needed for video seeking / iOS Safari playback)
 */
export async function proxyMedia(req: Request, rawUrl: string, filename: string | null, inline: boolean) {
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    throw E.invalid();
  }
  if (!isMediaHost(target)) throw E.host();
  if (/\.m3u8$/i.test(target.pathname)) return proxyHls(req, target, filename, inline);

  const range = req.headers.get("range");
  const startsAtZero = !range || /^bytes=0-/.test(range);
  const upstream = await fetchMedia(target, range);

  if (upstream.status === 404 || upstream.status === 410) {
    await upstream.body?.cancel().catch(() => {});
    throw E.notFound();
  }
  if (upstream.status === 403 || upstream.status === 429) {
    await upstream.body?.cancel().catch(() => {});
    throw E.blocked();
  }
  if (upstream.status !== 200 && upstream.status !== 206) {
    await upstream.body?.cancel().catch(() => {});
    throw E.upstream(`(HTTP ${upstream.status})`);
  }
  if (!upstream.body) throw E.upstream();

  const len = Number(upstream.headers.get("content-length")) || null;
  if (len && len > maxBytes()) {
    await upstream.body.cancel().catch(() => {});
    throw E.tooLarge();
  }

  const reader = upstream.body.getReader();
  let first: Uint8Array | undefined;
  try {
    const r = await reader.read();
    first = r.value;
  } catch {
    throw E.upstream();
  }

  let kind: Sniffed | null = null;
  if (startsAtZero) {
    kind = first ? sniff(first) : null;
    if (!kind) {
      await reader.cancel().catch(() => {});
      throw E.badMedia();
    }
  }

  const ctype =
    kind?.mime ??
    (upstream.headers.get("content-type")?.split(";")[0] || "application/octet-stream");
  const ext = kind?.ext ?? (ctype.includes("webm") ? "webm" : ctype.includes("png") ? "png" : "mp4");
  const name = safeFilename(filename, ext);

  const headers = new Headers({
    "Content-Type": ctype,
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  if (len) headers.set("Content-Length", String(len));
  const cr = upstream.headers.get("content-range");
  if (cr) headers.set("Content-Range", cr);

  let sent = first?.byteLength ?? 0;
  const limit = maxBytes();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (first && first.byteLength) controller.enqueue(first);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) return controller.close();
        sent += value.byteLength;
        if (sent > limit) {
          await reader.cancel().catch(() => {});
          return controller.error(new AppError("TOO_LARGE", "File exceeds the size limit.", 413));
        }
        controller.enqueue(value);
      } catch (e) {
        controller.error(e);
      }
    },
    cancel() {
      return reader.cancel().catch(() => {});
    },
  });

  return new Response(stream, { status: upstream.status === 206 ? 206 : 200, headers });
}

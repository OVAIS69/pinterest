import { AppError, E } from "./errors";
import { hasFfmpeg } from "./ffmpeg";
import { isMediaHost, isPinterestPageHost, isShortLinkHost, isTestHost } from "./hosts";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface PinMedia {
  pinId: string;
  type: "image" | "video";
  /** Direct CDN URL of the media file (server-side only; the browser goes through /api/download). */
  mediaUrl: string;
  thumbnailUrl: string | null;
  width: number | null;
  height: number | null;
  /** File extension without dot, e.g. "jpg", "png", "mp4". */
  format: string;
  mime: string;
  /** Size in bytes if the CDN reported it. */
  size: number | null;
  filename: string;
  title: string | null;
  pageUrl: string;
  /** Human-readable caveat, e.g. "Only a 736px version was available". */
  note: string | null;
}

interface Cand {
  url: string;
  width?: number;
  height?: number;
}

interface RawMedia {
  imageCands: Cand[];
  /** The `orig` entry from Pinterest's JSON, if present. */
  origImage?: Cand;
  mp4: Cand[];
  hls: Cand[];
  /** True when Pinterest's own data says this pin is a video (even if no file URL was found yet). */
  isVideo?: boolean;
  title?: string | null;
}

const dbg = (...a: unknown[]) => {
  if (process.env.DEBUG_EXTRACT) console.log("[extract]", ...a);
};

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const userAgent = () => process.env.PINTEREST_USER_AGENT || DEFAULT_UA;
const timeoutMs = () => Number(process.env.UPSTREAM_TIMEOUT_MS) || 15000;

const PAGE_HEADERS = () => ({
  "User-Agent": userAgent(),
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
});

/* ------------------------------------------------------------------ */
/* Input parsing                                                       */
/* ------------------------------------------------------------------ */

/**
 * Accepts a raw string from the user (a URL, a URL with surrounding text such as
 * "Check out this pin https://pin.it/abc", or a scheme-less "pinterest.com/pin/123")
 * and returns a validated URL on an allowed Pinterest host.
 */
export function parseUserInput(raw: string): URL {
  const text = (raw ?? "").trim();
  if (!text) throw E.empty();

  let candidate: string | null = null;
  const withScheme = text.match(/https?:\/\/[^\s<>"']+/i);
  if (withScheme) {
    candidate = withScheme[0];
  } else {
    const bare = text.match(/(?:^|\s)((?:[a-z0-9-]+\.)*(?:pinterest\.[a-z.]+|pin\.it)\/[^\s<>"']*)/i);
    if (bare) candidate = "https://" + bare[1];
  }
  if (!candidate) throw E.invalid();

  candidate = candidate.replace(/[)\].,;!?]+$/, "");

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw E.invalid();
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw E.invalid();
  if (url.protocol === "http:" && !isTestHost(url)) url.protocol = "https:";
  if (url.username || url.password) throw E.invalid();
  if (!isPinterestPageHost(url)) throw E.host();
  return url;
}

export function extractPinId(url: URL): string | null {
  const m = url.pathname.match(/\/pin\/(?:[^/?#]*?--)?(\d{6,})/);
  return m ? m[1] : null;
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */

function isTimeoutError(e: unknown): boolean {
  return e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
}

/**
 * fetch() that follows redirects manually so every hop can be validated against
 * the host allow-list (prevents the server being redirected to internal addresses).
 */
async function fetchFollow(
  start: URL,
  headers: Record<string, string>,
  allowHost: (u: URL) => boolean,
  maxHops = 6,
): Promise<{ res: Response; url: URL }> {
  let url = start;
  for (let hop = 0; hop <= maxHops; hop++) {
    let res: Response;
    try {
      res = await fetch(url, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs()),
      });
    } catch (e) {
      throw isTimeoutError(e) ? E.timeout() : E.upstream();
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!loc) throw E.upstream();
      let next: URL;
      try {
        next = new URL(loc, url);
      } catch {
        throw E.upstream();
      }
      if (next.protocol === "http:" && !isTestHost(next)) next.protocol = "https:";
      if (!allowHost(next)) throw E.upstream("Unexpected redirect target.");
      if (/^\/(?:login|business\/create)\/?/.test(next.pathname) && !isShortLinkHost(url)) {
        throw E.restricted();
      }
      url = next;
      continue;
    }
    return { res, url };
  }
  throw E.upstream("Too many redirects.");
}

/* ------------------------------------------------------------------ */
/* HTML / JSON parsing                                                 */
/* ------------------------------------------------------------------ */

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#x2F;/gi, "/")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function parseMeta(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  const tagRe = /<meta\s+([^>]*?)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let a: RegExpExecArray | null;
    while ((a = attrRe.exec(m[1]))) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? "";
    const key = attrs["property"] || attrs["name"];
    if (key && attrs["content"] !== undefined && !(key in out)) {
      out[key.toLowerCase()] = decodeEntities(attrs["content"]);
    }
  }
  return out;
}

function parseEmbeddedJson(html: string): unknown[] {
  const roots: unknown[] = [];
  const re =
    /<script[^>]*\b(?:id="(?:__PWS_[A-Z_]+|__NEXT_DATA__)"|type="application\/json")[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      roots.push(JSON.parse(m[1]));
    } catch {
      /* ignore malformed blocks */
    }
  }
  return roots;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Finds pin-shaped objects (they carry images / videos / story_pin_data) in an arbitrary JSON tree. */
function findPinObjects(root: unknown, pinId: string): Obj[] {
  const exact: Obj[] = [];
  const loose: Obj[] = [];
  const stack: unknown[] = [root];
  let budget = 300_000;
  while (stack.length && budget-- > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (const n of node) stack.push(n);
    } else if (isObj(node)) {
      const pinLike =
        (isObj(node.images) && Object.keys(node.images).length > 0) ||
        isObj(node.videos) ||
        isObj(node.story_pin_data);
      if (pinLike) {
        const id = String(node.id ?? node.entity_id ?? "");
        (id === pinId ? exact : loose).push(node);
      }
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (typeof v === "object" && v !== null) stack.push(v);
      }
    }
  }
  // Only trust objects that carry this pin's id. Loose matches could be "related pins".
  return exact;
}

const num = (v: unknown): number | undefined =>
  typeof v === "number" && isFinite(v) && v > 0 ? v : undefined;

function candFrom(v: unknown): Cand | null {
  if (!isObj(v) || typeof v.url !== "string" || !v.url) return null;
  return { url: v.url, width: num(v.width), height: num(v.height) };
}

function readImages(images: unknown, into: RawMedia) {
  if (!isObj(images)) return;
  for (const [key, v] of Object.entries(images)) {
    const c = candFrom(v);
    if (!c) continue;
    if (key === "orig" || key === "originals") into.origImage ??= c;
    into.imageCands.push(c);
  }
}

function readVideoList(list: unknown, into: RawMedia) {
  if (!isObj(list)) return;
  for (const v of Object.values(list)) {
    const c = candFrom(v);
    if (!c) continue;
    if (/\.m3u8(?:[?#]|$)/i.test(c.url)) into.hls.push(c);
    else if (/\.mp4(?:[?#]|$)/i.test(c.url)) into.mp4.push(c);
  }
}

/** Converts a Pinterest pin JSON object into media candidates. */
export function mediaFromPin(pin: Obj): RawMedia | null {
  const raw: RawMedia = { imageCands: [], mp4: [], hls: [] };
  const title = [pin.title, pin.grid_title, pin.seo_title].find(
    (t) => typeof t === "string" && t.trim(),
  ) as string | undefined;
  raw.title = title?.trim() ?? null;

  readImages(pin.images, raw);

  if (isObj(pin.videos)) readVideoList(pin.videos.video_list, raw);

  // Story pins keep their media inside pages -> blocks
  const sp = pin.story_pin_data;
  if (isObj(sp) && Array.isArray(sp.pages)) {
    for (const page of sp.pages) {
      if (!isObj(page) || !Array.isArray(page.blocks)) continue;
      for (const block of page.blocks) {
        if (!isObj(block)) continue;
        if (isObj(block.video)) readVideoList(block.video.video_list, raw);
        if (isObj(block.image)) readImages(block.image.images, raw);
      }
    }
  }

  // Catch-all: any video file URL anywhere inside THIS pin's own JSON (other key names, nested players...)
  try {
    const blob = JSON.stringify(pin);
    if (blob.length < 3_000_000) {
      const known = new Set([...raw.mp4, ...raw.hls].map((c) => c.url));
      for (const m of blob.matchAll(VIDEO_URL_RE)) {
        const u = m[0];
        if (known.has(u)) continue;
        try {
          if (!isMediaHost(new URL(u))) continue;
        } catch {
          continue;
        }
        known.add(u);
        (/\.m3u8/i.test(u) ? raw.hls : raw.mp4).push({ url: u });
      }
    }
  } catch {
    /* unserialisable: ignore */
  }
  raw.isVideo = raw.mp4.length > 0 || raw.hls.length > 0 || pin.is_video === true;

  if (!raw.imageCands.length && !raw.mp4.length && !raw.hls.length) return null;
  return raw;
}

const VIDEO_URL_RE = /https?:\/\/[^"'\\\s/]+\/videos\/[^"'\\\s]+?\.(?:mp4|m3u8)(?:\?[^"'\\\s]*)?/gi;

function mergeRaw(a: RawMedia | null, b: RawMedia | null): RawMedia | null {
  if (!a) return b;
  if (!b) return a;
  const uniq = (x: Cand[], y: Cand[]) => [...x, ...y.filter((c) => !x.some((d) => d.url === c.url))];
  return {
    imageCands: uniq(a.imageCands, b.imageCands),
    origImage: a.origImage ?? b.origImage,
    mp4: uniq(a.mp4, b.mp4),
    hls: uniq(a.hls, b.hls),
    isVideo: !!(a.isVideo || b.isVideo),
    title: a.title ?? b.title,
  };
}

/** Pulls the best pin out of a page's embedded JSON blocks. */
function mediaFromHtmlJson(html: string, pinId: string): RawMedia | null {
  for (const root of parseEmbeddedJson(html)) {
    for (const pin of findPinObjects(root, pinId)) {
      const m = mediaFromPin(pin);
      if (m) return m;
    }
  }
  return null;
}

function mediaFromMeta(meta: Record<string, string>): RawMedia | null {
  const raw: RawMedia = { imageCands: [], mp4: [], hls: [], title: meta["og:title"] || null };
  const vid = meta["og:video:secure_url"] || meta["og:video:url"] || meta["og:video"];
  if (vid) {
    raw.isVideo = true;
    if (/\.m3u8(?:[?#]|$)/i.test(vid)) raw.hls.push({ url: vid });
    else if (/\.mp4(?:[?#]|$)/i.test(vid)) raw.mp4.push({ url: vid });
  }
  if (meta["og:image"]) {
    raw.imageCands.push({
      url: meta["og:image"],
      width: num(Number(meta["og:image:width"])),
      height: num(Number(meta["og:image:height"])),
    });
  }
  return raw.imageCands.length || raw.mp4.length || raw.hls.length ? raw : null;
}

/* ------------------------------------------------------------------ */
/* Media URL verification                                              */
/* ------------------------------------------------------------------ */

interface Probe {
  ok: boolean;
  contentType: string | null;
  length: number | null;
}

const MEDIA_HEADERS = () => ({
  "User-Agent": userAgent(),
  Referer: "https://www.pinterest.com/",
  Accept: "*/*",
});

/** Checks that a media URL exists and reports its type and size, without downloading it. */
async function probe(urlStr: string): Promise<Probe> {
  let url: URL;
  try {
    url = new URL(urlStr);
  } catch {
    return { ok: false, contentType: null, length: null };
  }
  if (!isMediaHost(url)) return { ok: false, contentType: null, length: null };

  const attempt = async (method: "HEAD" | "GET"): Promise<Probe | null> => {
    try {
      const res = await fetch(url, {
        method,
        headers: method === "GET" ? { ...MEDIA_HEADERS(), Range: "bytes=0-0" } : MEDIA_HEADERS(),
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs()),
      });
      await res.body?.cancel().catch(() => {});
      if (res.status === 405 || res.status === 501) return null;
      if (!(res.status === 200 || res.status === 206)) return { ok: false, contentType: null, length: null };
      let length: number | null = null;
      const cr = res.headers.get("content-range")?.match(/\/(\d+)$/);
      if (cr) length = Number(cr[1]);
      else if (res.headers.get("content-length")) length = Number(res.headers.get("content-length"));
      return { ok: true, contentType: res.headers.get("content-type"), length };
    } catch {
      return null;
    }
  };

  const head = await attempt("HEAD");
  if (head?.ok) return head;
  // Some CDNs reject HEAD (403/405); a 1-byte ranged GET is a reliable second opinion.
  const get = await attempt("GET");
  return get ?? { ok: false, contentType: null, length: null };
}

function extFromMime(mime: string | null): string | null {
  if (!mime) return null;
  const m = mime.split(";")[0].trim().toLowerCase();
  const map: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/webm": "webm",
  };
  return map[m] ?? null;
}

function extFromUrl(u: string): string | null {
  const m = u.split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i);
  if (!m) return null;
  const e = m[1].toLowerCase();
  return e === "jpeg" ? "jpg" : e;
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
};

/* ------------------------------------------------------------------ */
/* Choosing the best file                                              */
/* ------------------------------------------------------------------ */

const area = (c: Cand) => (c.width ?? 0) * (c.height ?? 0);

/**
 * Pinterest serves resized copies under /736x/, /564x/, ... and the untouched upload under
 * /originals/. The original may have a different extension than the resized copy.
 */
function originalVariants(url: string): string[] {
  const m = url.match(/^(https?:\/\/[^/]+)\/(?:originals|\d+x\d*(?:_RS)?)\/(.+?)\.([a-z0-9]+)$/i);
  if (!m) return [];
  const [, host, path, ext] = m;
  const exts = [ext.toLowerCase(), "png", "jpg", "gif", "webp"].filter((e, i, a) => a.indexOf(e) === i);
  return exts.map((e) => `${host}/originals/${path}.${e}`);
}

async function chooseImage(
  raw: RawMedia,
): Promise<{ url: string; cand: Cand | null; probe: Probe; isOriginal: boolean } | null> {
  const sorted = [...raw.imageCands].sort((a, b) => area(b) - area(a));
  const best = sorted[0];

  // 1) what Pinterest says is the original
  const tried = new Set<string>();
  const queue: { url: string; cand: Cand | null; isOriginal: boolean }[] = [];
  const push = (url: string, cand: Cand | null, isOriginal: boolean) => {
    if (!tried.has(url)) {
      tried.add(url);
      queue.push({ url, cand, isOriginal });
    }
  };
  if (raw.origImage) push(raw.origImage.url, raw.origImage, true);

  for (const item of queue) {
    const p = await probe(item.url);
    if (p.ok && (p.contentType || "").toLowerCase().startsWith("image/")) {
      return { ...item, probe: p };
    }
  }

  // 2) guessed /originals/ URLs derived from the biggest known size (probed in parallel,
  //    only reached when Pinterest gave no usable `orig` entry)
  const guesses = (best ? originalVariants(best.url) : []).filter((g) => !tried.has(g));
  if (guesses.length) {
    const guessProbes = await Promise.all(guesses.map((g) => probe(g)));
    const hit = guesses.findIndex(
      (_, i) => guessProbes[i].ok && (guessProbes[i].contentType || "").toLowerCase().startsWith("image/"),
    );
    if (hit >= 0) {
      return {
        url: guesses[hit],
        cand: raw.origImage ?? best ?? null,
        probe: guessProbes[hit],
        isOriginal: true,
      };
    }
  }

  // 3) fall back to the largest size that actually exists
  for (const c of sorted) {
    if (tried.has(c.url)) continue;
    const p = await probe(c.url);
    if (p.ok && (p.contentType || "").toLowerCase().startsWith("image/")) {
      return { url: c.url, cand: c, probe: p, isOriginal: false };
    }
  }
  return null;
}

/**
 * Many HLS-only pins still have a plain MP4 next to the playlist. Pinterest uses two layouts:
 *   /videos/mc/hls/<path>.m3u8   ->  /videos/mc/720p/<path>.mp4
 *   /videos/iht/hls/<path>.m3u8  ->  /videos/iht/expMp4/<path>_720w.mp4
 */
function mp4FromHls(hlsUrl: string): string[] {
  const m = hlsUrl.match(/^(https?:\/\/[^/]+\/videos\/(mc|iht))\/hls\/(.+?)\.m3u8(?:\?.*)?$/i);
  if (!m) return [];
  const [, base, kind, path] = m;
  const stems = [path, path.replace(/_v\d+$/i, "")].filter((x, i, arr) => arr.indexOf(x) === i);
  const out: string[] = [];
  for (const stem of stems) {
    if (kind.toLowerCase() === "mc") for (const q of ["1080p", "720p", "480p", "360p"]) out.push(`${base}/${q}/${stem}.mp4`);
    else for (const w of ["1080w", "720w", "540w", "480w", "360w"]) out.push(`${base}/expMp4/${stem}_${w}.mp4`);
  }
  return out;
}

/** Rough quality score: real dimensions if known, else a hint from the URL (".../720p/..." or "_720w"). */
function score(c: Cand): number {
  if (c.width && c.height) return c.width * c.height;
  const q = c.url.match(/\/(\d{3,4})p\//) || c.url.match(/_(\d{3,4})w\.mp4/);
  return q ? Number(q[1]) ** 2 * 0.5625 : 0;
}

interface VideoChoice {
  url: string;
  cand: Cand | null;
  probe: Probe;
  /** true when the URL is an HLS playlist that must be converted to MP4 on download */
  hls: boolean;
}

async function chooseVideo(raw: RawMedia): Promise<VideoChoice | null> {
  const mp4 = [...raw.mp4].sort((a, b) => score(b) - score(a));
  const urls: { url: string; cand: Cand | null }[] = mp4.map((c) => ({ url: c.url, cand: c }));
  for (const h of [...raw.hls].sort((a, b) => score(b) - score(a))) {
    for (const u of mp4FromHls(h.url)) urls.push({ url: u, cand: null });
  }
  dbg("mp4 candidates:", urls.map((u) => u.url));

  const seen = new Set<string>();
  for (const item of urls) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    const p = await probe(item.url);
    const ct = (p.contentType || "").toLowerCase();
    dbg("probe", item.url, p.ok, ct, p.length);
    if (p.ok && (ct.startsWith("video/") || ct.includes("octet-stream") || /\.mp4(?:[?#]|$)/i.test(item.url))) {
      return { ...item, probe: p, hls: false };
    }
  }

  // No plain MP4 could be verified: use the streaming playlist; the server converts it to one MP4 file on download.
  if (raw.hls.length && hasFfmpeg()) {
    for (const h of [...raw.hls].sort((a, b) => score(b) - score(a))) {
      const p = await probe(h.url);
      dbg("probe hls", h.url, p.ok);
      if (p.ok) return { url: h.url, cand: h, probe: { ...p, length: null }, hls: true };
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Page + API retrieval                                                */
/* ------------------------------------------------------------------ */

async function fetchPinPage(pageUrl: URL): Promise<{ html: string; finalUrl: URL }> {
  const { res, url } = await fetchFollow(pageUrl, PAGE_HEADERS(), isPinterestPageHost);
  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel().catch(() => {});
    throw E.notFound();
  }
  if (res.status === 401) {
    await res.body?.cancel().catch(() => {});
    throw E.restricted();
  }
  if (res.status === 403 || res.status === 429 || res.status === 503) {
    await res.body?.cancel().catch(() => {});
    throw E.blocked();
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw E.upstream(`(HTTP ${res.status})`);
  }
  let html: string;
  try {
    html = await res.text();
  } catch (e) {
    throw isTimeoutError(e) ? E.timeout() : E.upstream();
  }
  return { html, finalUrl: url };
}

/** Pinterest's own web client loads pin data from this public JSON endpoint. */
async function fetchPinViaResourceApi(origin: string, pinId: string): Promise<Obj | null> {
  const data = JSON.stringify({ options: { id: pinId, field_set_key: "detailed", noCache: true }, context: {} });
  const url = new URL(
    `/resource/PinResource/get/?source_url=${encodeURIComponent(`/pin/${pinId}/`)}&data=${encodeURIComponent(data)}`,
    origin,
  );
  const { res } = await fetchFollow(
    url,
    {
      "User-Agent": userAgent(),
      Accept: "application/json, text/javascript, */*, q=0.01",
      "Accept-Language": "en-US,en;q=0.9",
      "X-Requested-With": "XMLHttpRequest",
      "X-Pinterest-AppState": "active",
      Referer: `${origin}/pin/${pinId}/`,
    },
    isPinterestPageHost,
  );
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  try {
    const json = (await res.json()) as unknown;
    const rr = isObj(json) ? json.resource_response : null;
    const d = isObj(rr) ? rr.data : null;
    return isObj(d) ? d : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Public entry point                                                  */
/* ------------------------------------------------------------------ */

export async function extractPin(input: string): Promise<PinMedia> {
  const url = parseUserInput(input);

  // 1) Resolve short links / find the pin id
  let pinId = extractPinId(url);
  let resolved = url;
  if (!pinId) {
    if (isShortLinkHost(url)) {
      const { res, url: finalUrl } = await fetchFollow(url, PAGE_HEADERS(), isPinterestPageHost);
      await res.body?.cancel().catch(() => {});
      if (res.status === 404 || res.status === 410) throw E.notFound();
      resolved = finalUrl;
      pinId = extractPinId(finalUrl);
      if (!pinId) throw E.notPin();
    } else {
      throw E.notPin();
    }
  }

  const pageUrl = new URL(`/pin/${pinId}/`, resolved.origin);

  // 2) Load the pin page
  const { html, finalUrl } = await fetchPinPage(pageUrl);
  const finalPinId = extractPinId(finalUrl) ?? pinId;
  const canonical = new URL(`/pin/${finalPinId}/`, finalUrl.origin);

  // 3) Find media: embedded page JSON -> Pinterest's JSON endpoint -> Open Graph tags
  const meta = parseMeta(html);
  const metaVideo =
    !!(meta["og:video"] || meta["og:video:url"] || meta["og:video:secure_url"]) || meta["twitter:card"] === "player";
  const hasVideoFiles = (r: RawMedia | null) => !!r && (r.mp4.length > 0 || r.hls.length > 0);
  let raw = mediaFromHtmlJson(html, finalPinId);
  dbg("page JSON:", raw ? { images: raw.imageCands.length, mp4: raw.mp4.length, hls: raw.hls.length, isVideo: raw.isVideo } : null, { metaVideo });

  // The page JSON often carries only the cover image of a video pin. When nothing in it is a video file but
  // anything hints this may be a video, ask Pinterest's JSON endpoint for this exact pin. (The hint can be a false
  // alarm, e.g. a related video pin on an image pin's page; the endpoint's data for THIS pin decides.)
  const htmlHintsVideo = /"video_list"|V_HLS|V_EXP|V_720P|"is_video"\s*:\s*true/i.test(html);
  if (!raw || (!hasVideoFiles(raw) && (raw.isVideo || metaVideo || htmlHintsVideo))) {
    try {
      const pin = await fetchPinViaResourceApi(finalUrl.origin, finalPinId);
      const fromApi = pin ? mediaFromPin(pin) : null;
      dbg("resource API:", fromApi ? { images: fromApi.imageCands.length, mp4: fromApi.mp4.length, hls: fromApi.hls.length } : null);
      raw = mergeRaw(raw, fromApi);
    } catch (e) {
      dbg("resource API failed:", e instanceof Error ? e.message : e);
    }
  }
  if (!raw) raw = mediaFromMeta(meta);
  else if (!hasVideoFiles(raw) && metaVideo) raw = mergeRaw(raw, mediaFromMeta(meta));
  if (!raw) throw E.noMedia();
  if (!raw.title) raw.title = meta["og:title"] || null;

  // 4) Pick and verify the best file
  const note: string[] = [];
  const isVideo = !!raw.isVideo || hasVideoFiles(raw) || metaVideo;

  if (isVideo) {
    // A video pin must never fall back to its cover image: either return the video or say why not.
    const v = await chooseVideo(raw);
    if (!v) {
      if (raw.hls.length && !hasFfmpeg()) {
        throw new AppError(
          "NO_MEDIA",
          "This video is only offered as a streaming playlist, and the server needs FFmpeg installed to turn it into an MP4 file.",
          422,
        );
      }
      throw new AppError(
        "NO_MEDIA",
        "This is a video pin, but Pinterest didn't give us a downloadable video file for it. Please try again in a moment.",
        422,
      );
    }
    const format = v.hls ? "mp4" : extFromMime(v.probe.contentType) ?? extFromUrl(v.url) ?? "mp4";
    const ext = format === "webm" ? "webm" : "mp4";
    const thumb = [...raw.imageCands].sort((a, b) => area(b) - area(a))[0]?.url ?? meta["og:image"] ?? null;
    return {
      pinId: finalPinId,
      type: "video",
      mediaUrl: v.url,
      thumbnailUrl: thumb,
      width: v.cand?.width ?? null,
      height: v.cand?.height ?? null,
      format: ext,
      mime: MIME_BY_EXT[ext],
      size: v.probe.length,
      filename: `pinterest-${finalPinId}.${ext}`,
      title: raw.title ?? null,
      pageUrl: canonical.toString(),
      note: v.cand?.width ? null : "Resolution unknown for this video.",
    };
  }

  const img = await chooseImage(raw);
  if (!img) throw E.noMedia();

  const format = extFromMime(img.probe.contentType) ?? extFromUrl(img.url) ?? "jpg";
  const best = [...raw.imageCands].sort((a, b) => area(b) - area(a))[0];
  const dims = img.cand?.width ? img.cand : raw.origImage ?? best;
  if (!img.isOriginal && best?.width) {
    note.push(`Pinterest only exposed a ${best.width}px-wide version of this image.`);
  }
  const thumb = raw.imageCands.find((c) => /\/(?:736x|564x|474x)\//.test(c.url))?.url ?? img.url;

  return {
    pinId: finalPinId,
    type: "image",
    mediaUrl: img.url,
    thumbnailUrl: thumb,
    width: img.isOriginal || img.cand === best ? dims?.width ?? null : img.cand?.width ?? null,
    height: img.isOriginal || img.cand === best ? dims?.height ?? null : img.cand?.height ?? null,
    format,
    mime: MIME_BY_EXT[format] ?? "image/jpeg",
    size: img.probe.length,
    filename: `pinterest-${finalPinId}.${format}`,
    title: raw.title ?? null,
    pageUrl: canonical.toString(),
    note: note.length ? note.join(" ") : null,
  };
}

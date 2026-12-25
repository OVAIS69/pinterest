# Riz Pinterest Gallery

Paste a Pinterest pin link (or a `pin.it` short link), preview the media, and save the real image or video file.
Next.js (App Router) + Tailwind CSS. The backend does the extraction and streams the file; the browser never talks to Pinterest directly.

## Quick start

```bash
npm install
cp .env.example .env.local     # optional, defaults work
npm run dev                    # http://localhost:3000
```

Production: `npm run build && npm start` (Node 18.18+).

## Verify against real Pinterest (do this first)

This project was built in a sandbox that cannot reach pinterest.com, so the extraction was tested against a local
stand-in (see "What was tested"). Confirm it on your machine / server with real pins:

```bash
npm run check:live -- "https://www.pinterest.com/pin/<id>/" "https://pin.it/<code>"
```

For every URL it extracts the media, downloads the actual file into `./live-check/`, checks the file signature
(JPEG/PNG/GIF/WebP/MP4/WebM) and, if `ffprobe` is installed, that it decodes. Try one image pin, one video pin and one
`pin.it` link. If something fails, the printed error code tells you which layer broke (see Troubleshooting).

## How extraction works (`src/lib/pinterest.ts`)

1. **Parse input**: finds the URL inside pasted text, accepts regional domains (`in.pinterest.com`, `pinterest.co.uk`, ...)
   and `pin.it`; anything else is rejected (this is also the SSRF guard).
2. **Resolve short links**: follows redirects manually, re-validating every hop against the host allow-list.
3. **Load the pin page** and read media from, in order:
   embedded page JSON (only objects whose id matches the pin, never "related pins") -> Pinterest's public pin JSON endpoint -> Open Graph tags.
4. **Pick the best file and verify it exists** (HEAD / 1-byte ranged GET):
   images: `images.orig`, else the `/originals/` URL derived from the largest size (trying .jpg/.png/.gif/.webp), else the largest size that exists;
   videos: the largest MP4 in `video_list`; for HLS-only pins it tries the sibling MP4 and verifies it.
5. **Download proxy** (`/api/download`): only `*.pinimg.com`, checks the first bytes are really an image/video, supports HTTP Range
   (video seeking, iOS Safari), sets `Content-Disposition` with a sanitised `pinterest-<id>.<ext>` filename.

## Video pins and FFmpeg

Most video pins have a plain MP4 and need nothing extra. Some are published only as a streaming playlist (HLS).
For those, the server uses **FFmpeg** to stitch the playlist into one MP4 file (no re-encoding, so quality is kept).
Install it on the machine that runs the app: `sudo apt install ffmpeg` (Debian/Ubuntu), `brew install ffmpeg` (macOS),
or add `RUN apt-get update && apt-get install -y ffmpeg` to your Dockerfile. Without FFmpeg, playlist-only videos
show a clear error; normal MP4 videos and images still work.
A video pin never falls back to its cover image: you get the video, or an error that says why.

## Debugging a pin that doesn't work

Run the server with `DEBUG_EXTRACT=1 npm run dev`. The terminal then prints what was found for each pin
(page JSON, Pinterest's JSON endpoint, every video candidate tried and whether it exists).
`npm run check:live -- <pin url>` does the same extraction from the command line.

## Environment variables (all optional)

| Variable | Default | Purpose |
|---|---|---|
| `RATE_LIMIT_PER_MIN` | 30 | Extractions per IP per minute (downloads allow 10x) |
| `UPSTREAM_TIMEOUT_MS` | 15000 | Timeout per request to Pinterest |
| `PINTEREST_USER_AGENT` | Chrome-like | Override the UA sent to Pinterest |
| `MAX_DOWNLOAD_MB` | 500 | Largest file the proxy will stream |
| `FFMPEG_PATH` | `ffmpeg` | Path to the FFmpeg binary (for playlist-only videos) |
| `DEBUG_EXTRACT` | off | Set to `1` to log extraction details |

`RIZ_TEST_ALLOWED_HOSTS` exists for the local test-suite only and is ignored when `NODE_ENV=production`.
No secrets are required. There is no API key because no third-party service is used.

## Deployment

**Recommended: a small VPS / container (Node 18+).** Pinterest is more likely to block well-known datacenter IP ranges.

```bash
npm ci && npm run build
PORT=3000 npm start     # put Nginx/Caddy in front for HTTPS
```

Vercel / Netlify also work technically, with three caveats:
- Their shared IPs are the most likely to be blocked by Pinterest (you'd see `UPSTREAM_BLOCKED`).
- Large video downloads are streamed through a function; check your plan's function duration/bandwidth limits (`maxDuration` is set in the route files).
- The rate limiter is in-memory per instance. For strict limits use an external store (e.g. Upstash Redis) in `src/lib/rateLimit.ts`.

## Troubleshooting

| Error code | Meaning / fix |
|---|---|
| `UPSTREAM_BLOCKED` | Pinterest returned 403/429/503 to your server. Wait, lower traffic, or host from a different network. |
| `NO_MEDIA` | The page loaded but no media was found. Pinterest probably changed its page layout: inspect the pin page's JSON and adjust `mediaFromPin()` / `mediaFromHtmlJson()`. |
| `NOT_FOUND` | Pin deleted (HTTP 404/410). |
| `PRIVATE_OR_RESTRICTED` | Login required. Private content is intentionally not bypassed. |
| `BAD_MEDIA` | The CDN returned something that isn't an image/video. |

## If Pinterest changes its layout, or blocks you

Pinterest has no public, keyless download API and may change its page structure at any time, so any scraper needs occasional maintenance.
Options, in order of preference:
1. Adjust the parser (it's layered, so one broken layer usually isn't fatal).
2. The official Pinterest API (developers.pinterest.com) is OAuth-based and returns the *authenticated user's* own content, so it can't serve arbitrary public pins.
3. Paid scraping providers (e.g. Apify actors, ScrapeCreators) exist. They bill per request or per subscription, and add a third party in the data path. Check their current pricing and terms; none is integrated here.

## Legal

Respect Pinterest's Terms of Service and creators' copyright. This tool only handles publicly accessible pins, does not bypass logins, private boards or DRM, and is not affiliated with Pinterest.

## What was tested (and what wasn't)

Tested here against a local stand-in server that mimics Pinterest's page/JSON/CDN behaviour and serves real image/video files:
81 backend checks (`npm test`) and 41 real-browser checks (Chrome via Playwright, desktop + iPhone emulation). These covered image, video,
short link, invalid URL, deleted pin, no-media pin, HLS-only fallback, fake (HTML-as-image) files, hostile filenames, SSRF attempts,
Range/seek, byte-identical downloads, ffprobe/ffmpeg decoding of the downloaded files, history, drag-and-drop, paste, copy, dark mode.

Not tested: live pinterest.com (unreachable from the build sandbox), real iOS/Android devices (only emulation, so confirm
"Save to Photos" on a real iPhone).

Run the suite yourself:
```bash
RIZ_TEST_ALLOWED_HOSTS=127.0.0.1:4010 npm run dev          # terminal 1
RIZ_TEST_ALLOWED_HOSTS=127.0.0.1:4010 npm test             # terminal 2 (needs ffmpeg/ffprobe)
```

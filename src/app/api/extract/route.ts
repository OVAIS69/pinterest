import { NextResponse } from "next/server";
import { AppError, E } from "@/lib/errors";
import { extractPin } from "@/lib/pinterest";
import { clientIp, limitPerMin, rateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function fail(err: unknown) {
  if (err instanceof AppError) {
    return NextResponse.json(
      { ok: false, error: { code: err.code, message: err.message } },
      { status: err.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  console.error("[extract] unexpected error", err);
  return NextResponse.json(
    { ok: false, error: { code: "UPSTREAM_ERROR", message: "Something went wrong. Please try again." } },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: Request) {
  try {
    if (!rateLimit(`extract:${clientIp(req)}`, limitPerMin())) throw E.rate();

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw E.invalid();
    }
    const input = typeof (body as { url?: unknown })?.url === "string" ? (body as { url: string }).url : "";
    if (input.length > 2000) throw E.invalid();

    const media = await extractPin(input);

    const q = new URLSearchParams({ u: media.mediaUrl, name: media.filename });
    const download = `/api/download?${q}`;
    const preview = `/api/download?${q}&inline=1`;
    const thumb = media.thumbnailUrl
      ? `/api/download?${new URLSearchParams({ u: media.thumbnailUrl, name: "thumb.jpg", inline: "1" })}`
      : null;

    // The raw CDN URL stays server-side except as an opaque query value for our proxy.
    const { mediaUrl: _omit, thumbnailUrl: _omit2, ...publicMedia } = media;
    void _omit;
    void _omit2;
    return NextResponse.json(
      { ok: true, media: { ...publicMedia, downloadUrl: download, previewUrl: preview, thumbUrl: thumb } },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return fail(err);
  }
}

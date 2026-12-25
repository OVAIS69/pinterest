import { NextResponse } from "next/server";
import { AppError, E } from "@/lib/errors";
import { clientIp, limitPerMin, rateLimit } from "@/lib/rateLimit";
import { proxyMedia } from "@/lib/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  try {
    // Video seeking issues many range requests, so this limit is looser than /api/extract.
    if (!rateLimit(`download:${clientIp(req)}`, limitPerMin() * 10)) throw E.rate();

    const { searchParams } = new URL(req.url);
    const u = searchParams.get("u");
    if (!u) throw E.invalid();
    return await proxyMedia(req, u, searchParams.get("name"), searchParams.get("inline") === "1");
  } catch (err) {
    const e = err instanceof AppError ? err : null;
    if (!e) console.error("[download] unexpected error", err);
    return NextResponse.json(
      {
        ok: false,
        error: { code: e?.code ?? "UPSTREAM_ERROR", message: e?.message ?? "Download failed. Please try again." },
      },
      { status: e?.status ?? 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

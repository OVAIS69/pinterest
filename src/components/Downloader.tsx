"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "./Toast";

interface Media {
  pinId: string;
  type: "image" | "video";
  width: number | null;
  height: number | null;
  format: string;
  mime: string;
  size: number | null;
  filename: string;
  title: string | null;
  pageUrl: string;
  note: string | null;
  downloadUrl: string;
  previewUrl: string;
  thumbUrl: string | null;
}

interface HistoryItem {
  pinId: string;
  type: "image" | "video";
  title: string | null;
  pageUrl: string;
  thumbUrl: string | null;
  filename: string;
  ts: number;
}

const HISTORY_KEY = "riz-history";

const fmtSize = (b: number | null) =>
  b == null ? "Unknown" : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;

function loadHistory(): HistoryItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

const Icon = {
  paste: <path d="M9 4h6v3H9zM8 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  down: <path d="M12 3v12m0 0-5-5m5 5 5-5M5 21h14" />,
  copy: <path d="M9 9h10v12H9zM5 15V3h10" />,
  share: <path d="M12 16V3m0 0L7 8m5-5 5 5M5 14v6h14v-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
};
function Ico({ d, size = 18 }: { d: React.ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {d}
    </svg>
  );
}

export function Downloader() {
  const toast = useToast();
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [error, setError] = useState("");
  const [media, setMedia] = useState<Media | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dl, setDl] = useState<{ busy: boolean; pct: number | null }>({ busy: false, pct: null });
  const [shareFile, setShareFile] = useState<File | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => setHistory(loadHistory()), []);

  const extract = useCallback(
    async (value: string) => {
      const url = value.trim();
      if (!url) {
        setStatus("error");
        setError("Paste a Pinterest link first.");
        inputRef.current?.focus();
        return;
      }
      setStatus("loading");
      setError("");
      setMedia(null);
      setShareFile(null);
      try {
        const res = await fetch("/api/extract", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) {
          throw new Error(json?.error?.message || "Something went wrong. Please try again.");
        }
        setMedia(json.media);
        setStatus("done");
        setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60);
      } catch (e) {
        setStatus("error");
        setError(e instanceof TypeError ? "Can't reach the server. Check your connection and try again." : (e as Error).message);
      }
    },
    [],
  );

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return toast("Your clipboard is empty.", "info");
      setInput(text.trim());
      extract(text);
    } catch {
      toast("Clipboard access was blocked. Paste with Ctrl+V or long-press instead.", "error");
      inputRef.current?.focus();
    }
  };

  const clear = () => {
    setInput("");
    setError("");
    setStatus("idle");
    setMedia(null);
    inputRef.current?.focus();
  };

  const another = () => {
    clear();
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
    if (text) {
      setInput(text.trim());
      extract(text);
    }
  };

  const remember = (m: Media) => {
    const item: HistoryItem = {
      pinId: m.pinId, type: m.type, title: m.title, pageUrl: m.pageUrl,
      thumbUrl: m.thumbUrl, filename: m.filename, ts: Date.now(),
    };
    const next = [item, ...loadHistory().filter((h) => h.pinId !== m.pinId)].slice(0, 12);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch {}
    setHistory(next);
  };

  const save = async () => {
    if (!media || dl.busy) return;
    setDl({ busy: true, pct: 0 });
    try {
      const res = await fetch(media.downloadUrl);
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error?.message || "Download failed.");
      }
      const total = Number(res.headers.get("content-length")) || media.size || 0;
      const chunks: Uint8Array[] = [];
      if (res.body) {
        const reader = res.body.getReader();
        let got = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          got += value.byteLength;
          setDl({ busy: true, pct: total ? Math.min(99, Math.round((got / total) * 100)) : null });
        }
      }
      const blob = chunks.length
        ? new Blob(chunks as BlobPart[], { type: media.mime })
        : await res.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = media.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 30_000);

      const file = new File([blob], media.filename, { type: media.mime });
      if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) setShareFile(file);

      remember(media);
      toast(`Downloaded ${media.filename}`, "success");
    } catch (e) {
      // Fall back to a plain browser download so the user is never stuck.
      toast((e as Error).message || "Download failed.", "error");
      window.location.href = media.downloadUrl;
    } finally {
      setDl({ busy: false, pct: null });
    }
  };

  const share = async () => {
    if (!shareFile) return;
    try {
      await navigator.share({ files: [shareFile] });
    } catch {
      /* user dismissed the sheet */
    }
  };

  const copyLink = async () => {
    if (!media) return;
    try {
      await navigator.clipboard.writeText(media.pageUrl);
      toast("Pin link copied.", "success");
    } catch {
      toast("Couldn't copy. Select the link and copy it manually.", "error");
    }
  };

  const loading = status === "loading";

  return (
    <div>
      <form
        onSubmit={(e) => { e.preventDefault(); extract(input); }}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`rounded-[2rem] border bg-surface p-3 shadow-card transition ${dragging ? "border-berry ring-4 ring-berry/20" : "border-line"}`}
      >
        <label htmlFor="pin-url" className="sr-only">Pinterest link</label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <input
              id="pin-url"
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={dragging ? "Drop the link here" : "Paste a Pinterest link"}
              aria-invalid={status === "error"}
              aria-describedby={status === "error" ? "pin-error" : undefined}
              className="h-14 w-full rounded-2xl bg-mist pl-5 pr-24 text-base text-ink placeholder:text-muted/80 outline-none ring-berry/40 focus:ring-2"
            />
            <div className="absolute inset-y-0 right-2 flex items-center gap-1">
              {input && (
                <button type="button" onClick={clear} aria-label="Clear input" className="grid h-9 w-9 place-items-center rounded-full text-muted transition hover:bg-line hover:text-ink">
                  <Ico d={Icon.x} size={16} />
                </button>
              )}
              <button type="button" onClick={paste} aria-label="Paste from clipboard" title="Paste from clipboard" className="grid h-9 w-9 place-items-center rounded-full text-muted transition hover:bg-line hover:text-ink">
                <Ico d={Icon.paste} size={17} />
              </button>
            </div>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-14 items-center justify-center gap-2 rounded-2xl bg-gradient-to-br from-[#E23F7B] to-[#5B2A9B] px-8 text-base font-semibold text-white shadow-lg shadow-berry/25 transition hover:brightness-110 active:scale-[.98] disabled:opacity-80"
          >
            {loading ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                Finding media
              </>
            ) : (
              <>
                <Ico d={Icon.down} /> Download
              </>
            )}
          </button>
        </div>
      </form>

      {status === "error" && (
        <p id="pin-error" role="alert" className="mt-4 rounded-2xl border border-berry/30 bg-berry/10 px-5 py-3 text-left text-sm text-ink">
          {error}
        </p>
      )}

      <div ref={resultRef} className="scroll-mt-24">
        {loading && (
          <div className="mt-6 grid gap-5 rounded-[2rem] border border-line bg-surface p-4 shadow-card sm:grid-cols-[minmax(0,18rem)_1fr]" aria-busy="true">
            <div className="skeleton aspect-[3/4] animate-shimmer rounded-3xl" />
            <div className="space-y-4 py-2">
              <div className="skeleton h-6 w-2/3 animate-shimmer rounded-lg" />
              <div className="skeleton h-4 w-1/2 animate-shimmer rounded-lg" />
              <div className="skeleton h-4 w-3/5 animate-shimmer rounded-lg" />
              <div className="skeleton mt-8 h-14 w-full animate-shimmer rounded-2xl" />
            </div>
          </div>
        )}

        {status === "done" && media && (
          <article className="mt-6 grid animate-open gap-6 rounded-[2rem] border border-line bg-surface p-4 text-left shadow-card sm:grid-cols-[minmax(0,18rem)_1fr] sm:p-5">
            <div className="overflow-hidden rounded-3xl bg-mist">
              {media.type === "video" ? (
                <video
                  key={media.previewUrl}
                  src={media.previewUrl}
                  poster={media.thumbUrl ?? undefined}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-[32rem] w-full bg-black object-contain"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={media.previewUrl} alt={media.title || "Pinterest image preview"} className="max-h-[32rem] w-full object-contain" />
              )}
            </div>

            <div className="flex min-w-0 flex-col">
              <h2 className="font-display text-2xl font-bold leading-tight tracking-tight [overflow-wrap:anywhere]">
                {media.title || (media.type === "video" ? "Pinterest video" : "Pinterest image")}
              </h2>
              <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
                {[
                  ["Type", media.type === "video" ? "Video" : "Image"],
                  ["Format", media.format.toUpperCase()],
                  ["Resolution", media.width && media.height ? `${media.width} × ${media.height}` : "Not available"],
                  ["File size", fmtSize(media.size)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-2xl bg-mist px-4 py-3">
                    <dt className="text-muted">{k}</dt>
                    <dd className="mt-0.5 font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
              {media.note && <p className="mt-4 rounded-2xl bg-plum/10 px-4 py-3 text-sm">{media.note}</p>}

              <div className="mt-6 flex flex-col gap-3">
                <button
                  onClick={save}
                  disabled={dl.busy}
                  className="relative inline-flex h-14 items-center justify-center gap-2 overflow-hidden rounded-2xl bg-gradient-to-br from-[#E23F7B] to-[#5B2A9B] text-base font-semibold text-white shadow-lg shadow-berry/25 transition hover:brightness-110 active:scale-[.98] disabled:cursor-wait"
                >
                  {dl.busy && dl.pct !== null && (
                    <span className="absolute inset-y-0 left-0 bg-white/25 transition-[width]" style={{ width: `${dl.pct}%` }} />
                  )}
                  <span className="relative inline-flex items-center gap-2">
                    {dl.busy ? (
                      <>
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                        {dl.pct !== null ? `Downloading ${dl.pct}%` : "Downloading"}
                      </>
                    ) : (
                      <>
                        <Ico d={Icon.down} /> Download {media.type === "video" ? "video" : "image"} ({media.format.toUpperCase()})
                      </>
                    )}
                  </span>
                </button>

                {shareFile && (
                  <button onClick={share} className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-line font-semibold transition hover:border-berry">
                    <Ico d={Icon.share} /> Save to Photos or share
                  </button>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <button onClick={copyLink} className="inline-flex h-12 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border border-line text-sm font-medium transition hover:border-berry sm:gap-2 sm:text-base">
                    <Ico d={Icon.copy} size={16} /> Copy pin link
                  </button>
                  <button onClick={another} className="inline-flex h-12 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border border-line text-sm font-medium transition hover:border-berry sm:gap-2 sm:text-base">
                    <Ico d={Icon.plus} size={16} /> Download another
                  </button>
                </div>
              </div>
            </div>
          </article>
        )}
      </div>

      {history.length > 0 && (
        <section className="mt-12 text-left" aria-labelledby="history-h">
          <div className="flex items-center justify-between">
            <h2 id="history-h" className="font-display text-lg font-semibold">Recent downloads</h2>
            <button
              onClick={() => { try { localStorage.removeItem(HISTORY_KEY); } catch {} setHistory([]); toast("History cleared.", "info"); }}
              className="rounded-full px-3 py-1 text-sm text-muted transition hover:text-ink"
            >
              Clear history
            </button>
          </div>
          <ul className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6">
            {history.map((h) => (
              <li key={h.pinId}>
                <button
                  onClick={() => { setInput(h.pageUrl); extract(h.pageUrl); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                  title={h.title || h.filename}
                  className="group relative block aspect-square w-full overflow-hidden rounded-2xl border border-line bg-mist transition hover:border-berry"
                >
                  {h.thumbUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={h.thumbUrl} alt={h.title || h.filename} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />
                  )}
                  {h.type === "video" && (
                    <span className="absolute bottom-1.5 left-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">Video</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">Stored only in this browser. Select one to load it again.</p>
        </section>
      )}
    </div>
  );
}

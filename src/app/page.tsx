import { Brand } from "@/components/Logo";
import { Downloader } from "@/components/Downloader";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ToastProvider } from "@/components/Toast";

const steps = [
  { n: "1", t: "Copy the pin link", d: "In Pinterest, open a photo or video pin, tap Share, then Copy link. A pin.it short link works too." },
  { n: "2", t: "Paste it above", d: "Paste the link, drop it onto the box, or use the clipboard button. We find the original file for you." },
  { n: "3", t: "Check and save", d: "Preview the pin, see its size and resolution, then save the real image or video to your device." },
];

const faqs = [
  {
    q: "Which links work?",
    a: "Public Pinterest pin links (pinterest.com/pin/…, regional domains such as in.pinterest.com) and pin.it short links, for both image and video pins. Boards and profiles aren't supported. Open a single pin and copy its link.",
  },
  {
    q: "What quality do I get?",
    a: "The highest Pinterest makes available: the original upload for images and the largest MP4 for videos. If Pinterest only exposes a smaller version, the preview tells you.",
  },
  {
    q: "Why does it say a pin is private or can't be downloaded?",
    a: "Private pins, secret boards and anything behind a login are off limits. If Pinterest blocks our server for a moment, wait a few minutes and try again.",
  },
  {
    q: "Where does the file go on my phone?",
    a: "Android and desktop browsers save to your Downloads folder. On iPhone, use Save to Photos or share after downloading to put it in your photo library.",
  },
  {
    q: "Do you keep my links or downloads?",
    a: "No. Files stream straight from Pinterest to your device. Your recent downloads list lives only in this browser and you can clear it any time.",
  },
  {
    q: "Is it okay to download any pin?",
    a: "Pins belong to their creators. Download for personal reference and inspiration, and get permission before you repost or use someone's work commercially.",
  },
];

export default function Home() {
  return (
    <ToastProvider>
      <header className="sticky top-0 z-40 border-b border-line/70 bg-paper/80 backdrop-blur-lg">
        <div className="mx-auto flex h-[4.5rem] max-w-5xl items-center justify-between gap-2 px-4 sm:px-5">
          <a href="#top" aria-label="Riz Pinterest Gallery home">
            <Brand />
          </a>
          <nav aria-label="Main" className="flex items-center gap-0 whitespace-nowrap text-sm font-medium sm:gap-2">
            <a href="#top" className="hidden rounded-full px-3 py-2 text-muted transition hover:text-ink sm:block">Home</a>
            <a href="#how" className="rounded-full px-2 py-2 text-muted transition hover:text-ink sm:px-3">How it works</a>
            <a href="#faq" className="rounded-full px-2 py-2 text-muted transition hover:text-ink sm:px-3">FAQ</a>
            <ThemeToggle />
          </nav>
        </div>
      </header>

      <main id="top">
        <section className="mx-auto max-w-3xl px-5 pb-20 pt-14 text-center sm:pt-20">
          <div className="flex justify-center">
            <Brand size="lg" />
          </div>
          <h1 className="mt-12 font-display text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">
            Your Pinterest Inspiration, Saved.
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-lg text-muted">
            Download your favourite Pinterest photos and videos in their highest available quality. Just paste, click, and save.
          </p>
          <div className="mt-10">
            <Downloader />
          </div>
        </section>

        <section id="how" className="mx-auto max-w-5xl px-5 py-20">
          <h2 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">How it works</h2>
          <ol className="mt-10 grid gap-5 md:grid-cols-3">
            {steps.map((s) => (
              <li key={s.n} className="rounded-[1.75rem] border border-line bg-surface p-6">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-gradient-to-br from-[#E23F7B] to-[#5B2A9B] font-display text-lg font-bold text-white">{s.n}</span>
                <h3 className="mt-5 font-display text-xl font-semibold">{s.t}</h3>
                <p className="mt-2 text-muted">{s.d}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="faq" className="mx-auto max-w-3xl px-5 py-20">
          <h2 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">Questions, answered</h2>
          <div className="mt-8 divide-y divide-line rounded-[1.75rem] border border-line bg-surface">
            {faqs.map((f) => (
              <details key={f.q} className="group px-6 py-5">
                <summary className="flex cursor-pointer items-center justify-between gap-4 font-display text-lg font-semibold">
                  {f.q}
                  <svg className="chev h-5 w-5 shrink-0 text-muted transition" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                </summary>
                <p className="mt-3 max-w-prose text-muted">{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-line/70">
        <div className="mx-auto flex max-w-5xl flex-col items-start justify-between gap-4 px-5 py-10 text-sm text-muted sm:flex-row sm:items-center">
          <Brand />
          <p className="max-w-md">
            Riz Pinterest Gallery is an independent tool and isn&apos;t affiliated with Pinterest. Pins belong to their creators.
          </p>
        </div>
      </footer>
    </ToastProvider>
  );
}

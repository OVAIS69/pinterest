import { useId } from "react";

/**
 * Riz mark: a rounded tile holding an "R" whose leg is a download arrow.
 * (R = Riz, arrow = save.)
 */
export function LogoMark({ size = 40 }: { size?: number }) {
  const id = useId();
  const g = `${id}-g`;
  const h = `${id}-h`;
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={g} x1="4" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse">
          <stop stopColor="#F0508A" />
          <stop offset=".55" stopColor="#B2358F" />
          <stop offset="1" stopColor="#5B2A9B" />
        </linearGradient>
        <radialGradient id={h} cx=".25" cy=".15" r=".8">
          <stop stopColor="#fff" stopOpacity=".35" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="14" fill={`url(#${g})`} />
      <rect x="2" y="2" width="44" height="44" rx="14" fill={`url(#${h})`} />
      <g stroke="#fff" strokeWidth="4.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16.5 36V12.5h8.2a6.4 6.4 0 0 1 0 12.8H16.5" />
        <path d="M27.5 27v8.5m-4-3.8 4 4 4-4" />
      </g>
    </svg>
  );
}

/** Wordmark lockup. `md` for header/footer, `lg` for the hero. */
export function Brand({ size = "md", className = "" }: { size?: "md" | "lg"; className?: string }) {
  const lg = size === "lg";
  return (
    <span className={`inline-flex items-center text-left ${lg ? "gap-4" : "gap-2.5"} ${className}`}>
      <span className="sm:hidden"><LogoMark size={lg ? 60 : 36} /></span>
      <span className="hidden sm:inline-flex"><LogoMark size={lg ? 76 : 40} /></span>
      <span className="flex flex-col whitespace-nowrap">
        <span
          className={`font-brand font-extrabold tracking-[-0.03em] text-ink ${lg ? "text-[3.25rem] leading-[.85] sm:text-[4.25rem]" : "text-[1.7rem] leading-[.9] sm:text-[1.9rem]"}`}
        >
          Riz
        </span>
        <span
          className={`font-brand italic text-muted ${lg ? "mt-2 text-lg sm:text-[1.4rem]" : "mt-1 text-[0.8rem] sm:text-[0.9rem]"} leading-none`}
        >
          Pinterest Gallery
        </span>
      </span>
    </span>
  );
}

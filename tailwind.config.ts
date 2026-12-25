import type { Config } from "tailwindcss";

const v = (n: string) => `rgb(var(--${n}) / <alpha-value>)`;

export default {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: v("paper"),
        surface: v("surface"),
        ink: v("ink"),
        muted: v("muted"),
        line: v("line"),
        berry: v("berry"),
        plum: v("plum"),
        mist: v("mist"),
      },
      fontFamily: {
        brand: ['"Fraunces Variable"', "ui-serif", "Georgia", "serif"],
        display: ['"Bricolage Grotesque Variable"', "ui-sans-serif", "system-ui", "sans-serif"],
        sans: ['"Instrument Sans Variable"', "ui-sans-serif", "system-ui", "sans-serif"],
      },
      boxShadow: {
        card: "0 1px 2px rgb(var(--shadow) / .06), 0 24px 48px -24px rgb(var(--shadow) / .28)",
      },
      keyframes: {
        open: { from: { opacity: "0", transform: "translateY(10px) scale(.985)" }, to: { opacity: "1", transform: "none" } },
        shimmer: { to: { backgroundPosition: "-200% 0" } },
        toast: { from: { opacity: "0", transform: "translateY(8px)" }, to: { opacity: "1", transform: "none" } },
      },
      animation: {
        open: "open .45s cubic-bezier(.2,.8,.2,1)",
        shimmer: "shimmer 1.4s linear infinite",
        toast: "toast .25s ease-out",
      },
    },
  },
  plugins: [],
} satisfies Config;

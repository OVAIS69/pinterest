import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Riz Pinterest Gallery - Download Pinterest photos and videos",
  description:
    "Download your favourite Pinterest photos and videos in their highest available quality. Just paste, click, and save.",
};
export const viewport: Viewport = { themeColor: [{ color: "#FBF9FC", media: "(prefers-color-scheme: light)" }, { color: "#120D1A", media: "(prefers-color-scheme: dark)" }] };

const themeScript = `try{var t=localStorage.getItem('riz-theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}

"use client";
import { createContext, useCallback, useContext, useState } from "react";

type Kind = "success" | "error" | "info";
interface T { id: number; kind: Kind; text: string }
const Ctx = createContext<(text: string, kind?: Kind) => void>(() => {});
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<T[]>([]);
  const push = useCallback((text: string, kind: Kind = "info") => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s.slice(-2), { id, kind, text }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 3600);
  }, []);
  const dot = { success: "bg-emerald-500", error: "bg-berry", info: "bg-plum" } as const;
  return (
    <Ctx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
        {items.map((t) => (
          <div key={t.id} className="pointer-events-auto flex max-w-md animate-toast items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-sm shadow-card">
            <span className={`h-2 w-2 shrink-0 rounded-full ${dot[t.kind]}`} />
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

import { useEffect, useState, type ReactNode } from "react";
import { fileUrl } from "./api";
import { t } from "./i18n";

const ICONS: Record<string, string> = {
  volume: "M11 5 6 9H2v6h4l5 4V5ZM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14",
  headphones: "M3 18v-6a9 9 0 0 1 18 0v6M21 19a2 2 0 0 1-2 2h-3v-7h5v5ZM3 19a2 2 0 0 0 2 2h3v-7H3v5Z",
  image: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM21 15l-5-5L5 21",
  pencil: "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z",
  x: "M18 6 6 18M6 6l12 12",
  dashboard: "M3 3h8v8H3zM13 3h8v5h-8zM13 11h8v10h-8zM3 14h8v7H3z",
  card: "M2 6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6ZM2 10h20M6 15h4",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  book: "M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2V4ZM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7V4Z",
  layers: "M12 2 2 7l10 5 10-5-10-5ZM2 17l10 5 10-5M2 12l10 5 10-5",
  tag: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8ZM7 7h.01",
  mic: "M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3ZM19 11a7 7 0 0 1-14 0M12 18v4",
  megaphone: "M3 11v2a1 1 0 0 0 1 1h3l8 5V5L7 10H4a1 1 0 0 0-1 1ZM19 9a4 4 0 0 1 0 6",
  chart: "M3 3v18h18M8 17v-5M13 17V7M18 17v-8",
  sliders: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
  file: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6ZM14 2v6h6M8 13h8M8 17h8",
};
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg className="svg-icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
  );
}

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const reload = () => {
    setLoading(true); setError("");
    fn().then((d) => setData(d)).catch((e) => setError(e.message)).finally(() => setLoading(false));
  };
  useEffect(reload, deps); // eslint-disable-line
  return { data, error, loading, reload, setData };
}

export function Loading() { return <div className="muted pad">{t("Loading…")}</div>; }
export function Err({ msg }: { msg: string }) { return msg ? <div className="alert error">{t(msg)}</div> : null; }

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="page-head"><h1>{t(title)}</h1><div className="row gap">{actions}</div></div>
      {children}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`}>
        <div className="modal-head"><h2>{t(title)}</h2><button className="icon" aria-label="close" onClick={onClose}><Icon name="x" /></button></div>
        {children}
      </div>
    </div>
  );
}

export function AuthImage({ id }: { id: number }) {
  const [src, setSrc] = useState<string | null>(null);
  const [type, setType] = useState("");
  useEffect(() => {
    fileUrl(id).then(async (u) => {
      const b = await fetch(u).then((r) => r.blob());
      setType(b.type); setSrc(u);
    }).catch(() => setSrc(null));
  }, [id]);
  if (!src) return <div className="muted">{t("Loading receipt…")}</div>;
  if (type === "application/pdf") return <a href={src} target="_blank" rel="noreferrer">{t("Open PDF receipt")}</a>;
  return <a href={src} target="_blank" rel="noreferrer"><img className="receipt" src={src} alt="receipt" /></a>;
}

export function AuthAudio({ id }: { id: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { fileUrl(id).then(setSrc).catch(() => setSrc(null)); }, [id]);
  return src ? <audio controls src={src} /> : <span className="muted small">…</span>;
}

export function Badge({ value }: { value: string }) {
  return <span className={`badge b-${value}`}>{t(value)}</span>;
}

export function Score({ v }: { v: number | null | undefined }) {
  if (v == null) return <span className="muted">—</span>;
  const c = v >= 4 ? "good" : v >= 2.5 ? "mid" : "low";
  return <span className={`score ${c}`}>{v}</span>;
}

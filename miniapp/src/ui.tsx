import { useEffect, useState, type ReactNode } from "react";
import { fileUrl } from "./api";
import { useT } from "./i18n";

const ICONS: Record<string, string> = {
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  chart: "M3 3v18h18M8 17v-5M13 17V7M18 17v-8",
  user: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  cap: "M22 10 12 5 2 10l10 5 10-5ZM6 12v5c3 2 9 2 12 0v-5",
  headphones: "M3 18v-6a9 9 0 0 1 18 0v6M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3v5ZM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3v5Z",
  check: "M10 6h11M10 12h11M10 18h11M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17",
  play: "M6 4l14 8-14 8V4Z",
  star: "M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9L12 2.5Z",
  back: "M15 18l-6-6 6-6",
  card: "M2 6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6ZM2 10h20M6 15h4",
  arrow: "M5 12h14M13 6l6 6-6 6",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 7v5l3 2",
  flame: "M12 22a7 7 0 0 0 7-7c0-4-3-6-4-10-3 2-3 5-3 7-1-1-2-2-2-4-3 2-5 5-5 7a7 7 0 0 0 7 7Z",
  upload: "M12 16V4M7 9l5-5 5 5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2",
  redo: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5",
  prev: "M19 20 9 12l10-8v16ZM5 19V5",
  next: "M5 4l10 8-10 8V4ZM19 5v14",
  pause: "M7 5h3v14H7zM14 5h3v14h-3z",
  volume: "M11 5 6 9H2v6h4l5 4V5ZM15.5 8.5a5 5 0 0 1 0 7",
  lock: "M5 11h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1ZM8 11V7a4 4 0 0 1 8 0v4",
  tick: "M20 6 9 17l-5-5",
  cross: "M18 6 6 18M6 6l12 12",
  alert: "M12 8v5M12 17h.01",
  phone: "M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM11 18h2",
  ban: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM5 5l14 14",
};
export function Icon({ name, size = 20, fill = false }: { name: keyof typeof ICONS | string; size?: number; fill?: boolean }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} fill={fill ? "currentColor" : "none"} stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
  );
}

export function Spinner({ label }: { label?: string }) {
  const t = useT();
  return (
    <div className="center muted">
      <div className="spinner" />
      <p>{label ?? t("loading")}</p>
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  const t = useT();
  return (
    <div className="card error">
      <p>{error}</p>
      {onRetry && <button className="btn secondary" onClick={onRetry}>{t("retry")}</button>}
    </div>
  );
}

/** Screen heading: tinted icon, title and an optional hint. */
export function PageHead({ icon, title, hint }: { icon: string; title: string; hint?: string }) {
  return (
    <header className="page-head">
      <span className="head-icon"><Icon name={icon} size={24} /></span>
      <h1>{title}</h1>
      {hint && <p className="muted">{hint}</p>}
    </header>
  );
}

/** Full-screen message (sent, blocked, open in Telegram). */
export function Notice({ icon, tone = "ok", children }: { icon: string; tone?: "ok" | "bad"; children: ReactNode }) {
  return (
    <div className="card notice">
      <span className={`head-icon big ${tone}`}><Icon name={icon} size={34} /></span>
      {children}
    </div>
  );
}

export function Section({ title, children, right }: { title?: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="section">
      {title && <div className="section-title"><span>{title}</span>{right}</div>}
      {children}
    </section>
  );
}

/** Plays a protected file (fetched with the auth header). */
export function AuthAudio({ id, label }: { id: number; label?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fileUrl(id).then((u) => alive && setSrc(u)).catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, [id]);
  if (failed) return null;
  return (
    <div className="audio">
      {label && <div className="audio-label">{label}</div>}
      {src ? <audio controls preload="metadata" src={src} /> : <div className="spinner small" />}
    </div>
  );
}

export function scoreClass(score: number | null | undefined) {
  if (score == null) return "none";
  if (score >= 4) return "good";
  if (score >= 2.5) return "mid";
  return "low";
}

export function ScoreChip({ score }: { score: number | null | undefined }) {
  return <span className={`chip score-${scoreClass(score)}`}>{score == null ? "—" : `${score}/5`}</span>;
}

export function ScoreRing({ score }: { score: number }) {
  const pct = Math.max(0, Math.min(1, score / 5));
  const r = 52, c = 2 * Math.PI * r;
  return (
    <svg className={`ring score-${scoreClass(score)}`} viewBox="0 0 120 120" width="140" height="140">
      <circle cx="60" cy="60" r={r} className="ring-bg" />
      <circle cx="60" cy="60" r={r} className="ring-fg" strokeDasharray={`${c * pct} ${c}`}
        transform="rotate(-90 60 60)" />
      <text x="60" y="58" textAnchor="middle" className="ring-num">{score}</text>
      <text x="60" y="80" textAnchor="middle" className="ring-den">/ 5</text>
    </svg>
  );
}

export function haptic(kind: "success" | "error" | "light") {
  const h = window.Telegram?.WebApp?.HapticFeedback;
  if (!h) return;
  if (kind === "light") h.impactOccurred("light");
  else h.notificationOccurred(kind);
}

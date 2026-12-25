import type { AnswerType, Option } from "./api";
import { useT } from "./i18n";

export interface Answer { ids: number[]; text: string }
export const EMPTY: Answer = { ids: [], text: "" };
export const filled = (kind: AnswerType, a: Answer) =>
  kind === "choice" || kind === "checkbox" ? a.ids.length > 0 : a.text.trim().length > 0;

/** The answer field for a question's type, like a form: options, checkboxes, a line or a paragraph. */
export default function AnswerForm({ kind, options, value, onChange, disabled, correct }: {
  kind: AnswerType; options: Option[]; value: Answer; onChange: (a: Answer) => void; disabled?: boolean;
  /** Set once checked: marks right and wrong options. */
  correct?: number[];
}) {
  const t = useT();
  if (kind === "short") {
    return <input className="answer-input" value={value.text} disabled={disabled} maxLength={500}
      placeholder={t("short_placeholder")} onChange={(e) => onChange({ ids: [], text: e.target.value })} />;
  }
  if (kind === "paragraph") {
    return <textarea className="answer-input" rows={7} value={value.text} disabled={disabled} maxLength={5000}
      placeholder={t("paragraph_placeholder")} onChange={(e) => onChange({ ids: [], text: e.target.value })} />;
  }
  const many = kind === "checkbox";
  const toggle = (id: number) => onChange({
    text: "",
    ids: !many ? [id] : value.ids.includes(id) ? value.ids.filter((x) => x !== id) : [...value.ids, id],
  });
  return (
    <div className="options">
      <p className="muted small">{t(many ? "pick_many" : "pick_one")}</p>
      {options.map((o) => {
        const on = value.ids.includes(o.id);
        const state = !correct ? (on ? "picked" : "") : correct.includes(o.id) ? "right" : on ? "wrong" : "dim";
        return (
          <button key={o.id} className={`option ${state}`} disabled={disabled} aria-pressed={on} onClick={() => toggle(o.id)}>
            <span className={`tick-box ${many ? "square" : ""} ${on ? "on" : ""}`} />{o.text}
          </button>
        );
      })}
    </div>
  );
}

import { useEffect, useState } from "react";
import { api, ApiError, type Attempt, type QuestionFull } from "../api";
import { useT } from "../i18n";
import AnswerForm, { EMPTY, filled } from "../AnswerForm";
import Reveal from "../Reveal";
import { sendAnswer } from "../send";
import { AuthAudio, ErrorBox, haptic, Icon, Spinner } from "../ui";

export default function QuestionScreen({ id, selfCheck, onAttempt, onPaywall }: {
  id: number; selfCheck: boolean; onAttempt: (a: Attempt) => void; onPaywall: () => void;
}) {
  const t = useT();
  const [q, setQ] = useState<QuestionFull | null>(null);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState(EMPTY);
  const [sending, setSending] = useState(false);
  const [fav, setFav] = useState(false);

  const load = () => {
    setError("");
    api<QuestionFull>(`/questions/${id}`).then(setQ).catch((e) => setError(e.message));
  };
  useEffect(load, [id]);
  useEffect(() => setAnswer(EMPTY), [id]);
  useEffect(() => { if (q) setFav(q.favourite); }, [q?.id]); // eslint-disable-line

  const toggleFav = () => {
    if (!q) return;
    const on = !fav;
    haptic("light");
    setFav(on);
    api(`/questions/${q.id}/favourite`, { method: "POST", body: JSON.stringify({ on }) }).catch(() => setFav(!on));
  };

  const reveal = selfCheck && q?.answer_type === "paragraph";

  const submit = async () => {
    if (!q || !(reveal || filled(q.answer_type, answer))) return;
    setSending(true);
    setError("");
    try {
      const a = await sendAnswer(q.id, answer);
      haptic("success");
      onAttempt(a);
    } catch (e) {
      haptic("error");
      if (e instanceof ApiError && e.status === 402) return onPaywall();
      if (e instanceof ApiError && e.status === 429) setError(t("daily_limit"));
      else setError(`${t("error")}: ${(e as Error).message}`);
    } finally {
      setSending(false);
    }
  };

  if (!q && error) return <ErrorBox error={error} onRetry={load} />;
  if (!q) return <Spinner />;
  if (q.locked) {
    return (
      <div className="card promo">
        <p>{t("locked")}</p>
        <button className="btn" onClick={onPaywall}>{t("subscribe")}</button>
      </div>
    );
  }
  return (
    <div>
      <div className="card question-card">
        <div className="row-between">
          <span className="muted small">{t("question")} {q.number}{q.topic ? ` · ${q.topic}` : ""}</span>
          <button className={`star ${fav ? "on" : ""}`} aria-label={t("favourite")} onClick={toggleFav}><Icon name="star" size={22} fill={fav} /></button>
        </div>
        <p className="question-text">{q.text}</p>
        {q.question_audio && <AuthAudio id={q.question_audio} label={t("listen_question")} />}
      </div>
      {reveal ? <Reveal />
        : <AnswerForm kind={q.answer_type} options={q.options} value={answer} onChange={setAnswer} disabled={sending} />}
      {error && <p className="error-text center-text">{error}</p>}
      <div className="sticky-bottom">
        <button className="btn block" disabled={!(reveal || filled(q.answer_type, answer)) || sending} onClick={submit}>
          {sending ? t("sending") : reveal ? t("show_answer") : t("submit_answer")}
        </button>
      </div>
    </div>
  );
}

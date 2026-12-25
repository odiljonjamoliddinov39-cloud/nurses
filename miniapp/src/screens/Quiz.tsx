import { useEffect, useState } from "react";
import { api, type QuizResult, type TestQuestion } from "../api";
import { useT } from "../i18n";
import AnswerForm, { type Answer, EMPTY, filled } from "../AnswerForm";
import { ErrorBox, haptic, PageHead, Spinner } from "../ui";

const COUNTS = [5, 10, 20, 0]; // 0 = all

/** A quiz like a form: answer every question, hand in, then see what was right and wrong. */
export default function Quiz({ courseId, startId, onExit }: {
  courseId: number;
  /** Opened from a question: take every question, beginning with this one. */
  startId?: number; onExit: () => void;
}) {
  const t = useT();
  const [count, setCount] = useState(0);
  const [qs, setQs] = useState<TestQuestion[] | null>(null);
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const [result, setResult] = useState<QuizResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const start = async (n: number) => {
    setError(""); setBusy(true);
    try {
      const r = await api<{ questions: TestQuestion[] }>(`/courses/${courseId}/test?count=${n}`);
      const at = Math.max(0, r.questions.findIndex((q) => q.id === startId));
      setQs([...r.questions.slice(at), ...r.questions.slice(0, at)]);
      setI(0); setAnswers({}); setResult(null);
      window.scrollTo(0, 0);
    } catch (e) {
      setError(`${t("error")}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { if (startId != null) void start(0); }, []); // eslint-disable-line

  const done = (q: TestQuestion) => answers[q.id] != null && filled(q.answer_type, answers[q.id]);

  const submit = async () => {
    if (!qs) return;
    const given = qs.filter(done);
    if (given.length < qs.length && !window.confirm(t("quiz_early", { n: given.length, total: qs.length }))) return;
    setBusy(true); setError("");
    try {
      const body = { answers: given.map((q) => ({ question_id: q.id, option_ids: answers[q.id].ids, text: answers[q.id].text })) };
      const r = await api<QuizResult>(`/courses/${courseId}/quiz`, { method: "POST", body: JSON.stringify(body) });
      haptic(r.correct === r.total ? "success" : "light");
      setResult(r);
      window.scrollTo(0, 0);
    } catch (e) {
      setError(`${t("error")}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const go = (n: number) => { setI(n); window.scrollTo(0, 0); };

  if (result) {
    return (
      <div>
        <div className="result-block">
          <i /><i />
          <h2>{t("test_result")}</h2>
          <div className="big-score">{result.correct}<span>/{result.total}</span></div>
          <p>{t("test_score", { c: result.correct, n: result.total })}</p>
        </div>
        <ul className="review">
          {result.items.map((it) => (
            <li key={it.question_id} className={`card ${it.correct ? "ok" : "miss"}`}>
              <span className="mark" role="img" aria-label={t(it.correct ? "test_correct" : "test_wrong")} />
              <div>
                <div className="muted small">{t("question")} {it.number}</div>
                <b>{it.text}</b>
                <p>{t("your_answer")}: {it.your_answer}</p>
                {!it.correct && <p className="ok-text">{t("correct_answer")}: {it.correct_answer}</p>}
                {it.explanation && <p className="muted small pre">{it.explanation}</p>}
              </div>
            </li>
          ))}
        </ul>
        <div className="actions">
          <button className="btn secondary" onClick={onExit}>{t("to_list")}</button>
          <button className="btn" onClick={() => start(count)}>{t("test_retry")}</button>
        </div>
      </div>
    );
  }

  if (!qs) {
    if (startId != null) return error ? <ErrorBox error={error} onRetry={() => start(0)} /> : <Spinner />;
    return (
      <div>
        <PageHead icon="check" title={t("test_mode")} hint={t("test_intro")} />
        <div className="card">
          <div className="section-title"><span>{t("mock_count")}</span></div>
          <div className="segmented">
            {COUNTS.map((n) => (
              <button key={n} className={count === n ? "active" : ""} onClick={() => setCount(n)}>{n || t("quiz_all")}</button>
            ))}
          </div>
        </div>
        {error && <p className="error-text center-text">{error}</p>}
        <div className="sticky-bottom">
          <button className="btn block" disabled={busy} onClick={() => start(count)}>{t("mock_start")}</button>
        </div>
      </div>
    );
  }

  const q = qs[i];
  if (!q) return <div className="card">{t("test_none")}</div>;
  const answered = qs.filter(done).length;
  const last = i + 1 >= qs.length;
  return (
    <div>
      <div className="card mock-bar">
        <span>{t("question")} {i + 1} / {qs.length}</span>
        <button className="btn link" disabled={!answered || busy} onClick={submit}>{t("test_finish")}</button>
      </div>
      <div className="progress"><div style={{ width: `${(answered / qs.length) * 100}%` }} /></div>
      <div className="card question-card"><p className="question-text">{q.text}</p></div>
      <AnswerForm key={q.id} kind={q.answer_type} options={q.options} value={answers[q.id] ?? EMPTY} disabled={busy}
        onChange={(a) => setAnswers((all) => ({ ...all, [q.id]: a }))} />
      {error && <p className="error-text center-text">{error}</p>}
      <div className="sticky-bottom">
        <div className="actions">
          {i > 0 && <button className="btn secondary" disabled={busy} onClick={() => go(i - 1)}>{t("quiz_prev")}</button>}
          <button className="btn" disabled={busy || !done(q)} onClick={() => (last ? submit() : go(i + 1))}>
            {busy ? t("sending") : last ? t("test_finish") : t("mock_next")}
          </button>
        </div>
      </div>
    </div>
  );
}

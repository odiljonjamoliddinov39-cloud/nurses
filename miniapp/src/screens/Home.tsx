import { useEffect, useState, type CSSProperties } from "react";
import { api, type Course, type CourseQuestions, type Me } from "../api";
import { fmtDate, pick, useLang, useT } from "../i18n";
import { ErrorBox, haptic, Icon, ScoreChip, scoreClass, Spinner } from "../ui";

export default function Home({ me, onOpen, onQuiz, onPaywall, onCourse, onMock, onLearn, onTest }: {
  me: Me; onOpen: (questionId: number) => void; onQuiz: (courseId: number, startId: number) => void; onPaywall: () => void; onCourse: (id: number) => void;
  onMock: (courseId: number) => void; onLearn: (courseId: number) => void; onTest: (courseId: number) => void;
}) {
  const t = useT();
  const lang = useLang();
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [data, setData] = useState<CourseQuestions | null>(null);
  const [error, setError] = useState("");
  const [allDone, setAllDone] = useState(false);

  const courseId = courses?.find((c) => c.id === me.course_id)?.id ?? courses?.[0]?.id;

  const load = () => {
    setError("");
    api<Course[]>("/courses").then(setCourses).catch((e) => setError(e.message));
  };
  useEffect(load, []);
  useEffect(() => {
    if (!courseId) return;
    setData(null);
    api<CourseQuestions>(`/courses/${courseId}/questions`).then(setData).catch((e) => setError(e.message));
  }, [courseId]);

  const toggleFav = (id: number, on: boolean) => {
    const set = (v: boolean) => setData((d) => d && { ...d, questions: d.questions.map((x) => (x.id === id ? { ...x, favourite: v } : x)) });
    haptic("light");
    set(on);
    api(`/questions/${id}/favourite`, { method: "POST", body: JSON.stringify({ on }) }).catch(() => set(!on));
  };

  if (error) return <ErrorBox error={error} onRetry={load} />;
  if (!courses) return <Spinner />;

  const statusLine = me.status === "subscriber" && me.subscription
    ? `${t("status_subscriber")} · ${t("until", { d: fmtDate(me.subscription.ends_at) })}`
    : t(`status_${me.status}` as const);

  return (
    <div>
      <header className="hero">
        <i className="s1" /><i className="s2" /><i className="s3" />
        <div>
          <div className="muted small">{t("hello")},</div>
          <h1>{me.full_name ?? ""}</h1>
          <span className={`badge st-${me.status}`}>{statusLine}</span>
          {courses.length > 1 && (
            <div className="chips-row" aria-label={t("choose_course")}>
              {courses.map((c) => (
                <button key={c.id} className={`chip-btn ${c.id === courseId ? "active" : ""}`} onClick={() => onCourse(c.id)}>
                  {pick(c.name, lang)}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {courses.length === 0 && <div className="card muted">{t("no_courses")}</div>}

      {courseId && !data && <Spinner />}
      {data && (() => {
        const answered = data.questions.filter((q) => q.best_score != null);
        const avg = answered.length ? answered.reduce((s, q) => s + (q.best_score ?? 0), 0) / answered.length : null;
        const open = (q: (typeof data.questions)[number]) =>
          q.locked ? onPaywall() : q.quiz ? onQuiz(data.course.id, q.id) : onOpen(q.id);
        const hasOpen = data.questions.some((q) => !q.locked);
        const resume = data.questions.find((q) => !q.locked && q.best_score == null);
        return (
          <>
            <div className="card course-card">
              <h2>{pick(data.course.name, lang)}</h2>
              <div className="stats">
                <div><b>{answered.length}<small>/{data.questions.length}</small></b><span>{t("answered")}</span></div>
                <div><b>{avg == null ? "—" : avg.toFixed(1)}</b><span>{t("average")}</span></div>
              </div>
              {/* One shape per question. Cells are small, so the list below stays the accessible route. */}
              <div className="mosaic" aria-hidden="true">
                {data.questions.map((q) => (
                  <button key={q.id} tabIndex={-1} title={`${q.number}`}
                    className={`cell c-${q.locked ? "locked" : scoreClass(q.best_score)}`}
                    style={{ "--turn": `${(q.number % 4) * 90}deg` } as CSSProperties}
                    onClick={() => open(q)} />
                ))}
              </div>
              <div className="legend">
                <span><i className="cell c-good" />4–5</span><span><i className="cell c-mid" />2.5–3.5</span>
                <span><i className="cell c-low" />0–2</span><span><i className="cell c-none" />{t("filter_new")}</span>
              </div>
              {hasOpen && (
                <button className="continue" onClick={() => (resume ? open(resume) : setAllDone(true))}>
                  <span><b>{t("continue_btn")}</b>{resume && <small>{t("question")} {resume.number}</small>}</span>
                  <span className="go"><Icon name="play" size={18} fill /></span>
                </button>
              )}
            </div>

            {!data.full_access && data.questions.some((q) => q.locked) && (
              <div className="card promo">
                <p>{t("free_hint", { n: me.free_questions })}</p>
                {me.status !== "pending" && (
                  <button className="btn" onClick={onPaywall}>{me.status === "expired" ? t("renew") : t("subscribe")}</button>
                )}
                {me.status === "pending" && <p className="muted small">{t("pending_exists")}</p>}
              </div>
            )}

            {hasOpen && (
              <div className="modes">
                <button className="mode exam" onClick={() => onMock(data.course.id)}><i /><span>{t("mock_exam")}</span></button>
                <button className="mode listen" onClick={() => onLearn(data.course.id)}><i /><span>{t("learn_mode")}</span></button>
                <button className="mode test" onClick={() => onTest(data.course.id)}><i /><span>{t("test_mode")}</span></button>
              </div>
            )}
            {allDone && <p className="muted small center-text">{t("all_done")}</p>}

            {data.questions.length === 0 && <div className="card muted">{t("no_questions")}</div>}
            <ul className="qlist">
              {data.questions.map((q) => (
                <li key={q.id} className="qrow">
                  <button className={`qitem ${q.locked ? "locked" : ""}`} onClick={() => open(q)}>
                    <span className="qnum">{q.number}</span>
                    <span className="qtext">{q.text}</span>
                    {q.locked ? <span className="lock"><Icon name="lock" size={18} /></span> : <ScoreChip score={q.best_score} />}
                  </button>
                  {!q.locked && (
                    <button className={`star ${q.favourite ? "on" : ""}`} aria-label={t("favourite")}
                      onClick={() => toggleFav(q.id, !q.favourite)}><Icon name="star" size={22} fill={q.favourite} /></button>
                  )}
                </li>
              ))}
            </ul>
          </>
        );
      })()}
    </div>
  );
}

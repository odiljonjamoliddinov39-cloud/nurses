import { t, tx } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { api, del, download, nameOf, post, put, type I18n } from "../api";
import { AuthAudio, Err, Icon, Loading, Modal, Page, useLoad } from "../ui";

interface Topic { id: number; name: string; order: number }
interface Course { id: number; name: I18n; description: I18n | null; is_published: boolean; questions: number; topics: Topic[] }
interface KP { id?: number; text: string; weight: number }
interface Opt { id?: number; text: string; is_correct: boolean }
type Kind = "choice" | "checkbox" | "short" | "paragraph";
const KINDS: [Kind, string][] = [["choice", "Multiple choice"], ["checkbox", "Checkboxes"], ["short", "Short answer"], ["paragraph", "Paragraph"]];
const kindLabel = (k: Kind) => KINDS.find(([v]) => v === k)![1];
interface Q {
  answer_type: Kind;
  id: number; course_id: number; topic_id: number | null; number: number; text: string; model_answer: string;
  explanation: string | null; is_active: boolean; question_audio: number | null; answer_audio: number | null; key_points: KP[]; mcq_options: Opt[];
}

export default function Content() {
  const courses = useLoad(() => api<Course[]>("/admin/courses"));
  const [cid, setCid] = useState<number | null>(null);
  const [editCourse, setEditCourse] = useState<Partial<Course> | null>(null);
  const course = courses.data?.find((c) => c.id === cid) ?? courses.data?.[0] ?? null;

  useEffect(() => { if (course && cid !== course.id) setCid(course.id); }, [course?.id]); // eslint-disable-line

  return (
    <Page title={t("Courses and questions")} actions={
      <>
        {courses.data && courses.data.length > 0 && (
          <select value={course?.id ?? ""} onChange={(e) => setCid(+e.target.value)}>
            {courses.data.map((c) => <option key={c.id} value={c.id}>{nameOf(c.name)}{c.is_published ? "" : " " + t("(hidden)")}</option>)}
          </select>
        )}
        {course && <button className="btn secondary" onClick={() => setEditCourse(course)}>{t("Edit course")}</button>}
        <button className="btn" onClick={() => setEditCourse({ name: {}, description: {}, is_published: false })}>{t("+ New course")}</button>
      </>}>
      <Err msg={courses.error} />
      {!courses.data ? <Loading /> : !course ? (
        <div className="empty">{t("No courses yet. Create the first course, e.g. \"Hamshiralar og'zaki imtihoni\".")}</div>
      ) : (
        <>
          {!course.is_published && <div className="alert warn">{t("This course is hidden from users. Open \"Edit course\" and tick \"Published\" when it's ready.")}</div>}
          <Topics course={course} onChange={courses.reload} />
          <Questions key={course.id} course={course} onChange={courses.reload} />
        </>
      )}
      {editCourse && <CourseModal course={editCourse} onClose={() => setEditCourse(null)}
        onSaved={(id) => { setEditCourse(null); courses.reload(); if (id) setCid(id); }} />}
    </Page>
  );
}

function CourseModal({ course, onClose, onSaved }: { course: Partial<Course>; onClose: () => void; onSaved: (id?: number) => void }) {
  const [name, setName] = useState<I18n>(course.name ?? {});
  const [desc, setDesc] = useState<I18n>(course.description ?? {});
  const [pub, setPub] = useState(course.is_published ?? false);
  const [msg, setMsg] = useState("");
  const save = async () => {
    try {
      const body = { name, description: desc, is_published: pub };
      if (course.id) { await put(`/admin/courses/${course.id}`, body); onSaved(); }
      else onSaved((await post<{ id: number }>("/admin/courses", body)).id);
    } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <Modal title={course.id ? t("Edit course") : t("New course")} onClose={onClose}>
      <div className="form">
        {(["uz", "ru", "en"] as const).map((l) => (
          <label key={l}>{t("Name")} ({l}){l === "uz" ? " *" : ""}<input value={name[l] ?? ""} onChange={(e) => setName({ ...name, [l]: e.target.value })} /></label>
        ))}
        {(["uz", "ru", "en"] as const).map((l) => (
          <label key={l}>{t("Description")} ({l})<textarea rows={2} value={desc[l] ?? ""} onChange={(e) => setDesc({ ...desc, [l]: e.target.value })} /></label>
        ))}
        <label className="check"><input type="checkbox" checked={pub} onChange={(e) => setPub(e.target.checked)} /> {t("Published (visible to users)")}</label>
        <Err msg={msg} />
        <button className="btn" onClick={save} disabled={!name.uz && !name.ru && !name.en}>{t("Save")}</button>
      </div>
    </Modal>
  );
}

function Topics({ course, onChange }: { course: Course; onChange: () => void }) {
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const add = async () => {
    try { await post(`/admin/courses/${course.id}/topics`, { name, order: course.topics.length }); setName(""); onChange(); }
    catch (e) { setMsg((e as Error).message); }
  };
  const rename = async (tp: Topic) => {
    const n = prompt(t("Topic name"), tp.name);
    if (n && n.trim()) { await put(`/admin/topics/${tp.id}`, { name: n, order: tp.order }); onChange(); }
  };
  const remove = async (tp: Topic) => {
    if (confirm(t("Delete topic \"{name}\"? Its questions stay, without a topic.", { name: tp.name }))) { await del(`/admin/topics/${tp.id}`); onChange(); }
  };
  return (
    <div className="panel">
      <h3>{t("Topics")}</h3>
      <div className="row gap wrap">
        {course.topics.map((tp) => (
          <span key={tp.id} className="tag">{tp.name}
            <button className="icon" title={t("Rename")} onClick={() => rename(tp)}><Icon name="pencil" size={14} /></button>
            <button className="icon" title={t("Delete")} onClick={() => remove(tp)}><Icon name="x" size={14} /></button>
          </span>
        ))}
        <input placeholder={t("New topic")} value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && name.trim() && add()} />
        <button className="btn small" disabled={!name.trim()} onClick={add}>{t("Add")}</button>
      </div>
      <Err msg={msg} />
    </div>
  );
}

interface Job { job_id: number; total: number; done: number; failed: number; skipped: number; running: boolean; last_error: string | null }

/** One-click AI voice for every question that has no audio yet; shows progress while it runs. */
function VoicePanel({ course, missing, onDone }: { course: Course; missing: number; onDone: () => void }) {
  const status = useLoad(() => api<{ configured: boolean }>("/admin/tts/status"));
  const [lang, setLang] = useState<"uz" | "ru">("uz");
  const [job, setJob] = useState<Job | null>(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!job?.running) return;
    const h = window.setInterval(async () => {
      try {
        const j = await api<Job>(`/admin/tts/jobs/${job.job_id}`);
        setJob(j);
        if (!j.running) { window.clearInterval(h); onDone(); }
      } catch (e) { setMsg((e as Error).message); window.clearInterval(h); }
    }, 2000);
    return () => window.clearInterval(h);
  }, [job?.job_id, job?.running]); // eslint-disable-line

  const start = async () => {
    setMsg("");
    try {
      const j = await post<Job>(`/admin/courses/${course.id}/tts-missing`, { lang });
      setJob(j);
      if (!j.running) onDone();
    } catch (e) { setMsg((e as Error).message); }
  };

  if (!status.data?.configured) return null;
  const pct = job && job.total ? Math.round(((job.done + job.failed) / job.total) * 100) : 0;
  return (
    <div className="alert">
      <div className="row gap wrap">
        <b className="row gap"><Icon name="volume" /> {t("AI voice")}</b>
        <span>{t(missing === 1 ? "{n} clip without audio" : "{n} clips without audio", { n: missing })}</span>
        <select value={lang} onChange={(e) => setLang(e.target.value as "uz" | "ru")} disabled={job?.running}>
          <option value="uz">{t("Uzbek")}</option><option value="ru">{t("Russian")}</option>
        </select>
        <button className="btn small" disabled={job?.running || missing === 0} onClick={start}>{t("Generate missing audio")}</button>
        <span className="muted small">{t("Fills only what is missing; recordings you uploaded are never replaced.")}</span>
      </div>
      {job && (
        <div style={{ marginTop: 8 }}>
          <div className="progress-bar"><div style={{ width: `${pct}%` }} /></div>
          <div className="small">
            {job.running ? t("Generating…") + " " : job.total === 0 ? t("Nothing to generate.") : t("Finished.") + " "}
            {job.total > 0 && t(job.failed ? "{done} done, {failed} failed of {total}" : "{done} done of {total}", { done: job.done, failed: job.failed, total: job.total })}
            {job.skipped ? t(" ({n} skipped: no text)", { n: job.skipped }) : ""}
          </div>
          {job.last_error && <div className="error-text small">{t("Last error:")} {job.last_error}</div>}
        </div>
      )}
      <Err msg={msg} />
    </div>
  );
}

function Questions({ course, onChange }: { course: Course; onChange: () => void }) {
  const { data, error, reload } = useLoad(() => api<Q[]>(`/admin/courses/${course.id}/questions`), [course.id]);
  const [edit, setEdit] = useState<Partial<Q> | null>(null);
  const [filter, setFilter] = useState("");
  const [importMsg, setImportMsg] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const refresh = () => { reload(); onChange(); };

  const doImport = async (f: File) => {
    setImportMsg(t("Importing…"));
    const fd = new FormData();
    fd.append("file", f);
    try {
      const r = await post<{ created: number; updated: number }>(`/admin/courses/${course.id}/import`, fd);
      setImportMsg(t("Imported: {created} new, {updated} updated.", r));
      refresh();
    } catch (e) { setImportMsg(`${t("Import failed:")} ${(e as Error).message}`); }
    if (file.current) file.current.value = "";
  };

  const topicName = (id: number | null) => course.topics.find((tp) => tp.id === id)?.name ?? "";
  const nextNumber = Math.max(0, ...(data ?? []).map((q) => q.number)) + 1;
  const shown = (data ?? []).filter((q) => !filter || q.text.toLowerCase().includes(filter.toLowerCase()) || String(q.number) === filter);

  return (
    <div className="panel">
      <div className="page-head small-head">
        <h3>{t("Questions")} ({data?.length ?? 0})</h3>
        <div className="row gap wrap">
          <input placeholder={t("Search")} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button className="btn secondary small" onClick={() => download("/admin/import-template", "questions-template.xlsx")}>{t("Excel template")}</button>
          <button className="btn secondary small" onClick={() => file.current?.click()}>{t("Import Excel")}</button>
          <button className="btn secondary small" onClick={() => download(`/admin/courses/${course.id}/export`, `questions-${course.id}.xlsx`)}>{t("Export Excel")}</button>
          <button className="btn small" onClick={() => setEdit({ course_id: course.id, number: nextNumber, text: "", model_answer: "", key_points: [], is_active: true, topic_id: null, answer_type: "choice", mcq_options: [{ text: "", is_correct: true }, { text: "", is_correct: false }] })}>{t("+ Question")}</button>
          <input ref={file} type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])} />
        </div>
      </div>
      {importMsg && <div className="alert">{importMsg}</div>}
      {data && data.length > 0 && (
        <VoicePanel course={course} onDone={reload}
          missing={data.filter((q) => q.is_active).reduce((n, q) => n + (q.question_audio ? 0 : q.text.trim() ? 1 : 0) + (q.answer_audio ? 0 : q.model_answer.trim() ? 1 : 0), 0)} />
      )}
      <p className="muted small">{tx("Excel columns: {cols}. Key points go one per line; add {two} after a point to give it weight 2. Rows with an existing number are updated.", { cols: <code>number, topic, question, model_answer, key_points, explanation</code>, two: <code>| 2</code> })}</p>
      <Err msg={error} />
      {!data ? <Loading /> : data.length === 0 ? <div className="empty">{t("No questions yet. Add one or import an Excel file.")}</div> : (
        <table>
          <thead><tr><th>#</th><th>{t("Question")}</th><th>{t("Topic")}</th><th>{t("Type")}</th><th>{t("Audio")}</th><th /></tr></thead>
          <tbody>
            {shown.map((q) => (
              <tr key={q.id} className={`clickable ${q.is_active ? "" : "dim"}`} onClick={() => setEdit(q)}>
                <td>{q.number}</td>
                <td className="clip">{q.text}{!q.is_active && <span className="muted small"> {t("(hidden)")}</span>}</td>
                <td>{topicName(q.topic_id)}</td>
                <td>{t(kindLabel(q.answer_type))}
                  {q.answer_type === "paragraph" && !q.key_points.length && <div className="warn-text small">{t("no key points")}</div>}</td>
                <td>{q.question_audio ? <Icon name="volume" size={16} /> : null} {q.answer_audio ? <Icon name="headphones" size={16} /> : null}</td>
                <td><button className="btn small">{t("Edit")}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {edit && <QuestionModal key={edit.id ?? `new-${edit.number}`} q={edit} course={course} onClose={() => setEdit(null)}
        onDuplicate={(copy) => setEdit({ ...copy, number: Math.max(nextNumber, (copy.number ?? 0) + 1) })}
        onSaved={(another) => {
          // "Save and add another" keeps the type and topic and opens an empty question.
          setEdit(another ? { course_id: course.id, number: Math.max(nextNumber, (another.number ?? 0) + 1), text: "", model_answer: "", key_points: [], is_active: true,
            topic_id: another.topic_id, answer_type: another.answer_type,
            mcq_options: another.answer_type === "short" ? [{ text: "", is_correct: true }] : [{ text: "", is_correct: true }, { text: "", is_correct: false }] } : null);
          refresh();
        }} />}
    </div>
  );
}

function QuestionModal({ q, course, onClose, onSaved, onDuplicate }: {
  q: Partial<Q>; course: Course; onClose: () => void; onSaved: (another?: Partial<Q>) => void; onDuplicate: (copy: Partial<Q>) => void;
}) {
  const [f, setF] = useState<Partial<Q>>({ ...q, key_points: (q.key_points ?? []).map((k) => ({ ...k })), mcq_options: (q.mcq_options ?? []).map((o) => ({ ...o })) });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [audio, setAudio] = useState({ question: q.question_audio ?? null, answer: q.answer_audio ?? null });
  const [voiceLang, setVoiceLang] = useState<"uz" | "ru">("uz");
  const [generating, setGenerating] = useState<"question" | "answer" | null>(null);
  const voice = useLoad(() => api<{ configured: boolean }>("/admin/tts/status"));
  const kps = f.key_points ?? [];
  const kind: Kind = f.answer_type ?? "paragraph";
  const opts = f.mcq_options ?? [];
  const setOpt = (i: number, patch: Partial<Opt>) => setF({ ...f, mcq_options: opts.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  const markCorrect = (i: number) => setF({ ...f, mcq_options: opts.map((o, j) =>
    kind === "checkbox" ? (j === i ? { ...o, is_correct: !o.is_correct } : o) : { ...o, is_correct: j === i }) });
  const addOption = () => { if (opts.length < 10) setF({ ...f, mcq_options: [...opts, { text: "", is_correct: kind === "short" }] }); };
  const changeKind = (next: Kind) => {
    let list = opts;
    if (next === "choice") { const first = Math.max(0, list.findIndex((o) => o.is_correct)); list = list.map((o, j) => ({ ...o, is_correct: j === first })); }
    if (next === "short") list = list.filter((o) => o.is_correct).map((o) => ({ ...o, is_correct: true }));
    const min = next === "paragraph" ? 0 : next === "short" ? 1 : 2;
    while (list.length < min) list = [...list, { text: "", is_correct: next === "short" || (next === "choice" && !list.length) }];
    setF({ ...f, answer_type: next, mcq_options: list });
  };
  const setKp = (i: number, patch: Partial<KP>) => setF({ ...f, key_points: kps.map((k, j) => (j === i ? { ...k, ...patch } : k)) });

  const save = async (another = false) => {
    setBusy(true); setMsg("");
    const body = {
      answer_type: kind,
      course_id: course.id, topic_id: f.topic_id ?? null, number: f.number, text: f.text ?? "",
      model_answer: f.model_answer ?? "", explanation: f.explanation ?? "", is_active: f.is_active ?? true,
      key_points: kps.filter((k) => k.text.trim()).map((k) => ({ text: k.text, weight: k.weight || 1 })),
      mcq_options: kind === "paragraph" ? [] : opts.filter((o) => o.text.trim()).map((o) => ({ text: o.text, is_correct: o.is_correct })),
    };
    try {
      if (q.id) await put(`/admin/questions/${q.id}`, body); else await post("/admin/questions", body);
      onSaved(another ? f : undefined);
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!q.id || !confirm(t("Delete this question? If users already answered it, it is hidden instead."))) return;
    await del(`/admin/questions/${q.id}`);
    onSaved();
  };
  const upload = async (kind: "question" | "answer", file: File) => {
    const fd = new FormData();
    fd.append("kind", kind);
    fd.append("audio", file);
    try {
      const r = await post<{ file: number }>(`/admin/questions/${q.id}/audio`, fd);
      setAudio({ ...audio, [kind]: r.file });
    } catch (e) { setMsg((e as Error).message); }
  };
  const generate = async (kind: "question" | "answer") => {
    const has = audio[kind] != null;
    if (has && !confirm(t("This will replace the existing audio, including a teacher's recording. Continue?"))) return;
    setGenerating(kind); setMsg("");
    try {
      const r = await post<{ file: number }>(`/admin/questions/${q.id}/tts`, { kind, lang: voiceLang, overwrite: has });
      setAudio({ ...audio, [kind]: r.file });
    } catch (e) { setMsg((e as Error).message); } finally { setGenerating(null); }
  };
  const removeAudio = async (kind: "question" | "answer") => {
    await del(`/admin/questions/${q.id}/audio/${kind}`);
    setAudio({ ...audio, [kind]: null });
  };

  return (
    <Modal title={q.id ? t("Question {n}", { n: q.number ?? 0 }) : t("New question")} onClose={onClose} wide>
      <div className="form">
        <div className="row gap">
          <label style={{ width: 100 }}>{t("Number")}<input type="number" value={f.number ?? ""} onChange={(e) => setF({ ...f, number: +e.target.value })} /></label>
          <label style={{ flex: 1 }}>{t("Topic")}
            <select value={f.topic_id ?? ""} onChange={(e) => setF({ ...f, topic_id: e.target.value ? +e.target.value : null })}>
              <option value="">{t("— none —")}</option>
              {course.topics.map((tp) => <option key={tp.id} value={tp.id}>{tp.name}</option>)}
            </select>
          </label>
          <label className="check" style={{ alignSelf: "flex-end" }}><input type="checkbox" checked={f.is_active ?? true}
            onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> {t("Active")}</label>
        </div>
        <div className="row gap wrap q-head">
          <label style={{ flex: "1 1 320px" }}>{t("Question *")}<textarea rows={2} value={f.text ?? ""} onChange={(e) => setF({ ...f, text: e.target.value })} /></label>
          <label style={{ flex: "0 1 200px" }}>{t("Answer type")}
            <select value={kind} onChange={(e) => changeKind(e.target.value as Kind)}>
              {KINDS.map(([v, label]) => <option key={v} value={v}>{t(label)}</option>)}
            </select>
          </label>
        </div>
        {kind !== "paragraph" ? (
          <fieldset>
            <legend>{t(kind === "short" ? "Accepted answers" : "Options")}</legend>
            {opts.map((o, i) => (
              <div key={i} className="row gap kp-row">
                {kind !== "short" && <input type={kind === "choice" ? "radio" : "checkbox"} name="correct" checked={o.is_correct}
                  onChange={() => markCorrect(i)} title={t("correct answer")} />}
                <input style={{ flex: 1 }} value={o.text} autoFocus={i > 0 && !o.text && i === opts.length - 1}
                  onChange={(e) => setOpt(i, { text: e.target.value })} placeholder={t("Option {n}", { n: i + 1 })}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addOption(); } }} />
                <button className="icon" aria-label={t("Delete")} onClick={() => setF({ ...f, mcq_options: opts.filter((_, j) => j !== i) })}><Icon name="x" size={14} /></button>
              </div>
            ))}
            {opts.length < 10 && <button className="btn small secondary" onClick={addOption}>{t(kind === "short" ? "+ Accepted answer" : "+ Option")}</button>}
            <p className="muted small">{t(kind === "choice" ? "Mark the one correct option. Press Enter to add the next option."
              : kind === "checkbox" ? "Tick every correct option; the user must pick exactly those. Press Enter to add the next option."
              : "The typed answer must match one of these. Capital letters and punctuation at the end are ignored.")}</p>
          </fieldset>
        ) : (
          <>
            <label>{t("Model answer")}<textarea rows={6} value={f.model_answer ?? ""} onChange={(e) => setF({ ...f, model_answer: e.target.value })} /></label>
            <fieldset>
              <legend>{t("Key points (what a good answer must mention; weight = importance)")}</legend>
              {kps.map((k, i) => (
                <div key={i} className="row gap kp-row">
                  <input style={{ flex: 1 }} value={k.text} onChange={(e) => setKp(i, { text: e.target.value })} placeholder={t("Point {n}", { n: i + 1 })} />
                  <input type="number" min={0.5} step={0.5} value={k.weight} onChange={(e) => setKp(i, { weight: +e.target.value })} style={{ width: 70 }} title={t("weight")} />
                  <button className="icon" aria-label={t("Delete")} onClick={() => setF({ ...f, key_points: kps.filter((_, j) => j !== i) })}><Icon name="x" size={14} /></button>
                </div>
              ))}
              <button className="btn small secondary" onClick={() => setF({ ...f, key_points: [...kps, { text: "", weight: 1 }] })}>{t("+ Key point")}</button>
            </fieldset>
          </>
        )}
        <label>{t("Explanation (optional)")}<textarea rows={2} value={f.explanation ?? ""} onChange={(e) => setF({ ...f, explanation: e.target.value })} /></label>
        {q.id ? (
          <fieldset>
            <legend>{t("Audio (teacher's recording or AI voice)")}</legend>
            {(["question", "answer"] as const).map((kind) => (
              <div key={kind} className="row gap wrap audio-row">
                <b style={{ width: 130 }}>{kind === "question" ? t("Question audio") : t("Model answer audio")}</b>
                {audio[kind] ? <><AuthAudio id={audio[kind]!} /><button className="btn small danger" onClick={() => removeAudio(kind)}>{t("Remove")}</button></>
                  : <span className="muted small">{t("none")}</span>}
                <label className="btn small secondary">{t("Upload")}<input type="file" accept="audio/*" hidden
                  onChange={(e) => e.target.files?.[0] && upload(kind, e.target.files[0])} /></label>
                {voice.data?.configured && (
                  <button className="btn small secondary" disabled={generating !== null} onClick={() => generate(kind)}>
                    {generating === kind ? t("Generating…") : t("AI voice")}
                  </button>
                )}
              </div>
            ))}
            {voice.data?.configured ? (
              <div className="row gap small-gap"><span className="muted small">{t("AI voice language:")}</span>
                <select value={voiceLang} onChange={(e) => setVoiceLang(e.target.value as "uz" | "ru")}>
                  <option value="uz">{t("Uzbek")}</option><option value="ru">{t("Russian")}</option>
                </select></div>
            ) : voice.data && <p className="muted small">{t("To generate audio with AI voice, add the Azure Speech key in Settings.")}</p>}
          </fieldset>
        ) : <p className="muted small">{t("Save the question first to add audio.")}</p>}
        <Err msg={msg} />
        <div className="row gap">
          <button className="btn" onClick={() => save()} disabled={busy || !f.text?.trim() || !f.number}>{t("Save")}</button>
          <button className="btn secondary" onClick={() => save(true)} disabled={busy || !f.text?.trim() || !f.number}>{t("Save and add another")}</button>
          {q.id && <button className="btn secondary" onClick={() => onDuplicate({ ...f, id: undefined, question_audio: null, answer_audio: null,
            mcq_options: opts.map((o) => ({ text: o.text, is_correct: o.is_correct })), key_points: kps.map((k) => ({ text: k.text, weight: k.weight })) })}>{t("Duplicate")}</button>}
          {q.id && <button className="btn danger" onClick={remove}>{t("Delete")}</button>}
        </div>
      </div>
    </Modal>
  );
}

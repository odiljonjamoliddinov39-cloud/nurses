import { api, type Attempt } from "./api";
import type { Answer } from "./AnswerForm";

/** Send one typed or picked answer; returns the new attempt. */
export function sendAnswer(questionId: number, a: Answer): Promise<Attempt> {
  const fd = new FormData();
  fd.append("question_id", String(questionId));
  fd.append("text", a.text);
  a.ids.forEach((id) => fd.append("option_ids", String(id)));
  return api<Attempt>("/attempts", { method: "POST", body: fd });
}

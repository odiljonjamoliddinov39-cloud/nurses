"""Answer types, like a form builder: how a question is answered and checked.

choice    one correct option        checkbox  several correct options, all must be picked
short     typed, matched against the accepted answers (stored as options)
paragraph long typed answer, compared with the model answer (self-check or AI)
"""
import re

AUTO_TYPES = ("choice", "checkbox", "short")  # checked by the server
OPTION_TYPES = ("choice", "checkbox")
MAX_OPTIONS = 10
_APOSTROPHES = str.maketrans({c: "'" for c in "\u2018\u2019\u02bb\u02bc\u0060\u00b4"})


def answer_type(q, options) -> str:
    return q.answer_type or ("choice" if options else "paragraph")


def normalize(text: str) -> str:
    """Case, spacing, final punctuation and the many ways to type o' / g' don't matter."""
    text = re.sub(r"\s+", " ", text.translate(_APOSTROPHES)).strip().casefold()
    return text.rstrip(" .!?;,")


def usable(kind: str, options) -> bool:
    """Whether the server can check this question."""
    right = sum(o.is_correct for o in options)
    if kind == "choice":
        return len(options) >= 2 and right == 1
    if kind == "checkbox":
        return len(options) >= 2 and right >= 1
    return kind == "short" and right >= 1


def check(kind: str, options, option_ids: list[int], text: str) -> tuple[bool, str] | None:
    """(is correct, the answer as text), or None if the answer is missing or names unknown options."""
    if kind == "short":
        text = text.strip()
        if not normalize(text):
            return None
        return normalize(text) in {normalize(o.text) for o in options if o.is_correct}, text
    picked = set(option_ids)
    by_id = {o.id: o for o in options}
    if not picked or picked - by_id.keys() or (kind == "choice" and len(picked) != 1):
        return None
    right = {o.id for o in options if o.is_correct}
    return picked == right, "; ".join(by_id[i].text for i in sorted(picked))


def correct_answer(options) -> str:
    return "; ".join(o.text for o in sorted(options, key=lambda o: o.id) if o.is_correct)

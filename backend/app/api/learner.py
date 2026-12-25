"""Mini App API for learners. Every request is authenticated with Telegram initData."""
import logging
import random
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ..answers import AUTO_TYPES, OPTION_TYPES, answer_type, check, correct_answer, usable
from ..db import SessionLocal, get_session
from ..grading import AIError, gemini_grade, self_check_score
from ..models import (Attempt, AttemptState, Course, Favourite, KeyPoint, McqOption, PaymentRequest, PaymentStatus, Plan,
                      Question, StoredFile, Topic, User, UserStatus)
from ..config import get_settings
from ..security import current_user
from ..services import (AUDIO_TYPES, check_promo, reserve_promo, IMAGE_TYPES, MAX_AUDIO, MAX_IMAGE, active_subscription, can_answer,
                        effective_status, file_id, file_ref, free_question_ids, get_settings_map,
                        new_payment_code, now_utc, round_half, store_upload, subscription_covers,
                        sync_user_status)
from .. import telegram

log = logging.getLogger("uvicorn.error")
router = APIRouter(tags=["learner"])


def not_blocked(user: User) -> User:
    if user.status == UserStatus.blocked:
        raise HTTPException(403, "blocked")
    return user


# ---------------------------------------------------------------- profile

@router.get("/me")
async def me(user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    s = await get_settings_map(session)
    status = await effective_status(session, user)
    sub = await active_subscription(session, user.id)
    plan = await session.get(Plan, sub.plan_id) if sub and sub.plan_id else None
    pending = (await session.execute(select(PaymentRequest).where(
        PaymentRequest.user_id == user.id).order_by(PaymentRequest.id.desc()).limit(1))).scalar_one_or_none()
    return {
        "id": user.id,
        "telegram_id": user.telegram_id,
        "full_name": user.full_name,
        "phone": user.phone,
        "ui_language": user.ui_language,
        "course_id": user.course_id,
        "status": status.value,
        "subscription": {"ends_at": sub.ends_at, "plan": plan.name if plan else None} if sub else None,
        "last_payment": {"status": pending.status.value, "reject_reason": pending.reject_reason,
                         "code": pending.payment_code} if pending else None,
        "is_admin": user.telegram_id in get_settings().admin_ids,
        "support_contact": s["support_contact"],
        "grading_mode": s["grading_mode"] if (s["grading_mode"] != "ai" or s["gemini_api_key"]) else "self",
        "free_questions": s["free_questions"],
        "max_answer_seconds": s["max_answer_seconds"],
    }


class MePatch(BaseModel):
    ui_language: str | None = None
    course_id: int | None = None


@router.patch("/me")
async def update_me(body: MePatch, user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    if body.ui_language is not None:
        if body.ui_language not in ("uz", "ru", "en"):
            raise HTTPException(400, "language must be uz, ru or en")
        user.ui_language = body.ui_language
    if body.course_id is not None:
        course = await session.get(Course, body.course_id)
        if not course or not course.is_published:
            raise HTTPException(404, "course not found")
        user.course_id = course.id
    await session.commit()
    return {"ok": True}


# ---------------------------------------------------------------- content

@router.get("/courses")
async def list_courses(user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    counts = dict((await session.execute(
        select(Question.course_id, func.count()).where(Question.is_active.is_(True))
        .group_by(Question.course_id))).all())
    rows = (await session.execute(select(Course).where(Course.is_published.is_(True))
                                  .order_by(Course.id))).scalars()
    return [{"id": c.id, "name": c.name, "description": c.description, "cover": c.cover,
             "questions": counts.get(c.id, 0)} for c in rows]


@router.get("/courses/{course_id}/questions")
async def course_questions(course_id: int, user: User = Depends(current_user),
                           session: AsyncSession = Depends(get_session)):
    not_blocked(user)
    course = await session.get(Course, course_id)
    if not course or not course.is_published:
        raise HTTPException(404, "course not found")
    s = await get_settings_map(session)
    sub = await active_subscription(session, user.id)
    full = await subscription_covers(session, sub, course_id)
    free = await free_question_ids(session, course_id, int(s["free_questions"]))
    topics = (await session.execute(select(Topic).where(Topic.course_id == course_id)
                                    .order_by(Topic.order, Topic.id))).scalars().all()
    qs = (await session.execute(select(Question).where(
        Question.course_id == course_id, Question.is_active.is_(True))
        .order_by(Question.number, Question.id))).scalars().all()
    stats = {qid: (best, n) for qid, best, n in (await session.execute(
        select(Attempt.question_id, func.max(func.coalesce(Attempt.manual_score, Attempt.score)), func.count())
        .where(Attempt.user_id == user.id, Attempt.state == AttemptState.graded)
        .group_by(Attempt.question_id))).all()}
    favs = set((await session.execute(select(Favourite.question_id).join(
        Question, Question.id == Favourite.question_id).where(
        Favourite.user_id == user.id, Question.course_id == course_id))).scalars())
    opts: dict[int, list[McqOption]] = {}
    for o in (await session.execute(select(McqOption).where(McqOption.question_id.in_([q.id for q in qs])))).scalars():
        opts.setdefault(o.question_id, []).append(o)
    return {
        "course": {"id": course.id, "name": course.name},
        "full_access": full,
        "topics": [{"id": t.id, "name": t.name} for t in topics],
        "questions": [{
            "id": q.id, "number": q.number, "text": q.text, "topic_id": q.topic_id,
            "locked": not (full or q.id in free), "free": q.id in free,
            "best_score": stats.get(q.id, (None, 0))[0], "attempts": stats.get(q.id, (None, 0))[1],
            "favourite": q.id in favs,
            "quiz": usable(answer_type(q, opts.get(q.id, [])), opts.get(q.id, [])),
        } for q in qs],
    }


@router.get("/questions/{question_id}")
async def get_question(question_id: int, user: User = Depends(current_user),
                       session: AsyncSession = Depends(get_session)):
    not_blocked(user)
    q = await session.get(Question, question_id)
    course = await session.get(Course, q.course_id) if q else None
    if not q or not q.is_active or not course or not course.is_published:
        raise HTTPException(404, "question not found")
    allowed = await can_answer(session, user, q)
    topic = await session.get(Topic, q.topic_id) if q.topic_id else None
    fav = await session.get(Favourite, (user.id, q.id)) is not None
    opts = await options_of(session, q.id)
    kind = answer_type(q, opts)
    return {"id": q.id, "number": q.number, "course_id": q.course_id, "text": q.text,
            "answer_type": kind, "options": public_options(kind, opts) if allowed else [],
            "topic": topic.name if topic else None, "locked": not allowed, "favourite": fav,
            "question_audio": file_id(q.question_audio) if allowed else None}


async def options_of(session: AsyncSession, question_id: int) -> list[McqOption]:
    return list((await session.execute(select(McqOption).where(McqOption.question_id == question_id)
                                       .order_by(McqOption.id))).scalars())


def public_options(kind: str, options: list[McqOption]) -> list[dict]:
    """Choices without saying which are right; a short question's accepted answers are never sent."""
    return [{"id": o.id, "text": o.text} for o in options] if kind in OPTION_TYPES else []


# ---------------------------------------------------------------- favourites, stats, mock exam, learn mode

TASHKENT = timezone(timedelta(hours=5))  # Uzbekistan has no daylight saving


async def accessible_questions(session: AsyncSession, user: User, course_id: int) -> list[Question]:
    """Active questions of a published course the user may open (full plan, or the free ones)."""
    not_blocked(user)
    course = await session.get(Course, course_id)
    if not course or not course.is_published:
        raise HTTPException(404, "course not found")
    s = await get_settings_map(session)
    sub = await active_subscription(session, user.id)
    full = await subscription_covers(session, sub, course_id)
    free = await free_question_ids(session, course_id, int(s["free_questions"]))
    qs = (await session.execute(select(Question).where(
        Question.course_id == course_id, Question.is_active.is_(True))
        .order_by(Question.number, Question.id))).scalars().all()
    return [q for q in qs if full or q.id in free]


class FavouritePatch(BaseModel):
    on: bool = True


@router.post("/questions/{question_id}/favourite")
async def set_favourite(question_id: int, body: FavouritePatch, user: User = Depends(current_user),
                        session: AsyncSession = Depends(get_session)):
    not_blocked(user)
    q = await session.get(Question, question_id)
    if not q or not q.is_active:
        raise HTTPException(404, "question not found")
    existing = await session.get(Favourite, (user.id, question_id))
    if body.on and not existing:
        session.add(Favourite(user_id=user.id, question_id=question_id))
    elif not body.on and existing:
        await session.delete(existing)
    await session.commit()
    return {"favourite": body.on}


@router.get("/stats")
async def my_stats(course_id: int | None = None, user: User = Depends(current_user),
                   session: AsyncSession = Depends(get_session)):
    """Progress for the statistics screen: coverage, average, 14-day trend, weakest topics, streak.
    Without course_id: the user's chosen course, else the first published one."""
    not_blocked(user)
    explicit = course_id is not None
    if course_id is None:
        course_id = user.course_id
    course = await session.get(Course, course_id) if course_id else None
    if course is not None and not course.is_published:
        course = None
    if course is None and not explicit:  # nothing chosen yet (or it was unpublished): first published course
        course = (await session.execute(select(Course).where(Course.is_published.is_(True))
                                        .order_by(Course.id).limit(1))).scalar_one_or_none()
    if course is None:
        raise HTTPException(404, "course not found")
    course_id = course.id
    score = func.coalesce(Attempt.manual_score, Attempt.score)
    total = (await session.execute(select(func.count()).select_from(Question).where(
        Question.course_id == course_id, Question.is_active.is_(True)))).scalar_one()

    best = (await session.execute(
        select(Attempt.question_id, Question.topic_id, func.max(score))
        .join(Question, Question.id == Attempt.question_id)
        .where(Question.course_id == course_id, Question.is_active.is_(True), Attempt.user_id == user.id,
               Attempt.state == AttemptState.graded, score.is_not(None))
        .group_by(Attempt.question_id, Question.topic_id))).all()
    average = round(sum(b for _, _, b in best) / len(best), 2) if best else None

    today = datetime.now(TASHKENT).date()
    days = [today - timedelta(days=i) for i in range(13, -1, -1)]
    since = datetime.now(timezone.utc) - timedelta(days=15)
    recent = (await session.execute(
        select(Attempt.created_at, score).join(Question, Question.id == Attempt.question_id)
        .where(Question.course_id == course_id, Attempt.user_id == user.id,
               Attempt.state == AttemptState.graded, score.is_not(None), Attempt.created_at > since))).all()
    per_day: dict[date, list[float]] = {}
    for created, sc in recent:
        per_day.setdefault(created.astimezone(TASHKENT).date(), []).append(sc)
    trend = [{"date": d.isoformat(),
              "avg": round(sum(per_day[d]) / len(per_day[d]), 2) if d in per_day else None,
              "count": len(per_day.get(d, []))} for d in days]

    topic_names = dict((await session.execute(select(Topic.id, Topic.name).where(
        Topic.course_id == course_id))).all())
    by_topic: dict[int, list[float]] = {}
    for _, topic_id, b in best:
        if topic_id in topic_names:
            by_topic.setdefault(topic_id, []).append(b)
    weakest = sorted(({"topic": topic_names[t], "avg": round(sum(v) / len(v), 2), "answered": len(v)}
                      for t, v in by_topic.items() if sum(v) / len(v) < 4), key=lambda x: x["avg"])[:3]

    # Streak: consecutive days (Tashkent time) with a graded answer, counted back from today or yesterday.
    stamps = (await session.execute(
        select(Attempt.created_at).where(Attempt.user_id == user.id, Attempt.state == AttemptState.graded)
        .order_by(Attempt.created_at.desc()).limit(3000))).scalars()
    active_days = {c.astimezone(TASHKENT).date() for c in stamps}
    cursor = today if today in active_days else today - timedelta(days=1)
    streak = 0
    while cursor in active_days:
        streak += 1
        cursor -= timedelta(days=1)

    return {"total": total, "answered": len(best), "average": average, "trend": trend,
            "weakest_topics": weakest, "streak": streak}


@router.get("/courses/{course_id}/mock")
async def mock_exam(course_id: int, count: int = 4, user: User = Depends(current_user),
                    session: AsyncSession = Depends(get_session)):
    """A random set of 3-5 questions, like the real commission, with one total time limit."""
    qs = await accessible_questions(session, user, course_id)
    if not qs:
        raise HTTPException(404, "no questions available")
    n = min(max(count, 3), 5, len(qs))
    picked = sorted(random.sample(qs, n), key=lambda q: (q.number, q.id))
    s = await get_settings_map(session)
    per_answer = int(s["max_answer_seconds"]) or 180
    return {"questions": [{"id": q.id, "number": q.number} for q in picked],
            "total_seconds": per_answer * n, "per_answer_seconds": per_answer}


@router.get("/courses/{course_id}/learn")
async def learn_playlist(course_id: int, user: User = Depends(current_user),
                         session: AsyncSession = Depends(get_session)):
    """Question + model answer (text and audio) for listening mode; only what the user may open."""
    qs = await accessible_questions(session, user, course_id)
    topics = dict((await session.execute(select(Topic.id, Topic.name).where(Topic.course_id == course_id))).all())
    ids = [q.id for q in qs]
    right: dict[int, list[McqOption]] = {}
    for o in (await session.execute(select(McqOption).where(McqOption.question_id.in_(ids)))).scalars():
        right.setdefault(o.question_id, []).append(o)
    return {"items": [{
        "id": q.id, "number": q.number, "text": q.text, "topic": topics.get(q.topic_id),
        "model_answer": q.model_answer or correct_answer(right.get(q.id, [])), "question_audio": file_id(q.question_audio),
        "answer_audio": file_id(q.answer_audio)} for q in qs]}


class McqAnswer(BaseModel):
    option_id: int | None = None
    option_ids: list[int] = []
    text: str = Field(default="", max_length=500)


@router.get("/courses/{course_id}/test")
async def test_set(course_id: int, count: int = 10, user: User = Depends(current_user),
                   session: AsyncSession = Depends(get_session)):
    """A random quiz of the questions the server can check. Correct answers are not sent."""
    qs = await accessible_questions(session, user, course_id)
    ids = [q.id for q in qs]
    opts = (await session.execute(select(McqOption).where(McqOption.question_id.in_(ids))
                                  .order_by(McqOption.id))).scalars().all() if ids else []
    by_q: dict[int, list[McqOption]] = {}
    for o in opts:
        by_q.setdefault(o.question_id, []).append(o)
    pool = [q for q in qs if usable(answer_type(q, by_q.get(q.id, [])), by_q.get(q.id, []))]
    # count=0: every question, in order; otherwise a random selection
    picked = pool if count <= 0 else random.sample(pool, min(count, 100, len(pool)))
    out = []
    for q in picked:
        kind = answer_type(q, by_q[q.id])
        options = public_options(kind, by_q[q.id])
        random.shuffle(options)
        out.append({"id": q.id, "number": q.number, "text": q.text, "answer_type": kind, "options": options})
    return {"questions": out, "available": len(pool)}


@router.post("/questions/{question_id}/mcq-answer")
async def mcq_answer(question_id: int, body: McqAnswer, user: User = Depends(current_user),
                     session: AsyncSession = Depends(get_session)):
    """Instant feedback for one test answer. Only questions the user may open can be checked."""
    not_blocked(user)
    q = await session.get(Question, question_id)
    if not q or not q.is_active:
        raise HTTPException(404, "question not found")
    if not await can_answer(session, user, q):
        raise HTTPException(402, "subscription required")
    opts = await options_of(session, q.id)
    kind = answer_type(q, opts)
    ids = body.option_ids or ([body.option_id] if body.option_id is not None else [])
    result = check(kind, opts, ids, body.text) if usable(kind, opts) else None
    if result is None:
        raise HTTPException(400, "unknown option")
    right = [o.id for o in opts if o.is_correct] if kind in OPTION_TYPES else []
    return {"correct": result[0], "correct_option_id": right[0] if right else None, "correct_option_ids": right,
            "correct_answer": correct_answer(opts), "explanation": q.explanation}


class QuizAnswer(BaseModel):
    question_id: int
    option_ids: list[int] = []
    text: str = Field(default="", max_length=500)


class QuizBody(BaseModel):
    answers: list[QuizAnswer] = Field(min_length=1, max_length=1000)


@router.post("/courses/{course_id}/quiz")
async def submit_quiz(course_id: int, body: QuizBody, user: User = Depends(current_user),
                      session: AsyncSession = Depends(get_session)):
    """Grade a whole quiz at once: nothing is marked right or wrong until everything is handed in."""
    allowed = {q.id: q for q in await accessible_questions(session, user, course_id)}
    opts: dict[int, list[McqOption]] = {}
    ids = [a.question_id for a in body.answers]
    for o in (await session.execute(select(McqOption).where(McqOption.question_id.in_(ids))
                                    .order_by(McqOption.id))).scalars():
        opts.setdefault(o.question_id, []).append(o)
    items = []
    for ans in {a.question_id: a for a in body.answers}.values():
        q, options = allowed.get(ans.question_id), opts.get(ans.question_id, [])
        kind = answer_type(q, options) if q else ""
        result = check(kind, options, ans.option_ids, ans.text) if q and usable(kind, options) else None
        if result is None:  # locked, removed or edited while the quiz was open
            continue
        session.add(Attempt(user_id=user.id, question_id=q.id, mode="auto", state=AttemptState.graded,
                            score=5.0 if result[0] else 0.0, transcript=result[1]))
        items.append({"question_id": q.id, "number": q.number, "text": q.text, "correct": result[0],
                      "your_answer": result[1], "correct_answer": correct_answer(options), "explanation": q.explanation})
    if not items:
        raise HTTPException(400, "no valid answers")
    await session.commit()
    return {"correct": sum(i["correct"] for i in items), "total": len(items), "items": items}


# ---------------------------------------------------------------- attempts

async def attempt_detail(session: AsyncSession, a: Attempt) -> dict:
    q = (await session.execute(select(Question).options(selectinload(Question.key_points),
                                                        selectinload(Question.mcq_options))
                               .where(Question.id == a.question_id))).scalar_one()
    kind = answer_type(q, q.mcq_options)
    return {
        "answer_type": kind, "correct_answer": correct_answer(q.mcq_options) if kind in AUTO_TYPES else None,
        "id": a.id, "state": a.state.value, "created_at": a.created_at,
        "question": {"id": q.id, "number": q.number, "text": q.text, "course_id": q.course_id},
        "model_answer": q.model_answer, "explanation": q.explanation,
        "model_audio": file_id(q.answer_audio),
        "key_points": [{"id": k.id, "text": k.text, "weight": k.weight}
                       for k in sorted(q.key_points, key=lambda k: k.id)],
        "audio": file_id(a.audio_file),
        "transcript": a.transcript,
        "score": a.manual_score if a.manual_score is not None else a.score,
        "auto_score": a.score, "manual_score": a.manual_score,
        "covered": a.covered_points or [], "wrong": a.wrong_statements or [],
        "comment": a.comment, "what_to_add": a.what_to_add,
        "graded_by": a.mode,
    }


async def run_ai_grading(attempt_id: int) -> None:
    async with SessionLocal() as session:
        a = await session.get(Attempt, attempt_id)
        if a is None:
            return
        s = await get_settings_map(session)
        q = (await session.execute(select(Question).options(selectinload(Question.key_points))
                                   .where(Question.id == a.question_id))).scalar_one()
        audio = await session.get(StoredFile, file_id(a.audio_file)) if file_id(a.audio_file) else None
        try:
            if audio is None and not a.transcript:
                raise AIError("no answer")
            res = await gemini_grade(
                api_key=s["gemini_api_key"], model=s["gemini_model"], audio=audio.data if audio else None,
                content_type=audio.content_type if audio else "", text=a.transcript or "",
                question=q.text, model_answer=q.model_answer,
                key_points=[(k.id, k.weight, k.text) for k in q.key_points], rules=s["ai_rules"])
        except AIError as exc:
            log.warning("AI grading failed for attempt %s: %s", attempt_id, exc)
            a.state = AttemptState.failed_retry
            a.comment = None
            await session.commit()
            return
        if audio is not None:
            a.transcript = res["transcript"]
        a.covered_points = res["covered"]
        a.missed_points = [k.id for k in q.key_points if k.id not in res["covered"]]
        a.wrong_statements = res["wrong"]
        a.score = res["score"]
        a.comment = res["comment"]
        a.what_to_add = res["what_to_add"]
        a.ai_cost = float(res["tokens"])  # token count; priced in the dashboard
        a.mode = "ai"
        a.state = AttemptState.graded
        await session.commit()


@router.post("/attempts")
async def create_attempt(
    background: BackgroundTasks,
    question_id: int = Form(...),
    text: str = Form("", max_length=5000),
    option_ids: list[int] = Form([]),
    audio: UploadFile | None = File(None),  # only sent by Mini App versions from before typed answers
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    not_blocked(user)
    q = await session.get(Question, question_id)
    if not q or not q.is_active:
        raise HTTPException(404, "question not found")
    if not await can_answer(session, user, q):
        raise HTTPException(402, "subscription required")
    s = await get_settings_map(session)
    a = Attempt(user_id=user.id, question_id=q.id)
    opts = await options_of(session, q.id)
    kind = answer_type(q, opts)
    if audio is not None or kind not in AUTO_TYPES:
        since = now_utc() - timedelta(days=1)
        today = (await session.execute(select(func.count()).select_from(Attempt).where(
            Attempt.user_id == user.id, Attempt.created_at > since, Attempt.mode != "auto"))).scalar_one()
        if today >= int(s["daily_cap"]):
            raise HTTPException(429, "daily limit reached")
    use_ai = False
    if audio is None and kind in AUTO_TYPES:
        result = check(kind, opts, option_ids, text) if usable(kind, opts) else None
        if result is None:
            raise HTTPException(400, "answer required")
        a.score, a.transcript = (5.0 if result[0] else 0.0), result[1]
        a.mode, a.state = "auto", AttemptState.graded
    else:
        if audio is not None:
            f = await store_upload(session, audio, "answer_audio", user.id, AUDIO_TYPES, MAX_AUDIO)
            if f.size < 2000:
                raise HTTPException(400, "recording too short")
            a.audio_file = file_ref(f)
        else:
            a.transcript = text.strip() or None
        use_ai = s["grading_mode"] == "ai" and bool(s["gemini_api_key"])
        # Under self-check nothing needs typing: the learner reveals the model answer and ticks what they knew.
        if use_ai and audio is None and not a.transcript:
            raise HTTPException(400, "answer required")
        a.mode = "ai" if use_ai else "self"
        a.state = AttemptState.grading if use_ai else AttemptState.recorded
    session.add(a)
    await session.commit()
    await session.refresh(a)
    if use_ai:
        background.add_task(run_ai_grading, a.id)
    return await attempt_detail(session, a)


async def own_attempt(session: AsyncSession, attempt_id: int, user: User) -> Attempt:
    a = await session.get(Attempt, attempt_id)
    if not a or a.user_id != user.id:
        raise HTTPException(404, "attempt not found")
    return a


@router.get("/attempts/{attempt_id}")
async def get_attempt(attempt_id: int, user: User = Depends(current_user),
                      session: AsyncSession = Depends(get_session)):
    return await attempt_detail(session, await own_attempt(session, attempt_id, user))


class SelfGrade(BaseModel):
    covered: list[int] = []
    score: float | None = None  # only used when the question has no key points


@router.post("/attempts/{attempt_id}/self-grade")
async def self_grade(attempt_id: int, body: SelfGrade, user: User = Depends(current_user),
                     session: AsyncSession = Depends(get_session)):
    a = await own_attempt(session, attempt_id, user)
    if a.mode == "auto" or a.state not in (AttemptState.recorded, AttemptState.failed_retry, AttemptState.graded) or a.mode == "ai" \
            and a.state == AttemptState.graded:
        raise HTTPException(409, "attempt cannot be self-graded now")
    kps = (await session.execute(select(KeyPoint).where(KeyPoint.question_id == a.question_id))).scalars().all()
    if kps:
        ids = {k.id for k in kps}
        covered = sorted(set(body.covered) & ids)
        a.score = self_check_score([(k.id, k.weight) for k in kps], set(covered))
        a.covered_points = covered
        a.missed_points = sorted(ids - set(covered))
    else:
        if body.score is None:
            raise HTTPException(400, "score required")
        a.score = round_half(body.score)
        a.covered_points, a.missed_points = [], []
    a.mode = "self"
    a.state = AttemptState.graded
    await session.commit()
    return await attempt_detail(session, a)


@router.get("/attempts")
async def my_attempts(limit: int = 50, user: User = Depends(current_user),
                      session: AsyncSession = Depends(get_session)):
    rows = (await session.execute(
        select(Attempt, Question.number, Question.text).join(Question, Question.id == Attempt.question_id)
        .where(Attempt.user_id == user.id).order_by(Attempt.id.desc()).limit(min(max(limit, 1), 200)))).all()
    graded = [a for a, _, _ in rows if a.state == AttemptState.graded]
    avg = round(sum((a.manual_score if a.manual_score is not None else a.score) or 0 for a in graded)
                / len(graded), 2) if graded else None
    total = (await session.execute(select(func.count(func.distinct(Attempt.question_id))).where(
        Attempt.user_id == user.id, Attempt.state == AttemptState.graded))).scalar_one()
    return {
        "stats": {"answered_questions": total, "average": avg, "attempts": len(rows)},
        "items": [{"id": a.id, "state": a.state.value, "created_at": a.created_at, "question_id": a.question_id,
                   "number": n, "text": t,
                   "score": a.manual_score if a.manual_score is not None else a.score} for a, n, t in rows],
    }


# ---------------------------------------------------------------- files

@router.get("/files/{fid}")
async def learner_file(fid: int, user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    from fastapi import Response
    f = await session.get(StoredFile, fid)
    if not f:
        raise HTTPException(404, "file not found")
    if f.owner_user_id != user.id:
        if f.kind not in ("question_audio", "model_audio"):
            raise HTTPException(404, "file not found")
        ref = file_ref(f)
        q = (await session.execute(select(Question).where(
            (Question.question_audio == ref) | (Question.answer_audio == ref)).limit(1))).scalar_one_or_none()
        if not q or not await can_answer(session, user, q):
            raise HTTPException(404, "file not found")
    return Response(f.data, media_type=f.content_type, headers={"Cache-Control": "private, max-age=86400"})


# ---------------------------------------------------------------- plans and payments

@router.get("/plans")
async def list_plans(user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    plans = (await session.execute(select(Plan).options(selectinload(Plan.courses))
                                   .where(Plan.is_active.is_(True)).order_by(Plan.price_uzs))).scalars()
    return [{"id": p.id, "name": p.name, "days": p.days, "price_uzs": p.price_uzs,
             "courses": [c.name for c in p.courses]} for p in plans]


@router.get("/promo/check")
async def promo_check(code: str, plan_id: int, user: User = Depends(current_user),
                      session: AsyncSession = Depends(get_session)):
    """Preview a promo code for a plan: the discount and the final price, or why it can't be used."""
    plan = await session.get(Plan, plan_id)
    if not plan or not plan.is_active:
        raise HTTPException(404, "plan not found")
    promo, discount, reason = await check_promo(session, user.id, code, plan.price_uzs)
    if reason:
        return {"valid": False, "reason": reason}
    return {"valid": True, "code": promo.code, "discount": discount, "final": plan.price_uzs - discount}


@router.get("/payment-info")
async def payment_info(user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    s = await get_settings_map(session)
    return {"card_number": s["card_number"], "card_holder": s["card_holder"], "note": s["payment_note"]}


@router.post("/payments")
async def create_payment(
    background: BackgroundTasks,
    plan_id: int = Form(...),
    receipt: UploadFile = File(...),
    promo: str | None = Form(None),
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
):
    not_blocked(user)
    plan = await session.get(Plan, plan_id)
    if not plan or not plan.is_active:
        raise HTTPException(404, "plan not found")
    open_req = (await session.execute(select(PaymentRequest.id).where(
        PaymentRequest.user_id == user.id, PaymentRequest.status == PaymentStatus.pending))).first()
    if open_req:
        raise HTTPException(409, "you already have a request waiting for review")
    promo_code, discount = None, 0
    if promo and promo.strip():
        found, discount, reason = await check_promo(session, user.id, promo, plan.price_uzs)
        if reason:
            raise HTTPException(400, f"promo code: {reason}")
        if not await reserve_promo(session, found):
            raise HTTPException(400, "promo code: used_up")
        promo_code = found.code
    f = await store_upload(session, receipt, "receipt", user.id, IMAGE_TYPES + ("application/pdf",), MAX_IMAGE)
    req = PaymentRequest(user_id=user.id, plan_id=plan.id, amount=plan.price_uzs - discount, promo_code=promo_code,
                         discount=discount, payment_code=await new_payment_code(session), receipt_image=file_ref(f))
    session.add(req)
    await session.flush()
    await sync_user_status(session, user)
    await session.commit()

    async def notify(req_id: int):
        async with SessionLocal() as s2:
            r = await s2.get(PaymentRequest, req_id)
            if r:
                await telegram.notify_admins_payment(s2, r)

    background.add_task(notify, req.id)
    return {"id": req.id, "code": req.payment_code, "status": req.status.value}


@router.get("/payments")
async def my_payments(user: User = Depends(current_user), session: AsyncSession = Depends(get_session)):
    rows = (await session.execute(
        select(PaymentRequest, Plan.name).join(Plan, Plan.id == PaymentRequest.plan_id)
        .where(PaymentRequest.user_id == user.id).order_by(PaymentRequest.id.desc()).limit(20))).all()
    return [{"id": r.id, "plan": name, "amount": r.amount, "promo": r.promo_code, "code": r.payment_code,
             "status": r.status.value,
             "reject_reason": r.reject_reason, "created_at": r.created_at} for r, name in rows]

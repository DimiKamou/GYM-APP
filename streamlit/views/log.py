"""Προπόνηση — the open workout, written one set at a time.

This is the screen a coach uses standing at a rack with a phone in one hand, and
that single fact decides the layout: every widget a trainer touches mid-set sits
inside an `st.form`, so a whole set costs ONE server round trip instead of one
per keystroke.

What each block shows, in this order and not another:

    1. the exercise
    2. what this athlete last did on it — the top set, WITH the day and the
       coach who logged it. A bare "80×8" is worse than nothing here, because
       the next coach loads a bar with it.
    3. the sets already logged into this workout
    4. the form for the next set

The four set kinds are not interchangeable. Twenty treadmill minutes stored as
`reps` is zero volume in every total downstream, so the form is built from the
exercise's `default_set_kind` and writes the column that kind is measured in —
load_kg/reps, reps, seconds or meters.

Everything on this screen can be taken back. A set typed wrong, an exercise
added to the wrong athlete's sheet, a whole workout started by mistake — each is
a stamped `deleted_at` and an «Αναίρεση» button, never a DELETE and never a
"σίγουρα;". The corrections sit behind «Διόρθωση» and «Επεξεργασία προπόνησης»
rather than beside «Καταχώρηση σετ», which is the button the same thumb hits
forty times an hour.

Nothing here sends `logged_by`, `local_date` or `created_by`. Those are stamped
by `sessions_stamp_author()`, `sessions_set_local_date()` and
`stamp_created_by()` from the caller's JWT: a value sent from the client would
be a claim, and the whole product is that every line on the sheet is a fact
about who actually typed it.
"""

from __future__ import annotations

import time
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any

import streamlit as st

from lib import blocks as block_columns
from lib import auth, db, exercises, fmt, gym, history, nav, programs, recap, ui
from lib import open_workouts

# How far back the "last time" lookup reads. It is a window, not the whole
# history, because the session ids go into a PostgREST `in.(…)` filter and a URL
# grows 39 characters per id. Sixty sessions is well over a year for an athlete
# who trains twice a week, and the alternative — no lookup at all — is the bare
# number this app exists to prevent.
_HISTORY_SESSIONS = 60
# «Τελευταία φορά» plus this many before it: three workouts, enough to tell a
# stall from a climb, few enough to stay above the set form.
_PREVIOUS_SHOWN = 2
# From this many workouts at the same kilos the parenthesis turns red.
_STALL_WORKOUTS = 3

# How far back «Από τις προηγούμενες προπονήσεις» looks. Short on purpose: it is
# a shortcut to what this athlete is doing now, not a history — an exercise
# dropped from the programme a month ago should stop being the first thing
# offered.
_RECENT_SESSIONS = 3


# numeric(6,2) on sets.load_kg and numeric(9,2) on sets.meters are the hard
# limits; these are the sane-input limits, so a slipped keyboard says so in Greek
# instead of coming back as a Postgres overflow.
_MAX_KG = 999.0
_MAX_METERS = 100_000.0
_MAX_SECONDS = 86_400
# The most identical sets one «Καταχώρηση σετ» may write. Straight sets are why
# the multiplier exists; a slipped digit is why it has a ceiling, because every
# extra row here has to be deleted one at a time.
_MAX_REPEAT = 12

# Exercises filed under no visible muscle group at all. They are still reachable
# here rather than dropped: an exercise nobody can pick is an exercise nobody can
# log, and the coach is standing at the machine looking at it.
_UNFILED_GROUP = "Χωρίς μυϊκή ομάδα"

_NOTICE = nav.LOG_NOTICE_KEY
# The last set this screen wrote, and how long an identical one is treated as
# the same tap rather than a new one. A write is followed by a rerun, and on a
# slow connection the coach taps «Καταχώρηση σετ» again during the dead time —
# which replays the submit and logs the set twice. Three seconds is far longer
# than the gap Streamlit needs and far shorter than typing two numbers again.
_LAST_WRITE_KEY = "log_last_set_write"
_DOUBLE_TAP_S = 3.0
# Set by the finish button. render() consults it BEFORE opening a workout,
# because clearing session_id on its own would make the very next rerun insert a
# fresh empty session and the coach could never leave the screen.
_FINISHED = nav.FINISHED_KEY

_KIND_LABELS = {
    "weight_reps": "κιλά × επαναλήψεις",
    "bodyweight": "επαναλήψεις με το βάρος σώματος",
    "duration": "χρόνος (και κιλά αν υπάρχουν)",
    "distance": "απόσταση",
}


# ---------------------------------------------------------------------------
# Reads
#
# Every one of these takes gym_id first, even where the body never uses it.
# @st.cache_data is global to the server process, so a cache hit is served
# without ever reaching a policy again — the tenant has to be part of the key or
# the cache is the leak that RLS was there to prevent.
# ---------------------------------------------------------------------------

# One column list for the two reads of an exercise row, because a column one of
# them forgot is a column the screen silently reads as None: `equipment` went
# missing from one of these for a week. `equipment_options`, which decides
# whether the third list is locked or open, is added by exercises.columns()
# only once the database has it.
_EXERCISE_COLUMNS = (
    "id, name_el, name_en, category, equipment, default_set_kind,"
    " is_archived, merged_into_id, deleted_at"
)


@st.cache_data(ttl=300, show_spinner=False)
def _catalogue(gym_id: str) -> list[dict[str, Any]]:
    """Every exercise this gym can see — the shared catalogue plus its own.

    Archived, merged and soft-deleted rows come back too. They are filtered out
    of the picker in Python, but a block logged three years ago still points at
    one of them and has to render with its name rather than as a blank line.

    `equipment` is in the column list because the όργανο is half of what the
    coach picks by: this select omitted it, so every "· Μπάρα" this screen
    believed it was rendering came out empty and «Πιέσεις Στήθους» on the
    barbell, on dumbbells and on the Smith were three identical lines.
    """
    return (
        db.client()
        .table("exercises")
        .select(exercises.columns(gym_id, _EXERCISE_COLUMNS))
        .order("name_el")
        .execute()
        .data
        or []
    )


@st.cache_data(ttl=15, show_spinner=False)
def _exercise(gym_id: str, exercise_id: str) -> dict[str, Any] | None:
    """One exercise, read past a stale catalogue.

    Short ttl on purpose: this is the read that answers "what is this block
    measured in" when the catalogue cannot, and it is asked while the coach is
    standing in front of the machine.
    """
    if not exercise_id:
        return None
    rows = (
        db.client()
        .table("exercises")
        .select(exercises.columns(gym_id, _EXERCISE_COLUMNS))
        .eq("id", exercise_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


@st.cache_data(ttl=300, show_spinner=False)
def _muscle_groups(gym_id: str) -> list[dict[str, Any]]:
    """The taxonomy in DISPLAY order — position first, never the alphabet.

    RLS returns the shared groups (gym_id is null) and this gym_id's own together,
    so a gym's own group at position 20 lands after the sixteen shared ones
    exactly as its position says. (position, id) and not position alone, because
    two inserts can mint the same position and the id is the only tie-break.

    `region` is read for _region_of(): an exercise added from inside a workout
    takes its coarse body region from the group it is being filed under, and
    without the column every one of them was silently filed as 'upper'.
    """
    return (
        db.client()
        .table("muscle_groups")
        .select("id, gym_id, name_el, name_en, region, position")
        .is_("deleted_at", "null")
        .order("position")
        .order("id")
        .execute()
        .data
        or []
    )


@st.cache_data(ttl=300, show_spinner=False)
def _exercise_muscles(gym_id: str) -> list[dict[str, Any]]:
    return (
        db.client()
        .table("exercise_muscles")
        .select("exercise_id, muscle_group_id, role")
        .is_("deleted_at", "null")
        .execute()
        .data
        or []
    )


@st.cache_data(ttl=60, show_spinner=False)
def _blocks(gym_id: str, session_id: str) -> list[dict[str, Any]]:
    return (
        db.client()
        .table("blocks")
        .select(block_columns.columns(gym_id, "id, exercise_id, position, note, equipment"))
        .eq("gym_id", gym_id)
        .eq("session_id", session_id)
        .is_("deleted_at", "null")
        # (position, id), never position alone: two offline inserts can mint the
        # same position and the id is the only tie-break both devices agree on.
        .order("position")
        .order("id")
        .execute()
        .data
        or []
    )


@st.cache_data(ttl=60, show_spinner=False)
def _sets(gym_id: str, session_id: str) -> list[dict[str, Any]]:
    """Every live set of one workout.

    The block ids used to be a third argument, so that adding a block missed the
    cache. They are looked up here instead, from the cached `_blocks` — because
    an argument in the key is an argument every clear has to reproduce exactly,
    and without it this cache could only ever be emptied for every tenant at
    once. Every local write clears both by (gym_id, session_id) now.
    """
    block_ids = tuple(str(block["id"]) for block in _blocks(gym_id, session_id))
    if not block_ids:
        return []
    return (
        db.client()
        .table("sets")
        .select("id, block_id, position, kind, load_kg, reps, seconds, meters, note, done_at, created_by")
        .eq("gym_id", gym_id)
        .in_("block_id", list(block_ids))
        .is_("deleted_at", "null")
        .order("position")
        .order("id")
        .execute()
        .data
        or []
    )


_EPOCH = datetime.min.replace(tzinfo=timezone.utc)


def _session_order(local_date: Any, started_at: Any, session_id: Any) -> tuple[date, datetime, str]:
    """The total order compareSessions() uses in src/domain/analytics.ts.

    The gym day leads because it is the fact a coach reasons about; the instant
    and the id are there only to make the order total, so two clients reading the
    same history agree on which session came first.
    """
    return (
        fmt.parse_local_date(local_date) or date.min,
        fmt.parse_instant(started_at) or _EPOCH,
        str(session_id or ""),
    )


@st.cache_data(ttl=120, show_spinner=False)
def _last_performance(
    gym_id: str,
    athlete_id: str,
    exercise_keys: tuple[tuple[str, str], ...],
    current_session: tuple[str, str, str],
    defaults: tuple[tuple[str, str], ...] = (),
) -> dict[tuple[str, str], dict[str, Any]]:
    """(canonical exercise, όργανο) -> the athlete's last top set, with day and author.

    Keyed by the implement as well as the movement, since 008: one exercise can
    now be pressed with a barbell today and dumbbells on Friday, and reading the
    barbell number back under the dumbbells is exactly the mistake the whole
    equipment column exists to prevent.

    `defaults` maps an exercise to its own όργανο, so a block written before 008
    — equipment NULL, meaning "whatever the exercise says" — lands in the same
    bucket as a block that names that same implement explicitly.

    Three queries for the whole screen rather than one per block: the athlete's
    recent sessions, the blocks of those sessions that use these exercises, and
    the sets of the newest of them. One more query only when an exercise's
    newest block turned out empty: a workout opened, given the bench and
    abandoned is not the bench's last time, and must not hide last week's.
    lastPerformance() in src/domain/analytics.ts skips it the same way.

    `exercise_keys` pairs every id a block may carry with the canonical id it
    stands for. A movement whose duplicate has been folded in is logged under two
    ids, and both halves are the same movement's history.

    `current_session` is (local_date, started_at, id), and only sessions strictly
    before it in that order are candidates. Excluding the open workout by id
    alone is not enough: a session left open at 06:00 while a colleague logs and
    finishes a heavier one at 07:15 would otherwise be told the 07:15 numbers
    were "last time".
    """
    if not exercise_keys:
        return {}

    canonical = dict(exercise_keys)

    client = db.client()
    sessions = (
        client.table("sessions")
        .select("id, local_date, started_at, logged_by, credited_to")
        .eq("gym_id", gym_id)
        .eq("athlete_id", athlete_id)
        .is_("deleted_at", "null")
        # local_date before started_at: the gym day is the fact a coach reasons
        # about, and the instant and the id only make the order total.
        .order("local_date", desc=True)
        .order("started_at", desc=True)
        .order("id", desc=True)
        .limit(_HISTORY_SESSIONS)
        .execute()
        .data
        or []
    )

    current_key = _session_order(*current_session)
    history = [
        row
        for row in sessions
        if str(row.get("id")) != current_session[2]
        and _session_order(row.get("local_date"), row.get("started_at"), row.get("id")) < current_key
    ]
    if not history:
        return {}
    rank_of = {str(row["id"]): rank for rank, row in enumerate(history)}

    fallback = dict(defaults)
    blocks = (
        client.table("blocks")
        .select("id, session_id, exercise_id, equipment")
        .eq("gym_id", gym_id)
        .in_("session_id", list(rank_of))
        .in_("exercise_id", list(canonical))
        .is_("deleted_at", "null")
        .execute()
        .data
        or []
    )
    if not blocks:
        return {}

    # Every earlier session that used each exercise, by rank. A session that used
    # it twice (straight sets, then a drop-set block) contributes both blocks,
    # and the top set is taken across them.
    candidates: dict[tuple[str, str], dict[int, list[str]]] = {}
    for block in blocks:
        rank = rank_of.get(str(block.get("session_id")))
        if rank is None:
            continue
        # Keyed by the canonical id: a block written before the merge and one
        # written after it are the same movement and must not answer separately.
        raw_id = str(block.get("exercise_id") or "")
        exercise_id = canonical.get(raw_id, "")
        if not exercise_id:
            continue
        # NULL on the block means "as the exercise says", so it resolves to the
        # same key an explicit choice of that implement would.
        gear = str(block.get("equipment") or fallback.get(raw_id, ""))
        candidates.setdefault((exercise_id, gear), {}).setdefault(rank, []).append(
            str(block["id"])
        )

    def sets_of(block_ids: list[str]) -> dict[str, list[dict[str, Any]]]:
        # In groups, so the block_id=in.(...) list stays the size it has always
        # been allowed to be: one id per session of the history window.
        by_block: dict[str, list[dict[str, Any]]] = {}
        for start in range(0, len(block_ids), _HISTORY_SESSIONS):
            performed = (
                client.table("sets")
                .select("id, block_id, position, kind, load_kg, reps, seconds, meters, done_at")
                .eq("gym_id", gym_id)
                .in_("block_id", block_ids[start : start + _HISTORY_SESSIONS])
                .is_("deleted_at", "null")
                .execute()
                .data
                or []
            )
            for row in performed:
                by_block.setdefault(str(row.get("block_id")), []).append(row)
        return by_block

    def answer(
        key: tuple[str, str], rank: int, by_block: dict[str, list[dict[str, Any]]]
    ) -> dict[str, Any] | None:
        rows = [row for bid in candidates[key][rank] for row in by_block.get(bid, [])]
        if not rows:
            return None
        # The block's own kind first, then the best set within it. A treadmill
        # set and a bench set are not comparable, and the winner of a comparison
        # across kinds renders in the loser's unit.
        kind = fmt.dominant_kind(rows)
        top = fmt.top_set(rows, kind)
        if top is None:
            return None
        session = history[rank]
        return {
            "rank": rank,
            "set": top,
            # Every set of that day, for «Τελευταία φορά: 60×12, 65×10, 70×8».
            "sets": rows,
            "kind": kind,
            "day": fmt.parse_local_date(session.get("local_date")),
            # sessionAuthorId() in src/domain/analytics.ts: the credit, falling
            # back to who typed it. A session Μαρία typed and re-credited to
            # Νίκος reads as Νίκος everywhere else in the product, and the whole
            # point of credited_to is that this edit is visible.
            "author": session.get("credited_to") or session.get("logged_by"),
        }

    ranks_of = {key: sorted(by_rank) for key, by_rank in candidates.items()}
    newest = sets_of([bid for key, ranks in ranks_of.items() for bid in candidates[key][ranks[0]]])
    result: dict[tuple[str, str], dict[str, Any]] = {}
    unanswered: list[tuple[str, str]] = []
    for key, ranks in ranks_of.items():
        found = answer(key, ranks[0], newest)
        if found is not None:
            result[key] = found
        elif len(ranks) > 1:
            unanswered.append(key)

    if unanswered:
        # Every older block of those exercises at once, not one session per
        # round trip: a bench left empty in five workouts in a row would
        # otherwise cost the screen five more waits in a row.
        older = sets_of(
            [bid for key in unanswered for rank in ranks_of[key][1:] for bid in candidates[key][rank]]
        )
        for key in unanswered:
            for rank in ranks_of[key][1:]:
                found = answer(key, rank, older)
                if found is not None:
                    result[key] = found
                    break

    # Everything before the answered workout, for two things: «(3 προπονήσεις
    # στα 80 kg)» — how many workouts in a row, ending with the answered one,
    # peaked at the same kilos (sameLoad in lastPerformance(),
    # src/domain/analytics.ts, counts the same way) — and the two workouts
    # before it, so the coach reads three in a row and sees a stall or a climb
    # without leaving the set form. One more read for all of it.
    earlier = {
        key: [rank for rank in ranks_of[key] if rank > found["rank"]] for key, found in result.items()
    }
    wanted = [bid for key, ranks in earlier.items() for rank in ranks for bid in candidates[key][rank]]
    by_block = sets_of(wanted) if wanted else {}
    for key, found in result.items():
        peak = _heaviest_kg(found["sets"], found["kind"])
        workouts = 1
        counting = peak is not None
        previous: list[dict[str, Any]] = []
        for rank in earlier[key]:
            rows = [row for bid in candidates[key][rank] for row in by_block.get(bid, [])]
            # A workout that opened the exercise and logged nothing neither
            # extends the run nor breaks it, and is no workout to show.
            if not rows:
                continue
            kind = fmt.dominant_kind(rows)
            if len(previous) < _PREVIOUS_SHOWN:
                session = history[rank]
                top = fmt.top_set(rows, kind)
                if top is not None:
                    previous.append({
                        "set": top,
                        "sets": rows,
                        "kind": kind,
                        "day": fmt.parse_local_date(session.get("local_date")),
                        "author": session.get("credited_to") or session.get("logged_by"),
                    })
            if counting:
                if kind != found["kind"] or _heaviest_kg(rows, kind) != peak:
                    counting = False
                else:
                    workouts += 1
            if not counting and len(previous) >= _PREVIOUS_SHOWN:
                break
        found["previous"] = previous
        if peak is not None:
            found["same_load"] = {"kg": peak, "workouts": workouts}
    return result


def _heaviest_kg(rows: list[dict[str, Any]], kind: str) -> float | None:
    """The heaviest kilos of one kind in a workout: what "same kilos" compares."""
    best: float | None = None
    for row in rows:
        if str(row.get("kind") or "") != kind:
            continue
        load = fmt.decimal(row.get("load_kg"))
        if load is not None and load > 0 and (best is None or load > best):
            best = load
    return best


@st.cache_data(ttl=600, show_spinner=False)
def _recent_exercise_ids(gym_id: str, athlete_id: str) -> tuple[tuple[str, str], ...]:
    """The exercises of this athlete's last few workouts, most recent first.

    Each as (exercise id, όργανο it was last done on) — "" when the block never
    said, which is a block from before 008 and reads as the exercise's default.
    The implement travels with the id because a repeat button that re-added
    «Πιέσεις Στήθους» on the barbell for an athlete who pressed dumbbells last
    week was silently changing the sheet, and then telling the coach it was the
    athlete's first time.

    Two queries, and a LONG ttl, because Streamlit executes the body of a
    collapsed expander anyway — so a short one meant the closed picker quietly
    spent two round trips of the coach's time every time the screen redrew. The
    answer only changes when this athlete's history changes, and the one action
    on this screen that changes it clears the entry itself.

    It is a convenience, not a source of truth: a caller that cannot read it
    falls back to the search, which reaches every exercise anyway.
    """
    client = db.client()
    sessions = (
        client.table("sessions")
        .select("id, local_date, started_at")
        .eq("gym_id", gym_id)
        .eq("athlete_id", athlete_id)
        .is_("deleted_at", "null")
        .order("local_date", desc=True)
        .order("started_at", desc=True)
        .order("id", desc=True)
        .limit(_RECENT_SESSIONS)
        .execute()
        .data
        or []
    )
    if not sessions:
        return ()

    rank_of = {str(row["id"]): rank for rank, row in enumerate(sessions)}
    blocks = (
        client.table("blocks")
        .select("id, session_id, exercise_id, position, equipment")
        .eq("gym_id", gym_id)
        .in_("session_id", list(rank_of))
        .is_("deleted_at", "null")
        .execute()
        .data
        or []
    )

    ordered = sorted(
        blocks,
        key=lambda block: (
            rank_of.get(str(block.get("session_id")), len(rank_of)),
            fmt.integer(block.get("position")) or 0,
            str(block.get("id") or ""),
        ),
    )
    # One entry per exercise, on the implement of its MOST RECENT execution:
    # the first appearance wins. An exercise done in three workouts is offered
    # once, and one button per movement is what keeps the widget keys unique.
    recent: dict[str, str] = {}
    for block in ordered:
        exercise_id = str(block.get("exercise_id") or "")
        if exercise_id and exercise_id not in recent:
            recent[exercise_id] = str(block.get("equipment") or "")
    return tuple(recent.items())


@st.cache_data(ttl=20, show_spinner=False)
def _session_row(gym_id: str, session_id: str) -> dict[str, Any] | None:
    """The open workout, and the row the whole screen turns on.

    It was uncached, on the reasoning that its status decides what is drawn —
    which is true, and cost one blocking round trip before a single pixel, on
    every rerun, including the one that follows every tap. Twenty seconds is
    short enough to still notice a colleague finishing this workout from
    another phone, and _clear_workout_caches() drops it after every local
    write, so the coach's own changes are never stale by even one render.
    """
    rows = (
        db.client()
        .table("sessions")
        .select("id, athlete_id, status, title, notes, started_at, finished_at, local_date, logged_by, credited_to")
        .eq("gym_id", gym_id)
        .eq("id", session_id)
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _clear_workout_caches(gym_id: str = "", session_id: str = "") -> None:
    """Drop what this workout's own write just made stale. Nothing else.

    Two things this deliberately no longer does.

    It no longer clears `_catalogue`. Logging a set does not change the exercise
    catalogue, and clearing it made the next render refetch two hundred rows —
    once per set, per block added, per delete, per undo. The catalogue is still
    cleared where it actually changes: _new_exercise() and the «Δοκίμασε ξανά»
    button. `_exercise` stays, because it is the one-row fallback for a block
    whose exercise the catalogue copy has not heard of yet.

    And it clears by KEY where it can. `.clear()` with no arguments empties the
    entry for every tenant in the process, so one coach logging a set threw away
    another gym's open workout and made them wait for it to be read again.
    """
    if gym_id and session_id:
        _blocks.clear(gym_id, session_id)
        _sets.clear(gym_id, session_id)
        _session_row.clear(gym_id, session_id)
    else:
        _blocks.clear()
        _sets.clear()
        _session_row.clear()
    _exercise.clear()


def _canonical_ids(catalogue: list[dict[str, Any]]) -> dict[str, str]:
    """Every exercise id the gym can see -> the row it is really about.

    A folded duplicate keeps naming the blocks that already point at it —
    001_init.sql: "the block keeps pointing at the dead row, reads follow the
    arrow" — so a read that does not follow it asks for the canonical id, matches
    none of that history and tells the coach it is the athlete's first time. One
    hop is enough: exercises_guard_merge() refuses a merge target that is itself
    merged.
    """
    return {
        str(row["id"]): str(row.get("merged_into_id") or row["id"])
        for row in catalogue
        if row.get("id")
    }


def _resolve_exercise(
    gym_id: str,
    catalogue: dict[str, dict[str, Any]],
    canonical: dict[str, str],
    exercise_id: str,
) -> dict[str, Any] | None:
    """The row a block's name and default_set_kind must come from, or None.

    None is an answer, not a failure to report later: the caller draws a notice
    instead of a set form. Guessing here is what writes twenty treadmill minutes
    as reps at zero kilos, which sets_complete_for_kind cannot see and no reader
    downstream can undo.
    """
    if not exercise_id:
        return None
    row = catalogue.get(canonical.get(exercise_id, exercise_id)) or catalogue.get(exercise_id)
    if row is not None:
        return row
    try:
        return _exercise(gym_id, exercise_id)
    except Exception:
        return None


# ---------------------------------------------------------------------------
# The grouped picker
# ---------------------------------------------------------------------------

def _pickable_rows(gym_id: str) -> list[dict[str, Any]]:
    """Every exercise a coach may put in a workout right now.

    One filter for both ways in — the flat search and the browse by muscle
    group. Two copies would eventually disagree about which archived row is
    still offered, and the coach would find an exercise one way and not the
    other.
    """
    return [
        row
        for row in _catalogue(gym_id)
        if not row.get("deleted_at")
        and not row.get("is_archived")
        # A merged duplicate still names historical blocks, but offering it here
        # would re-open the duplicate the merge tool just closed.
        and not row.get("merged_into_id")
    ]


def _grouped_exercises(gym_id: str) -> list[tuple[str, str | None, list[dict[str, Any]]]]:
    """[(μυϊκή ομάδα, id της ομάδας, [exercise, …]), …] in the order a coach reads a gym.

    Groups come in `muscle_groups.position` order. Within a group the primaries
    come first, then the secondaries: nothing in the shared catalogue is
    traps-primary or adductors-primary, so a picker built on `role = 'primary'`
    alone renders Τραπεζοειδείς and Προσαγωγοί empty and looks broken.

    An exercise that is filed under no visible group at all lands under a final
    "Χωρίς μυϊκή ομάδα" heading. Dropping it would make it unloggable, and the
    coach is standing in front of the machine.
    """
    pickable = _pickable_rows(gym_id)
    by_id = {str(row["id"]): row for row in pickable}
    if not by_id:
        return []

    groups = _muscle_groups(gym_id)
    visible_groups = {str(row["id"]) for row in groups}

    primary: dict[str, list[str]] = {}
    secondary: dict[str, list[str]] = {}
    filed: set[str] = set()
    for mapping in _exercise_muscles(gym_id):
        exercise_id = str(mapping.get("exercise_id") or "")
        group_id = str(mapping.get("muscle_group_id") or "")
        if exercise_id not in by_id or group_id not in visible_groups:
            continue
        bucket = primary if mapping.get("role") == "primary" else secondary
        bucket.setdefault(group_id, []).append(exercise_id)
        filed.add(exercise_id)

    def _named(ids: list[str]) -> list[dict[str, Any]]:
        rows = [by_id[i] for i in dict.fromkeys(ids) if i in by_id]
        # By the label the coach reads, όργανο included. Sorting by the name
        # alone leaves the three «Πιέσεις Στήθους» — μπάρα, αλτήρες, Smith — in
        # whatever order their ids happened to land in, which is a different
        # order in every muscle group and no order at all to the eye.
        return sorted(rows, key=lambda row: fmt.fold(_labelled(row)))

    out: list[tuple[str, str | None, list[dict[str, Any]]]] = []
    for group in groups:
        group_id = str(group["id"])
        members = _named(primary.get(group_id, [])) + _named(secondary.get(group_id, []))
        if members:
            label = (group.get("name_el") or group.get("name_en") or fmt.EMPTY).strip()
            # The id travels with the label so a new exercise added from the
            # picker lands in the group the coach is already looking at,
            # instead of matching by name — a gym may add its own «Στήθος»
            # beside the shared one and the two are different rows.
            out.append((label or fmt.EMPTY, group_id, members))

    unfiled = sorted(
        (row for row in pickable if str(row["id"]) not in filed),
        key=lambda row: fmt.fold(fmt.exercise_name(row)),
    )
    if unfiled:
        # No id: «Χωρίς μυϊκή ομάδα» is a bucket this screen invents, not a row
        # in muscle_groups, so nothing can be filed into it.
        out.append((_UNFILED_GROUP, None, unfiled))
    return out


# ---------------------------------------------------------------------------
# Writes
# ---------------------------------------------------------------------------

def _open_session(gym_id: str, athlete_id: str) -> dict[str, Any] | None:
    """Start the workout. gym_id and athlete_id and nothing else.

    logged_by is stamped by sessions_stamp_author() from app.my_membership() and
    local_date is derived by sessions_set_local_date() from the gym's timezone —
    a client that sent either would be stating an opinion where the server holds
    the fact, and sessions_insert_self would reject a forged author anyway.
    """
    rows = (
        db.client()
        .table("sessions")
        .insert({"gym_id": gym_id, "athlete_id": athlete_id})
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _add_block(
    gym_id: str,
    session_id: str,
    exercise_id: str,
    position: int,
    equipment: str = "",
    superset_id: str = "",
    muscle_group_id: str = "",
) -> None:
    """Put one exercise in the workout, with the implement it is being done on.

    `equipment` is the block's own answer and may differ from the exercise's
    default — that is the whole point of 008. Left empty it stays NULL, which
    reads as "whatever the exercise says".
    """
    payload: dict[str, Any] = {
        "gym_id": gym_id,
        "session_id": session_id,
        "exercise_id": exercise_id,
        "position": position,
    }
    if equipment:
        payload["equipment"] = equipment
    # Only on a database that has run 012; before it the columns do not exist
    # and the insert would be refused whole.
    if superset_id and block_columns.ready(gym_id):
        payload["superset_id"] = superset_id
    if muscle_group_id and block_columns.ready(gym_id):
        payload["muscle_group_id"] = muscle_group_id
    db.client().table("blocks").insert(payload).execute()


def _add_set(
    gym_id: str,
    block_id: str,
    kind: str,
    position: int,
    values: dict[str, Any],
    times: int = 1,
) -> None:
    """Insert `times` identical performed sets. `done_at` is what makes them performed.

    A row with done_at null is legal and means "prescribed, or the coach is
    halfway through typing" — not "missed". Everything written from this screen
    happened, so it carries the instant and the columns its kind is measured in,
    which is exactly what sets_complete_for_kind demands.

    ONE insert with a list, never a loop of inserts: three straight sets on gym
    wifi would be three round trips, and this screen is already the one the gym
    says hangs. They share a done_at because they share the moment the coach
    wrote them down, which is the only instant this app actually witnessed.
    """
    stamp = datetime.now(timezone.utc).isoformat()
    rows = []
    for offset in range(max(1, int(times))):
        payload: dict[str, Any] = {
            "gym_id": gym_id,
            "block_id": block_id,
            "kind": kind,
            # Consecutive, so the sets read 1..N down the card in the order they
            # were performed rather than sharing one position and sorting by id.
            "position": position + offset,
            "done_at": stamp,
        }
        payload.update(values)
        rows.append(payload)
    db.client().table("sets").insert(rows).execute()


def _soft_delete(gym_id: str, table: str, ids: list[str]) -> int:
    """Stamp deleted_at. There is no DELETE policy in this schema and there will not be.

    Every read on every screen filters `deleted_at is null`, so a stamped row
    leaves the app whole — and comes back whole when the coach presses
    «Αναίρεση», which a real DELETE could not offer. Returns how many rows the
    UPDATE actually reached: an update filtered out by RLS matches nothing and
    still reports success, so the returned representation is the only evidence.
    """
    if not ids:
        return 0
    rows = (
        db.client()
        .table(table)
        .update({"deleted_at": datetime.now(timezone.utc).isoformat()})
        .eq("gym_id", gym_id)
        .in_("id", ids)
        .execute()
        .data
        or []
    )
    return len(rows)


def _restore(gym_id: str, table: str, ids: list[str]) -> int:
    """The other half of a soft delete. Same shape, deleted_at back to null."""
    if not ids:
        return 0
    rows = (
        db.client()
        .table(table)
        .update({"deleted_at": None})
        .eq("gym_id", gym_id)
        .in_("id", ids)
        .execute()
        .data
        or []
    )
    return len(rows)


def _update_session(gym_id: str, session_id: str, values: dict[str, Any]) -> bool:
    """Edit the workout's own row. Returns False when the UPDATE reached nothing.

    Only the columns a coach may correct ever get in here. gym_id, athlete_id
    and logged_by are refused by sessions_guard_immutable() no matter what this
    sends — attribution that can be rewritten is not attribution — and the way
    to say "it was really Μαρία's session" is credited_to, which is visible as a
    change rather than a quiet substitution.
    """
    rows = (
        db.client()
        .table("sessions")
        .update(values)
        .eq("gym_id", gym_id)
        .eq("id", session_id)
        .execute()
        .data
        or []
    )
    return bool(rows)


def _reschedule(session: dict[str, Any], day: date, tz: Any) -> dict[str, Any]:
    """The columns that move a workout to another day, from a date the coach picked.

    started_at and not local_date: local_date is derived by
    sessions_set_local_date() from started_at at the gym's timezone, so writing
    it directly would be overwritten by the trigger on the same statement. The
    time of day is kept, so "Tuesday's 07:00 session" filed on the wrong date
    stays a 07:00 session.

    finished_at moves by the same delta rather than staying put: dragging the
    start past the finish trips sessions_finish_after_start, and a workout that
    lasted an hour still lasted an hour on the day it is being moved to.
    """
    started = fmt.parse_instant(session.get("started_at")) or datetime.now(timezone.utc)
    local = started.astimezone(tz) if tz is not None else started
    moved = local.replace(year=day.year, month=day.month, day=day.day)
    now = datetime.now(timezone.utc)
    if moved.astimezone(timezone.utc) > now:
        # Yesterday's 20:00 workout moved to today at 10:00 in the morning:
        # touch_updated_at() would clamp started_at to now() on the server and
        # the row would say something this function never wrote. Clamping here
        # keeps what is written equal to what the coach will read back.
        moved = now.astimezone(tz) if tz is not None else now
    values: dict[str, Any] = {"started_at": moved.astimezone(timezone.utc).isoformat()}

    finished = fmt.parse_instant(session.get("finished_at"))
    if finished:
        shifted = finished + (moved - local)
        # The same clamp, or sessions_finish_after_start sees a finish before
        # its start once the trigger moves the start.
        values["finished_at"] = min(shifted, max(now, moved)).astimezone(timezone.utc).isoformat()
    return values


def _date_control(gym_id: str, session: dict[str, Any], day: date, today: date) -> None:
    """«📅 Άλλη μέρα»: the workout — and every exercise added to it — goes on the
    day picked, for a session logged late. In the open, under the athlete's
    name, because it is what a late log needs first."""
    session_id = str(session["id"])
    with st.popover("📅 Άλλη μέρα", key=f"log_day_pop_{session_id}"):
        picked = st.date_input(
            "Ημερομηνία προπόνησης",
            value=day,
            # A future day is clamped to now() by the server (see _reschedule).
            max_value=max(today, day),
            format="DD/MM/YYYY",
            key=f"log_day_{session_id}",
        )
        if st.button("Μεταφορά", key=f"log_day_go_{session_id}", type="primary",
                     disabled=not isinstance(picked, date) or picked == day):
            try:
                ok = _update_session(gym_id, session_id, _reschedule(session, picked, gym.zone(gym_id)))
            except Exception as exc:
                ui.notice(_NOTICE, "error", f"Η ημερομηνία δεν άλλαξε: {exc}")
                st.rerun()
            if not ok:
                ui.notice(_NOTICE, "error", "Η ημερομηνία δεν άλλαξε. Δοκίμασε ξανά.")
                st.rerun()
            _clear_workout_caches(gym_id, session_id)
            ui.notice(_NOTICE, "ok", f"Η προπόνηση μεταφέρθηκε στις {fmt.format_day(picked, today)}.")
            st.rerun()


def _save_as_program(gym_id: str, athlete: dict[str, Any], session: dict[str, Any]) -> None:
    """«📋 Ως πρόγραμμα»: this workout, as it stands, becomes a day of the athlete's programme.

    For the owner only, like every programme form: RLS refuses a trainer's
    write regardless (013's RESTRICTIVE policies), so showing them the button
    would be showing them an error.
    """
    if not db.is_owner() or not programs.ready(gym_id):
        return
    session_id = str(session["id"])
    athlete_id = str(athlete["id"])
    try:
        blocks = _blocks(gym_id, session_id)
    except Exception:
        return
    if not blocks:
        return
    with st.popover("📋 Ως πρόγραμμα", key=f"log_prog_save_pop_{session_id}"):
        try:
            own = [p for p in programs.programs(gym_id) if str(p.get("athlete_id") or "") == athlete_id]
        except Exception:
            own = []
        by_id = {str(p["id"]): p for p in own}
        target = st.selectbox(
            "Πού;",
            options=[""] + list(by_id),
            format_func=lambda pid: "Νέο πρόγραμμα" if not pid else
            f"Νέα μέρα στο «{by_id[pid].get('name') or ''}» (Ημέρα {len(by_id[pid].get('days') or []) + 1})",
            key=f"log_prog_save_target_{session_id}",
        )
        name = ""
        if not target:
            name = st.text_input("Όνομα προγράμματος", max_chars=120, key=f"log_prog_save_name_{session_id}",
                                 placeholder=f"π.χ. {athlete.get('full_name') or ''} — Όγκος")
        day_name = st.text_input("Όνομα μέρας (προαιρετικό)", max_chars=60,
                                 value=programs.day_name_of(session),
                                 key=f"log_prog_save_day_{session_id}", placeholder="π.χ. Στήθος — Πλάτη")
        st.caption("Κάθε άσκηση μπαίνει με τα σετ που έγιναν και το καλύτερο σετ ως στόχο.")
        if st.button("Αποθήκευση ως πρόγραμμα", key=f"log_prog_save_go_{session_id}", type="primary"):
            if not target and not (name or "").strip():
                st.error("Γράψε όνομα προγράμματος.")
                return
            try:
                items = programs.items_from_workout(blocks, _sets(gym_id, session_id))
                program_id, label = programs.save_workout(
                    gym_id, athlete_id, items, target or None, name or "", day_name or "")
            except Exception as exc:
                ui.notice(_NOTICE, "error", f"Το πρόγραμμα δεν γράφτηκε: {exc}")
                st.rerun()
            title = str((programs.program_by_id(gym_id, program_id) or {}).get("name") or name)
            ui.notice(_NOTICE, "ok", f"Αποθηκεύτηκε: {label} στο «{title}» ({len(items)} {'άσκηση' if len(items) == 1 else 'ασκήσεις'}).")
            st.rerun()


def _finish_session(gym_id: str, session: dict[str, Any]) -> bool:
    """status -> finished. Returns False when the UPDATE reached no row.

    An UPDATE filtered out by RLS matches zero rows and reports success, so the
    returned representation is the only evidence that anything happened.
    """
    now = datetime.now(timezone.utc)
    started = fmt.parse_instant(session.get("started_at"))
    # sessions_finish_after_start refuses finished_at < started_at, and the two
    # clocks are not the same one.
    finished_at = max(now, started) if started else now
    rows = (
        db.client()
        .table("sessions")
        .update({"status": "finished", "finished_at": finished_at.isoformat()})
        .eq("gym_id", gym_id)
        .eq("id", session["id"])
        .execute()
        .data
        or []
    )
    return bool(rows)


# ---------------------------------------------------------------------------
# Small view helpers
# ---------------------------------------------------------------------------

def _go_to(page_key: str) -> None:
    page = (st.session_state.get("pages") or {}).get(page_key)
    if page is None:
        ui.notice(_NOTICE, "error", "Η σελίδα δεν είναι διαθέσιμη.")
        st.rerun()
    st.switch_page(page)


def _kind_of(
    rows: list[dict[str, Any]], exercise: dict[str, Any] | None, equipment: str = ""
) -> str:
    """What this block is measured in.

    The kind of the sets already in the block wins over the exercise's default:
    once a block holds seconds, a second set of reps under the same heading would
    make the block unreadable and its volume meaningless. Which kind that is, is
    the majority of the live sets and not the first one, so one stray row from a
    stale client cannot decide how every other set in the block renders.

    With no sets yet, the block's tool has a say: a squat done on the body alone
    asks for repetitions and optional added kilos, not "0 κιλά × 12".
    """
    if rows:
        return fmt.dominant_kind(rows)
    default = str((exercise or {}).get("default_set_kind") or "weight_reps")
    return exercises.kind_for_block(default, equipment)


_MEASURES = {"reps": "Επαναλήψεις", "time": "Χρόνος"}


def _target_of(gym_id: str, block: dict[str, Any]) -> dict[str, Any] | None:
    """The programme prescription this block came from, if it came from one."""
    item_id = str(block.get("program_item_id") or "")
    if not item_id:
        return None
    try:
        return programs.items_by_id(gym_id, (item_id,)).get(item_id)
    except Exception:
        return None


def _measured_in(block_id: str, rows: list[dict[str, Any]], kind: str) -> str:
    """The kind the coach chose for this block, while it is still theirs to choose.

    Before the first set an exercise can be counted in repetitions or held for
    a time — an iso hold, a weighted plank. Once a set is in, the block's sets
    decide (see _kind_of): a block of reps with one timed set in it has no
    honest volume. The choice lives in the session, keyed by block, because it
    only has to survive until that first set says it for good.
    """
    if rows or kind == "distance":
        return kind
    chosen = st.session_state.get(f"log_measure_{block_id}")
    if chosen == "time":
        return "duration"
    if chosen == "reps" and kind == "duration":
        return "weight_reps"
    return kind


def _measure_choice(block_id: str, kind: str) -> None:
    """«Επαναλήψεις | Χρόνος», above an empty block's form."""
    key = f"log_measure_{block_id}"
    if key not in st.session_state:
        st.session_state[key] = "time" if kind == "duration" else "reps"
    st.segmented_control(
        "Μέτρηση",
        options=list(_MEASURES),
        format_func=lambda m: _MEASURES[m],
        key=key,
        help="Χρόνος για ισομετρικές: κράτημα με ή χωρίς κιλά.",
    )


def _next_position(rows: list[dict[str, Any]]) -> int:
    highest = -1
    for row in rows:
        value = fmt.integer(row.get("position"))
        if value is not None and value > highest:
            highest = value
    return highest + 1


# ---------------------------------------------------------------------------
# The set form — one round trip per set
# ---------------------------------------------------------------------------

def _repeat_input(block_id: str) -> int:
    """«× σετ» — how many identical sets this one entry stands for.

    Straight sets are the common case in this gym: 3×80×8 is one number typed
    once, not the same two numbers typed three times with a round trip between
    each. It defaults to 1, so a coach who ignores it keeps exactly the old
    behaviour and can still make the next set heavier.

    Capped at _MAX_REPEAT because this multiplies straight into INSERTs, and a
    slipped digit here would be thirty rows to undo one at a time.
    """
    return int(
        st.number_input(
            "× σετ",
            min_value=1,
            max_value=_MAX_REPEAT,
            step=1,
            key=f"log_times_{block_id}",
            help="Πόσες φορές το ίδιο σετ. Άφησέ το 1 για ένα σετ.",
        )
    )


def _note_input(block_id: str) -> str:
    """An optional word about this set. `sets.note` has always existed for it.

    Inside the form, so it costs no extra round trip: it rides along with the
    numbers on the one submit the coach already makes.
    """
    return (
        st.text_input(
            "Σχόλιο (προαιρετικό)",
            key=f"log_setnote_{block_id}",
            # sets.note is CHECK (char_length(note) <= 240): a longer comment
            # had the whole INSERT refused, numbers included, and the form
            # wiped, with a raw constraint message as the only explanation.
            max_chars=240,
            placeholder="π.χ. εύκολο, ή πόνεσε ο ώμος",
        )
        or ""
    ).strip()


def _set_form(
    block_id: str, kind: str, small_bar: bool = False
) -> tuple[dict[str, Any], int] | None:
    """Draw one block's entry form; return (columns to write, how many), or None.

    Everything a trainer touches between sets is inside this form, so typing
    weight and reps and pressing the button is ONE round trip. What the boxes
    start on is _prime_form's: not `value=`, and not `clear_on_submit`, which
    also wiped the kilos of a coach who only forgot the reps.

    κιλά and μέτρα are text boxes, not number boxes, for one reason: a Greek
    trainer types "72,5".
    """
    with st.form(f"log_set_{block_id}"):
        note = _note_input(block_id)

        if kind == "duration":
            # Kilos are optional: a plank is time alone, a farmer's hold or a
            # weighted iso hold is a load held for a time. sets.load_kg has
            # always been allowed on a duration set; nothing asked for it.
            held_text = st.text_input(
                "κιλά (προαιρετικά)",
                placeholder="π.χ. 20",
                key=f"log_durkg_{block_id}",
            )
            minute_col, second_col, times_col, go_col = st.columns(
                [3, 3, 2, 4], vertical_alignment="bottom"
            )
            with minute_col:
                minutes = st.number_input(
                    "λεπτά",
                    min_value=0,
                    max_value=1440,
                    step=1,
                    key=f"log_min_{block_id}",
                )
            with second_col:
                seconds = st.number_input(
                    "δευτερόλεπτα",
                    min_value=0,
                    max_value=59,
                    step=5,
                    key=f"log_sec_{block_id}",
                )
            with times_col:
                times = _repeat_input(block_id)
            with go_col:
                submitted = st.form_submit_button("Καταχώρηση σετ", type="primary")
            if not submitted:
                return None
            total = int(minutes) * 60 + int(seconds)
            if total < 1:
                st.error("Γράψε πόση ώρα κράτησε.")
                return None
            if total > _MAX_SECONDS:
                st.error("Ο χρόνος είναι πολύ μεγάλος.")
                return None
            held: dict[str, Any] = {"seconds": total}
            typed = (held_text or "").strip()
            if typed:
                load = fmt.decimal(typed)
                if load is None or load < 0 or load > _MAX_KG:
                    st.error("Τα κιλά δεν διαβάζονται — π.χ. 12,5.")
                    return None
                if load > 0:
                    held["load_kg"] = round(load, 2)
            held["note"] = note or None
            return held, times

        if kind == "distance":
            meters_col, times_col, go_col = st.columns([4, 2, 4], vertical_alignment="bottom")
            with meters_col:
                meters_text = st.text_input(
                    "μέτρα",
                    placeholder="2000",
                    key=f"log_m_{block_id}",
                )
            with times_col:
                times = _repeat_input(block_id)
            with go_col:
                submitted = st.form_submit_button("Καταχώρηση σετ", type="primary")
            if not submitted:
                return None
            meters = fmt.decimal(meters_text)
            if meters is None or meters <= 0:
                st.error("Γράψε την απόσταση σε μέτρα — π.χ. 2000.")
                return None
            if meters > _MAX_METERS:
                st.error("Η απόσταση είναι πολύ μεγάλη.")
                return None
            return {"meters": round(meters, 2), "note": note or None}, times

        if kind == "bodyweight":
            reps_col, extra_col, times_col, go_col = st.columns(
                [3, 3, 2, 4], vertical_alignment="bottom"
            )
            with reps_col:
                reps = st.number_input(
                    "επαναλήψεις",
                    min_value=0,
                    max_value=1000,
                    step=1,
                    key=f"log_bwreps_{block_id}",
                )
            with extra_col:
                extra_text = st.text_input(
                    "επιπλέον κιλά",
                    placeholder="0",
                    key=f"log_bwkg_{block_id}",
                )
            with times_col:
                times = _repeat_input(block_id)
            with go_col:
                submitted = st.form_submit_button("Καταχώρηση σετ", type="primary")
            if not submitted:
                return None
            if int(reps) < 1:
                st.error("Γράψε τουλάχιστον μία επανάληψη.")
                return None
            values: dict[str, Any] = {"reps": int(reps)}
            typed = (extra_text or "").strip()
            if typed:
                extra = fmt.decimal(typed)
                if extra is None or extra < 0 or extra > _MAX_KG:
                    st.error("Τα επιπλέον κιλά δεν διαβάζονται — π.χ. 12,5.")
                    return None
                values["load_kg"] = round(extra, 2)
            values["note"] = note or None
            return values, times

        # weight_reps, and anything unknown falls back to it: it is the only kind
        # whose two columns are legible for every exercise in the catalogue.
        kg_col, reps_col, times_col, go_col = st.columns(
            [3, 3, 2, 4], vertical_alignment="bottom"
        )
        with kg_col:
            load_text = st.text_input(
                "κιλά δίσκων" if small_bar else "κιλά",
                placeholder="72,5",
                key=f"log_kg_{block_id}",
            )
        with reps_col:
            reps = st.number_input(
                "επαναλήψεις",
                min_value=0,
                max_value=1000,
                step=1,
                key=f"log_reps_{block_id}",
            )
        with times_col:
            times = _repeat_input(block_id)
        with go_col:
            submitted = st.form_submit_button("Καταχώρηση σετ", type="primary")
        if not submitted:
            return None
        load = fmt.decimal(load_text)
        if load is None:
            st.error("Γράψε τα κιλά — π.χ. 72,5.")
            return None
        if load < 0 or load > _MAX_KG:
            st.error("Τα κιλά δεν διαβάζονται — π.χ. 72,5.")
            return None
        if int(reps) < 1:
            st.error("Γράψε τουλάχιστον μία επανάληψη.")
            return None
        return {"load_kg": round(load, 2), "reps": int(reps), "note": note or None}, times


# ---------------------------------------------------------------------------
# The blocks
# ---------------------------------------------------------------------------

def _last_time_line(
    entry: dict[str, Any] | None,
    names: dict[str, str],
    today: date,
) -> str:
    """"Τελευταία φορά: 80×8 · 12 Αυγ · Μαρία".

    Never the bare number. "80×8" on its own is worse than nothing here, because
    the coach loads a bar with it without knowing whether it was last month or
    last year, or who was standing there when it happened.
    """
    if not entry:
        return "Πρώτη φορά σε αυτή την άσκηση\\."
    # The whole of that day, not only its best set: «60×12, 65×10, 70×8» is
    # the programme the coach is repeating or building on. In bold, because it
    # is the number they load the bar with.
    performed = recap.sets_summary(entry.get("sets") or []) or fmt.format_set(entry["set"], entry["kind"])
    when = fmt.format_day(entry["day"], today) if entry.get("day") else fmt.EMPTY
    who = fmt.author_of(names, entry.get("author"))
    line = f"Τελευταία φορά: **{fmt.md(performed)}** · {fmt.md(when)} · {fmt.md(who)}"
    same = entry.get("same_load") or {}
    workouts = int(same.get("workouts") or 0)
    if workouts >= 2:
        # A stall the coach should see before loading the same bar again.
        stall = fmt.md(f"({workouts} προπονήσεις στα {fmt.format_weight(same['kg'])} kg)")
        # Long enough on the same bar to be a decision, not a coincidence: red,
        # so it is seen before the bar is loaded again.
        line += f" :red-background[⚠ {stall}]" if workouts >= _STALL_WORKOUTS else " " + stall
    for before in entry.get("previous") or []:
        done = recap.sets_summary(before.get("sets") or []) or fmt.format_set(before["set"], before["kind"])
        day = fmt.format_day(before["day"], today) if before.get("day") else fmt.EMPTY
        # Two spaces and a newline: a Markdown line break, one workout a line.
        line += f"  \nΠριν: {fmt.md(done)} · {fmt.md(day)} · {fmt.md(fmt.author_of(names, before.get('author')))}"
    return line


def _is_double_tap(signature: tuple[Any, ...]) -> bool:
    """Has this exact set just been written from this exact form?

    Stamps the signature either way, so the caller can go ahead when it returns
    False. The window is short enough that logging 80×8 twice on purpose — which
    means typing it again, or using «× σετ» — is never mistaken for a stutter.
    """
    now = time.monotonic()
    last = st.session_state.get(_LAST_WRITE_KEY)
    st.session_state[_LAST_WRITE_KEY] = (signature, now)
    if not last:
        return False
    try:
        previous, when = last
    except (TypeError, ValueError):
        return False
    return previous == signature and (now - when) < _DOUBLE_TAP_S


def _set_line(
    row: dict[str, Any],
    kind: str,
    names: dict[str, str],
    session_author: Any,
) -> str:
    """One logged set, as a sentence. Never the bare number."""
    line = fmt.format_set(row, kind)
    # The 07:00 coach finishing what the 06:00 coach started is the product, not
    # an edge case — so a set typed by someone other than the session's author
    # says whose hand it was.
    author = row.get("created_by")
    if author and str(author) != str(session_author or ""):
        line = f"{line} · {fmt.md(fmt.author_of(names, author))}"
    note = (row.get("note") or "").strip()
    if note:
        line = f"{line} — {fmt.md(note)}"
    return line


_ACTIVE = "log_active"
_AUTO_RESUMED = "log_auto_resumed"
# Stored instead of a block id right after an exercise is added: the new block
# has no id on this side until the next read, and it is always the last one.
_NEWEST = "__newest__"


def _active_choice(session_id: str) -> str | None:
    """Which exercise the coach is on in this workout: a block id, _NEWEST, "" for
    none open, or None when they have not said (the screen then guesses)."""
    chosen = st.session_state.get(_ACTIVE)
    if isinstance(chosen, dict) and session_id in chosen:
        return str(chosen[session_id])
    return None


def _set_active(session_id: str, block_id: str) -> None:
    """One exercise open at a time: opening, adding or logging into one puts the
    others away, so the one being worked on is the only form on the screen."""
    chosen = st.session_state.get(_ACTIVE)
    if not isinstance(chosen, dict):
        chosen = {}
    chosen[session_id] = block_id
    st.session_state[_ACTIVE] = chosen


def _update_block(gym_id: str, block_id: str, values: dict[str, Any]) -> int:
    rows = (
        db.client()
        .table("blocks")
        .update(values)
        .eq("gym_id", gym_id)
        .eq("id", block_id)
        .execute()
        .data
        or []
    )
    return len(rows)


def _block_change(
    gym_id: str,
    session_id: str,
    block: dict[str, Any],
    exercise: dict[str, Any] | None,
    rows: list[dict[str, Any]],
    kind: str,
) -> None:
    """Correct an exercise already in the workout: which movement, on which όργανο, for which group.

    The case it exists for: a day loaded from an old workout, done today on
    dumbbells instead of the bar. Removing the block and adding it again lost
    the old day's numbers; this keeps the block, its sets and their author.

    The tool list is the exercise's own (011), with «Μικρή μπάρα» beside «Μπάρα»
    once 013 has run — the same list the picker offers. An exercise that offers
    a choice gets nothing preselected when it is new here, exactly as when it is
    added: 40 kg of dumbbells must never be saved as 40 kg on the bar by default.

    The sets stay. They are only refused a movement measured another way:
    eight reps of bench press do not become eight seconds of plank.
    """
    block_id = str(block["id"])
    current_id = str(block.get("exercise_id") or "")
    current_tool = str(block.get("equipment") or "")
    try:
        choices = list(_pickable_rows(gym_id))
    except Exception as exc:
        st.caption(f"Ο κατάλογος δεν φορτώθηκε: {exc}")
        return
    if exercise is not None and all(str(r["id"]) != current_id for r in choices):
        # A retired or merged exercise still names this block; keep it selectable.
        choices.insert(0, exercise)
    choices.sort(key=lambda r: fmt.fold(fmt.exercise_name(r)))
    by_id = {str(r["id"]): r for r in choices}
    ids = list(by_id)

    st.markdown("**Αλλαγή άσκησης**")
    chosen_id = st.selectbox(
        "Άσκηση",
        options=ids,
        index=ids.index(current_id) if current_id in ids else None,
        format_func=lambda i: fmt.exercise_name(by_id.get(i)),
        key=f"log_chg_ex_{block_id}",
    )
    chosen = by_id.get(str(chosen_id or ""))
    same_exercise = str(chosen_id or "") == current_id

    tools = exercises.offered_tools(gym_id, chosen)
    labels = exercises.tool_labels(gym_id)
    tool: str = ""
    if len(tools) > 1:
        known = exercises.implement_of(chosen, current_tool if same_exercise else "")
        default = tools.index(known) if known in tools else (None if exercises.is_choice(chosen) else 0)
        # The exercise is in the key: a new movement asks its own question afresh.
        picked = st.radio(
            "Όργανο",
            options=tools,
            index=default,
            format_func=lambda key: labels.get(key) or exercises.EQUIPMENT_LABELS.get(key, key),
            horizontal=True,
            key=f"log_chg_tool_{block_id}_{chosen_id}",
        )
        tool = str(picked or "")
    elif tools:
        tool = tools[0]
        st.caption(f"Όργανο: {labels.get(tool) or exercises.EQUIPMENT_LABELS.get(tool, tool)}")

    group: str | None = None
    if block_columns.ready(gym_id) and chosen is not None:
        filed = _exercise_groups(gym_id, str(chosen["id"]))
        if len(filed) > 1:
            group_ids = [g for g, _ in filed]
            names = dict(filed)
            current_group = str(block.get("muscle_group_id") or "")
            group = st.selectbox(
                "Μετράει για",
                options=group_ids,
                index=group_ids.index(current_group) if same_exercise and current_group in group_ids else 0,
                format_func=lambda g: names.get(g, g),
                key=f"log_chg_group_{block_id}_{chosen_id}",
            )

    if not st.button("Αποθήκευση αλλαγής", key=f"log_chg_save_{block_id}"):
        return
    if chosen is None:
        ui.notice(_NOTICE, "error", "Διάλεξε άσκηση.")
        st.rerun()
    if len(tools) > 1 and not tool:
        ui.notice(_NOTICE, "error", "Διάλεξε όργανο: η άσκηση γίνεται με περισσότερα από ένα.")
        st.rerun()
    if rows and not same_exercise:
        new_kind = _kind_of([], chosen, tool)
        if new_kind != kind:
            ui.notice(
                _NOTICE,
                "error",
                f"Τα σετ είναι σε {_KIND_LABELS.get(kind, kind)} και η «{fmt.exercise_name(chosen)}» "
                f"μετριέται σε {_KIND_LABELS.get(new_kind, new_kind)}. Διάλεξε άσκηση που μετριέται το ίδιο.",
            )
            st.rerun()

    values: dict[str, Any] = {"exercise_id": str(chosen["id"]), "equipment": tool or None}
    if group is not None:
        values["muscle_group_id"] = group
    elif block_columns.ready(gym_id) and not same_exercise:
        # The old exercise's group means nothing for the new one.
        values["muscle_group_id"] = None
    try:
        touched = _update_block(gym_id, block_id, values)
    except Exception as exc:
        ui.notice(_NOTICE, "error", f"Η αλλαγή δεν αποθηκεύτηκε: {exc}")
        st.rerun()
    if not touched:
        ui.notice(_NOTICE, "error", "Η αλλαγή δεν αποθηκεύτηκε. Δοκίμασε ξανά.")
        st.rerun()
    if not same_exercise or tool != exercises.implement_of(exercise, current_tool):
        # The old day's numbers were for the old movement or tool: 20 kg dumbbells are not
        # a starting point for the bar. The block keeps its sets; the boxes stop being primed.
        st.session_state.pop(_LOADED + block_id, None)
    _clear_workout_caches(gym_id, session_id)
    ui.notice(_NOTICE, "ok", f"Αλλαγή: {_labelled(chosen, tool)}")
    st.rerun()


def _save_block_note(gym_id: str, block_id: str, note: str) -> int:
    rows = (
        db.client()
        .table("blocks")
        .update({"note": note or None})
        .eq("gym_id", gym_id)
        .eq("id", block_id)
        .execute()
        .data
        or []
    )
    return len(rows)


def _block_note_form(gym_id: str, session_id: str, block_id: str, current: str) -> None:
    """A comment about this exercise, in this workout, today.

    On the block and not on the exercise: «πονάει ο ώμος, πήγαμε ελαφρύ» is true
    of today, and written on the exercise it would follow the movement into
    every athlete's sheet forever.
    """
    with st.form(f"log_block_note_{block_id}"):
        text = st.text_area(
            "Σχόλιο για την άσκηση",
            value=current,
            max_chars=2000,
            placeholder="π.χ. πονούσε ο ώμος, πήγαμε ελαφρύ",
        )
        saved = st.form_submit_button("Αποθήκευση σχολίου")

    if not saved:
        return
    try:
        touched = _save_block_note(gym_id, block_id, (text or "").strip())
    except Exception as exc:
        ui.notice(_NOTICE, "error", f"Το σχόλιο δεν αποθηκεύτηκε: {exc}")
        st.rerun()
    if not touched:
        ui.notice(_NOTICE, "error", "Το σχόλιο δεν αποθηκεύτηκε. Δοκίμασε ξανά.")
        st.rerun()
    _clear_workout_caches(gym_id, session_id)
    ui.notice(_NOTICE, "ok", "Το σχόλιο αποθηκεύτηκε.")
    st.rerun()


def _block_edit(
    gym_id: str,
    session_id: str,
    athlete_id: str,
    block_id: str,
    exercise: dict[str, Any] | None,
    rows: list[dict[str, Any]],
    kind: str,
    names: dict[str, str],
    session_author: Any,
    block_note: str = "",
    label: str = "",
    block: dict[str, Any] | None = None,
) -> None:
    """Change the exercise or its όργανο, take a set back, write on it, or take it out.

    Behind a closed expander and not beside «Καταχώρηση σετ», which is the
    button the same thumb is aiming at forty times an hour. Nothing here asks
    "σίγουρα;" — every one of these is a stamped deleted_at with «Αναίρεση»
    waiting at the top of the screen.
    """
    # A button and a session_state flag, not an expander: this panel now lives
    # inside the block's own expander, and Streamlit refuses to nest one in
    # another.
    open_key = f"log_fix_open_{block_id}"
    if st.button(
        "Κλείσιμο" if st.session_state.get(open_key) else "Αλλαγή / σχόλιο / αφαίρεση",
        key=f"log_fix_{block_id}",
    ):
        st.session_state[open_key] = not st.session_state.get(open_key)
        st.rerun()

    if st.session_state.get(open_key):
        if block is not None:
            _block_change(gym_id, session_id, block, exercise, rows, kind)
            st.divider()
        _block_note_form(gym_id, session_id, block_id, block_note)
        if rows:
            st.divider()
        st.caption(
            "Η αφαίρεση της άσκησης παίρνει μαζί και τα σετ της."
            if rows
            else "Η άσκηση δεν έχει σετ ακόμα."
        )
        if st.button("Αφαίρεση άσκησης", key=f"log_del_block_{block_id}"):
            set_ids = [str(row["id"]) for row in rows]
            _remove_block(gym_id, session_id, athlete_id, block_id, set_ids, label)
            st.rerun()


def _set_rows(
    gym_id: str,
    session_id: str,
    athlete_id: str,
    rows: list[dict[str, Any]],
    kind: str,
    names: dict[str, str],
    session_author: Any,
) -> None:
    """Each logged set on its own row, with ✏️ and ✕ beside it.

    Right on the set, not behind a correction panel: the coach asked to fix
    «60×12» where they read it. ✕ is a stamped deleted_at with «Αναίρεση»
    waiting at the top, so it asks nothing.
    """
    for number, row in enumerate(rows, 1):
        set_id = str(row["id"])
        line = st.container(horizontal=True, vertical_alignment="center", wrap=False, gap="large")
        line.markdown(f"{number}. {_set_line(row, kind, names, session_author)}", width="stretch")
        editing_key = f"log_edit_open_{set_id}"
        if line.button("✏️", key=f"log_edit_set_btn_{set_id}", width=44):
            st.session_state[editing_key] = not st.session_state.get(editing_key)
            st.rerun()
        if line.button("✕", key=f"log_del_set_{set_id}", width=44):
            try:
                removed = _soft_delete(gym_id, "sets", [set_id])
            except Exception as exc:
                ui.notice(_NOTICE, "error", f"Το σετ δεν διαγράφηκε: {exc}")
                st.rerun()
            if not removed:
                ui.notice(_NOTICE, "error", "Το σετ δεν διαγράφηκε. Δοκίμασε ξανά.")
                st.rerun()
            _clear_workout_caches(gym_id, session_id)
            ui.undoable(
                _NOTICE,
                f"Διαγράφηκε: {fmt.format_set(row, kind)}",
                {"table": "sets", "ids": [set_id], "session_id": session_id},
                scope=athlete_id,
            )
            st.rerun()
        if st.session_state.get(editing_key):
            _edit_set_form(gym_id, session_id, row, kind)


def _update_set(gym_id: str, set_id: str, values: dict[str, Any]) -> int:
    rows = (
        db.client()
        .table("sets")
        .update(values)
        .eq("gym_id", gym_id)
        .eq("id", set_id)
        .execute()
        .data
        or []
    )
    return len(rows)


def _edit_set_form(gym_id: str, session_id: str, row: dict[str, Any], kind: str) -> None:
    """Change a set where it stands: «60×12» was 62,5×10, without deleting it.

    The same rules as the entry form — a comma is a decimal point, nothing past
    the sane limits — and the set keeps its place, its time and its author.
    """
    set_id = str(row["id"])
    with st.form(f"log_edit_set_{set_id}"):
        values: dict[str, Any] = {}
        problem = ""
        if kind == "duration":
            before = fmt.integer(row.get("seconds")) or 0
            minutes = st.number_input("λεπτά", min_value=0, max_value=1440, step=1,
                                      value=before // 60, key=f"log_edit_min_{set_id}")
            seconds = st.number_input("δευτερόλεπτα", min_value=0, max_value=59, step=5,
                                      value=before % 60, key=f"log_edit_sec_{set_id}")
            held = st.text_input("κιλά (προαιρετικά)", value=fmt.weight_input_default(row.get("load_kg")),
                                 key=f"log_edit_durkg_{set_id}")
            total = int(minutes) * 60 + int(seconds)
            typed = (held or "").strip()
            load = fmt.decimal(typed) if typed else None
            if not 1 <= total <= _MAX_SECONDS:
                problem = "Γράψε πόση ώρα κράτησε."
            elif typed and (load is None or load < 0 or load > _MAX_KG):
                problem = "Τα κιλά δεν διαβάζονται — π.χ. 12,5."
            values["seconds"] = total
            values["load_kg"] = round(load, 2) if load else None
        elif kind == "distance":
            text = st.text_input("μέτρα", value=fmt.weight_input_default(row.get("meters")),
                                 key=f"log_edit_m_{set_id}")
            meters = fmt.decimal(text)
            if meters is None or not 0 < meters <= _MAX_METERS:
                problem = "Γράψε την απόσταση σε μέτρα — π.χ. 2000."
            else:
                values["meters"] = round(meters, 2)
        else:
            label = "επιπλέον κιλά" if kind == "bodyweight" else "κιλά"
            text = st.text_input(label, value=fmt.weight_input_default(row.get("load_kg")),
                                 key=f"log_edit_kg_{set_id}")
            reps = st.number_input("επαναλήψεις", min_value=0, max_value=1000, step=1,
                                   value=fmt.integer(row.get("reps")) or 0, key=f"log_edit_reps_{set_id}")
            typed = (text or "").strip()
            load = fmt.decimal(typed) if typed else None
            if typed and (load is None or load < 0 or load > _MAX_KG):
                problem = "Τα κιλά δεν διαβάζονται — π.χ. 72,5."
            elif kind != "bodyweight" and load is None:
                problem = "Γράψε τα κιλά — π.χ. 72,5."
            elif int(reps) < 1:
                problem = "Γράψε τουλάχιστον μία επανάληψη."
            values["reps"] = int(reps)
            values["load_kg"] = None if load is None else round(load, 2)
        note = st.text_input("Σχόλιο", value=str(row.get("note") or ""), max_chars=500,
                             key=f"log_edit_note_{set_id}")
        values["note"] = (note or "").strip() or None
        saved = st.form_submit_button("Αποθήκευση αλλαγής", type="primary")

    if not saved:
        return
    if problem:
        st.error(problem)
        return
    try:
        touched = _update_set(gym_id, set_id, values)
    except Exception as exc:
        st.error("Το σετ δεν άλλαξε.")
        st.caption(str(exc))
        return
    if not touched:
        st.error("Το σετ δεν άλλαξε. Δοκίμασε ξανά.")
        return
    st.session_state.pop(f"log_edit_open_{set_id}", None)
    _clear_workout_caches(gym_id, session_id)
    ui.notice(_NOTICE, "ok", f"Άλλαξε σε {fmt.format_set(dict(row, **values), kind)}.")
    st.rerun()


def _remove_block(
    gym_id: str,
    session_id: str,
    athlete_id: str,
    block_id: str,
    set_ids: list[str],
    label: str,
) -> None:
    """Take the exercise out of the workout with its sets, or leave both alone.

    Two round trips — two transactions — and the sets go first: a block hidden
    with its sets still live would leave rows no screen can reach and no coach
    can undo, because every path to a set goes through its block. The other
    order of failure is the one this function is careful about: sets stamped,
    then the block UPDATE dies on the gym wifi or is refused. The sets used to
    stay hidden with no undo anywhere in the app, and the block sat on the
    screen saying «Κανένα σετ ακόμα». So a failed second half puts the sets
    back — and when even THAT cannot reach the server, the coach gets the
    «Αναίρεση» button for them, which retries once the connection returns.
    """
    hidden = 0
    removed = 0
    failure = ""
    try:
        hidden = _soft_delete(gym_id, "sets", set_ids)
        removed = _soft_delete(gym_id, "blocks", [block_id])
    except Exception as exc:
        failure = f"Η άσκηση δεν αφαιρέθηκε: {exc}"
    if removed:
        _clear_workout_caches(gym_id, session_id)
        _forget_recent(gym_id, athlete_id)
        ui.undoable(
            _NOTICE,
            f"Αφαιρέθηκε: {label}",
            # Both halves travel together, so «Αναίρεση» puts the exercise
            # back with the sets it had rather than as an empty heading.
            {"table": "blocks", "ids": [block_id], "sets": set_ids, "session_id": session_id},
            scope=athlete_id,
        )
        return

    failure = failure or "Η άσκηση δεν αφαιρέθηκε. Δοκίμασε ξανά."
    if not hidden:
        ui.notice(_NOTICE, "error", failure)
        return
    try:
        put_back = _restore(gym_id, "sets", set_ids)
    except Exception:
        put_back = 0
    _clear_workout_caches(gym_id, session_id)
    if put_back >= hidden:
        ui.notice(_NOTICE, "error", failure)
        return
    # A notice and an undo offer cannot share the screen (each supersedes the
    # other by design), so the offer carries the explanation.
    ui.undoable(
        _NOTICE,
        f"{failure} Τα σετ της κρύφτηκαν — πάτα «Αναίρεση» για να επανέλθουν.",
        {"table": "sets", "ids": set_ids, "session_id": session_id},
        scope=athlete_id,
    )


def _block_card(
    gym_id: str,
    session_id: str,
    athlete_id: str,
    block: dict[str, Any],
    exercise: dict[str, Any] | None,
    rows: list[dict[str, Any]],
    last: dict[str, Any] | None,
    names: dict[str, str],
    session_author: Any,
    today: date,
    newest: bool = True,
    following: str = "",
    card_key: str = "log_active_card",
) -> None:
    block_id = str(block["id"])

    if exercise is None and not rows:
        # Nothing on this screen may guess a kind. An unresolved exercise
        # defaulted to weight_reps writes twenty treadmill minutes as reps at
        # zero kilos; sets_complete_for_kind is satisfied by that row and no
        # later reader can tell it apart from a real one.
        with st.container(border=True):
            st.warning("Η άσκηση δεν φορτώθηκε.")
            st.caption(
                "Δεν ξέρουμε σε τι μετριέται, οπότε δεν μπορεί να καταχωρηθεί σετ ακόμα."
            )
            if st.button("Δοκίμασε ξανά", key=f"log_reload_{block_id}"):
                _catalogue.clear()
                _exercise.clear()
                st.rerun()
        return

    target = _target_of(gym_id, block)
    kind = _kind_of(rows, exercise, str(block.get("equipment") or ""))
    if not rows and target and target.get("seconds"):
        kind = "duration"
    kind = _measured_in(block_id, rows, kind)

    # With the όργανο, exactly as the picker offered it. Reading back «Πιέσεις
    # Στήθους · 40×10» without knowing it was dumbbells is how a coach loads
    # 40 kg on a barbell for an athlete who pressed two 20s.
    #
    # The heading carries the sets too, so a folded exercise still says what was
    # done on it — a collapsed card that reads only "Πιέσεις Στήθους" costs a
    # tap to learn what the coach folded it away knowing.
    label = _labelled(exercise, str(block.get("equipment") or ""))
    heading = label
    if rows:
        heading += f" · {len(rows)} σετ · {fmt.format_set(fmt.top_set(rows, kind) or rows[-1], kind)}"

    # A bordered container and a fold button of our own, not st.expander: an
    # expander never tells the script whether it is open, so the coach's choice
    # could not be remembered — and it would forbid the correction panel from
    # living inside it.
    open_now = newest
    # The open card is the one being logged: marked in orange (_ACTIVE_CSS) so
    # it is found at a glance between sets, every other card a single line.
    with st.container(border=True, key=card_key if open_now else None):
        title_col, fold_col = st.columns([5, 1], vertical_alignment="center")
        title_col.markdown(f"{'### ' if open_now else '**'}{fmt.md(heading)}{'' if open_now else '**'}")
        # No help=: on a touch screen the tooltip stays after the tap, over the
        # card above.
        fold_col.button(
            "▾" if open_now else "▸",
            key=f"log_fold_{block_id}",
            on_click=_set_active,
            args=(session_id, "" if open_now else block_id),
        )

        if not open_now:
            return

        st.markdown(_last_time_line(last, names, today))
        if target:
            st.markdown(f"Στόχος: **{fmt.md(programs.target_text(target))}**")
        loaded = _loaded_of(block_id)
        if loaded and loaded.get("sets"):
            st.markdown(f"Από {fmt.md(str(loaded.get('day') or ''))}: "
                        f"**{fmt.md(recap.sets_summary([dict(r, done_at='x', id=str(n), position=n) for n, r in enumerate(loaded['sets'])]))}**")

        note = (block.get("note") or "").strip()
        if note:
            st.info(fmt.md(note))

        if rows:
            _set_rows(gym_id, session_id, athlete_id, rows, kind, names, session_author)
            # On to the next exercise on the sheet, if there is one.
            st.button("✓ Τέλος άσκησης", key=f"log_done_{block_id}",
                      on_click=_set_active, args=(session_id, following))
        else:
            st.caption(f"Κανένα σετ ακόμα · {_KIND_LABELS.get(kind, kind)}")
            if kind != "distance":
                _measure_choice(block_id, kind)

        _block_edit(
            gym_id, session_id, athlete_id, block_id, exercise, rows, kind, names,
            session_author, str(block.get("note") or ""), label, block,
        )

        # The first set starts on the prescription; every one after it on the
        # set before, as always.
        # On the small bar the coach counts the plates, not the bar.
        # A block loaded from an old day starts each set on that day's set of
        # the same number, while the old day still has one.
        old_sets = (loaded or {}).get("sets") or []
        start = old_sets[len(rows)] if len(rows) < len(old_sets) else (rows[-1] if rows else target)
        _prime_form(block_id, len(rows), kind, start or {})
        entry = _set_form(block_id, kind,
                          small_bar=str(block.get("equipment") or "") == "small_barbell")
        if entry is None:
            return
        values, times = entry

        # The note is left out on purpose: retyping the same numbers with a
        # different comment is still the same set arriving twice.
        signature = (
            block_id, kind, times,
            tuple(sorted((k, v) for k, v in values.items() if k != "note")),
        )
        if _is_double_tap(signature):
            ui.notice(_NOTICE, "ok", "Το σετ είχε ήδη καταχωρηθεί.")
            st.rerun()

        try:
            with st.spinner("Καταχώρηση…"):
                _add_set(gym_id, block_id, kind, _next_position(rows), values, times)
        except Exception as exc:
            st.session_state.pop(_LAST_WRITE_KEY, None)
            st.error("Το σετ δεν καταχωρήθηκε.")
            st.caption(str(exc))
            return

        _clear_workout_caches(gym_id, session_id)
        _set_active(session_id, block_id)
        written = fmt.format_set(values, kind)
        ui.notice(
            _NOTICE,
            "ok",
            f"{fmt.exercise_name(exercise)} · {written}"
            + (f" × {times} σετ" if times > 1 else ""),
        )
        st.rerun()


def _picker(
    gym_id: str,
    session_id: str,
    athlete_id: str,
    next_position: int,
    on_screen: set[str],
) -> None:
    """Three lists, in the order a coach describes a movement: ομάδα, άσκηση, τρόπος.

    The gym asked for exactly this shape, and it is also the shape the data has:
    the same movement on two implements is two rows of `exercises` sharing a
    name_el, so «Πιέσεις Στήθους» belongs in the second list once and its
    barbell/dumbbell/Smith variants belong in a third.

    Two rules the third list follows, and they are not the same rule:

      * one variant — it is selected, and shown anyway. The coach spends no
        thought on it and still reads which όργανο is going on the sheet.
      * more than one — NOTHING is selected, and «Προσθήκη» refuses until the
        coach picks. Preselecting the first would put 40 kg of dumbbells on the
        sheet as 80 kg of barbell the first time somebody moved fast, and the
        whole reason equipment lives on the exercise is that those two numbers
        must never be read as each other's.

    Above them all, the exercises of this athlete's last workouts stay one tap
    each: the lists are for finding something new, not for repeating a
    programme.
    """
    # Open by default while the workout is empty. A new workout has exactly one
    # thing to do next, and the three lists that do it were behind a shut panel
    # the gym never opened — they reported having no drop-downs at all.
    with st.expander("Προσθήκη άσκησης", expanded=not on_screen):
        try:
            grouped = _grouped_exercises(gym_id)
            rows = _pickable_rows(gym_id)
        except Exception as exc:
            st.error("Ο κατάλογος ασκήσεων δεν φορτώθηκε.")
            st.caption(str(exc))
            return

        if not rows:
            st.info("Δεν υπάρχουν διαθέσιμες ασκήσεις.")
            return

        by_id = {str(row["id"]): row for row in rows}

        # Before the set: one exercise, or two back to back as one set. Only
        # once 012 has a place to keep the pair.
        if block_columns.ready(gym_id):
            mode = st.radio(
                "Τι προσθέτεις;",
                options=["single", "superset"],
                format_func=lambda m: "Σετ" if m == "single" else "Super set (2 ασκήσεις)",
                horizontal=True,
                key="log_mode",
            )
            if mode == "superset":
                _superset_picker(gym_id, session_id, athlete_id, next_position, rows, by_id)
                return

        _repeat_buttons(gym_id, session_id, athlete_id, next_position, by_id, on_screen)

        # --- 1. μυϊκή ομάδα ------------------------------------------------
        # «Όλες» first and selected by default, because the second list is
        # typeable: a coach who knows the name should not have to answer where
        # it is filed before they can search for it.
        names_in = {i: {fmt.exercise_name(r) for r in grouped[i][2]} for i in range(len(grouped))}
        primary_index = _primary_index(gym_id, grouped, rows)
        group_index = int(
            st.selectbox(
                "Μυϊκή ομάδα",
                [-1] + list(range(len(grouped))),
                format_func=lambda index: (
                    "Όλες οι ασκήσεις"
                    if index < 0
                    else f"{grouped[index][0]} ({len(grouped[index][2])})"
                ),
                key="log_group",
                on_change=_carry_name,
                args=(int(st.session_state.get("log_group", -1)), names_in),
            )
        )
        if group_index < 0:
            group_label, group_id, members = "", None, rows
        else:
            group_label, group_id, members = grouped[group_index]

        # --- 2. άσκηση, by name, each name once -----------------------------
        by_name: dict[str, list[dict[str, Any]]] = {}
        for row in sorted(members, key=lambda row: fmt.fold(fmt.exercise_name(row))):
            by_name.setdefault(fmt.exercise_name(row), []).append(row)

        # The group index is IN the key, so changing the group builds a new
        # widget with nothing selected instead of leaving a name from the
        # previous group on screen under a heading it does not belong to.
        name = st.selectbox(
            "Άσκηση",
            options=list(by_name),
            index=None,
            placeholder="Γράψε ή διάλεξε — π.χ. pull",
            key=f"log_name_{group_index}",
            help="Γράφοντας φιλτράρει: «pull» φέρνει το Pull-Up χωρίς να ψάξεις ομάδα.",
            # Chosen from «Όλες», the exercise puts its own primary group in
            # the list above — the group is then said once, up there, and
            # changing it there keeps the exercise.
            on_change=_set_group_from_name if group_index < 0 else None,
            args=(primary_index,) if group_index < 0 else None,
        )

        # Always drawn, even with nothing chosen above it. The gym asked for three
        # drop-downs and got two plus one that appeared later, which from their
        # side is two — they said so, holding the screen. A list that is on
        # screen and waiting says what the next step is; a list that is absent
        # says the feature was never built.
        _ways_and_add(
            gym_id, session_id, athlete_id, next_position, by_id, group_index,
            name or "", by_name.get(name or "", []), group_id,
        )

        if group_id:
            _new_exercise(gym_id, session_id, athlete_id, next_position, group_id, group_label)
        else:
            st.divider()
            st.caption("Δεν τη βρίσκεις; Διάλεξε μυϊκή ομάδα από πάνω για να την προσθέσεις.")


def _primary_index(
    gym_id: str, grouped: list[tuple[str, str | None, list[dict[str, Any]]]], rows: list[dict[str, Any]]
) -> dict[str, int]:
    """Exercise name -> the index in `grouped` of its primary muscle group."""
    index_of = {str(group_id): i for i, (_, group_id, _) in enumerate(grouped) if group_id}
    out: dict[str, int] = {}
    for row in rows:
        name = fmt.exercise_name(row)
        if name in out:
            continue
        filed = _exercise_groups(gym_id, str(row["id"]))
        for group_id, _ in filed:
            if group_id in index_of:
                out[name] = index_of[group_id]
                break
    return out


def _set_group_from_name(primary_index: dict[str, int]) -> None:
    name = st.session_state.get("log_name_-1")
    index = primary_index.get(name or "")
    if index is None:
        return
    st.session_state["log_group"] = index
    st.session_state[f"log_name_{index}"] = name


def _carry_name(before: int, names_in: dict[int, set[str]]) -> None:
    """A change of group keeps the exercise when the new group has it too."""
    name = st.session_state.get(f"log_name_{before}")
    after = int(st.session_state.get("log_group", -1))
    if name and (after < 0 or name in names_in.get(after, set())):
        st.session_state[f"log_name_{after}"] = name


def _ways_and_add(
    gym_id: str,
    session_id: str,
    athlete_id: str,
    next_position: int,
    by_id: dict[str, dict[str, Any]],
    group_index: int,
    name: str,
    variants: list[dict[str, Any]],
    group_id: str | None = None,
) -> None:
    """The third list — «Τρόπος άσκησης» — and the button that commits all three.

    What it offers is the exercise's own answer to "what can this be done with"
    (exercises.options_of), which is the gym's list read literally:

      one tool    «Cable Lateral Raise» is the cable. It is selected the moment
                  the exercise is, and locked, because the name already said it.
      several     «Bench Press» is a barbell, dumbbell or Smith press. Nothing
                  is preselected — a default nobody reads is how 40 kg of
                  dumbbells gets filed as 40 kg of barbell — and the button
                  will not add it until one is chosen.
      not said    an exercise from before 011: every tool, its own first, as
                  008 left it.

    008 is why any of this can vary: the όργανο lives on the block, so one
    movement can be pressed with a barbell today and dumbbells on Friday, and
    each block says which.
    """
    exercise = variants[0] if variants else None
    waiting = not name or exercise is None

    allowed = exercises.options_of(exercise)
    if allowed is None:
        options = exercises.with_small_bar(gym_id, list(exercises.tool_labels(gym_id)))
        own = str((exercise or {}).get("equipment") or "")
        index = options.index(own) if own in options else None
        locked = False
        help_text = "Άλλαξέ το αν σήμερα γίνεται με άλλο όργανο — 40 κιλά με αλτήρες δεν είναι 80 με μπάρα."
    elif allowed == ["barbell"] and exercises.with_small_bar(gym_id, allowed) != allowed:
        # A bar exercise: the Olympic bar unless the coach says the small one.
        options, index, locked = exercises.with_small_bar(gym_id, allowed), 0, False
        help_text = "Μπάρα ή μικρή μπάρα — τα κιλά της μικρής δεν είναι κιλά της μεγάλης."
    elif len(allowed) == 1:
        options, index, locked = allowed, 0, True
        help_text = "Το όργανο το λέει το όνομα της άσκησης."
    else:
        options, index, locked = exercises.with_small_bar(gym_id, allowed), None, False
        help_text = "Με τι γίνεται σήμερα — 40 κιλά με αλτήρες δεν είναι 80 με μπάρα."

    chosen = st.selectbox(
        "Τρόπος άσκησης",
        options=options,
        format_func=lambda key: exercises.EQUIPMENT_LABELS.get(key, key),
        index=None if waiting else index,
        placeholder="Διάλεξε πρώτα άσκηση" if waiting else "Διάλεξε όργανο",
        # The tools are in the key: a keyed selectbox keeps its value across a
        # change of options, so an exercise the owner turns from fixed into a
        # choice would otherwise keep the old tool preselected — the default
        # nobody reads that a choice exists to avoid.
        key=f"log_way_{group_index}_{fmt.fold(name)}_{'any' if allowed is None else '|'.join(allowed)}",
        disabled=waiting or locked,
        help="Πρώτα διάλεξε άσκηση από πάνω." if waiting else help_text,
    )
    if locked and not waiting:
        # A disabled selectbox still answers with its value; this only makes
        # the answer independent of any state an older version left behind.
        chosen = options[0]

    group_choice, needs_group = _group_for(gym_id, exercise, group_id, waiting)

    if st.button(
        "Προσθήκη άσκησης",
        key="log_add",
        type="primary",
        disabled=waiting or needs_group,
    ):
        if not chosen or exercise is None:
            st.error("Διάλεξε τρόπο εκτέλεσης — με τι γίνεται η άσκηση.")
            return
        _put_in_workout(
            gym_id, session_id, athlete_id, str(exercise["id"]), next_position, by_id, str(chosen),
            muscle_group_id=group_choice or "",
        )


def _exercise_groups(gym_id: str, exercise_id: str) -> list[tuple[str, str]]:
    """[(group id, name), …] an exercise is filed under, primary first."""
    names = {str(g["id"]): (g.get("name_el") or g.get("name_en") or fmt.EMPTY) for g in _muscle_groups(gym_id)}
    links = [
        m for m in _exercise_muscles(gym_id)
        if str(m.get("exercise_id")) == exercise_id and str(m.get("muscle_group_id")) in names
    ]
    links.sort(key=lambda m: (m.get("role") != "primary", names[str(m["muscle_group_id"])]))
    seen: list[tuple[str, str]] = []
    for link in links:
        group = str(link["muscle_group_id"])
        if group not in [g for g, _ in seen]:
            seen.append((group, names[group]))
    return seen


def _group_for(
    gym_id: str,
    exercise: dict[str, Any] | None,
    group_id: str | None,
    waiting: bool,
) -> tuple[str | None, bool]:
    """The muscle group this exercise counts toward today, and whether the coach still owes it.

    Picked from the first list: that one. Filed under one group: that one, said
    on screen so the coach sees it. Filed under several — Bench Press under
    chest, triceps and shoulders — and searched by name: the primary is put in
    for them and stays changeable. The gym first asked to be made to choose and
    then asked for it to fill itself in: an RDL is a hamstring exercise nine
    times in ten, and a forced question on every one of them was a tap paid for
    the tenth. Before 012 there is nowhere to keep the answer, so nothing is
    asked.
    """
    if waiting or exercise is None:
        return None, False
    if group_id:
        return group_id, False
    filed = _exercise_groups(gym_id, str(exercise["id"]))
    if not filed:
        return None, False
    if len(filed) == 1:
        st.caption(f"Μυϊκή ομάδα: {fmt.md(filed[0][1])}")
        return filed[0][0], False
    if not block_columns.ready(gym_id):
        st.caption(f"Μυϊκή ομάδα: {fmt.md(filed[0][1])}")
        return None, False
    picked = st.selectbox(
        "Για ποια μυϊκή ομάδα;",
        options=[g for g, _ in filed],
        format_func=lambda g: dict(filed)[g],
        index=0,
        key=f"log_mg_{exercise['id']}",
        help="Μπήκε η κύρια ομάδα της άσκησης — άλλαξέ τη αν σήμερα μετράει για άλλη.",
    )
    return str(picked or filed[0][0]), False


def _superset_picker(
    gym_id: str,
    session_id: str,
    athlete_id: str,
    next_position: int,
    rows: list[dict[str, Any]],
    by_id: dict[str, dict[str, Any]],
) -> None:
    """Two exercises that will be logged together, a round at a time.

    Each half has its own muscle-group list, the same filter as a single
    exercise: a superset is very often two groups (chest + back), so one list
    for both would filter one half away.
    """
    grouped = _grouped_exercises(gym_id)
    groups: list[str | None] = []
    picked: list[tuple[dict[str, Any], str] | None] = []
    for n in (1, 2):
        group_index = int(st.selectbox(
            f"Μυϊκή ομάδα {n}ης",
            [-1] + list(range(len(grouped))),
            format_func=lambda index: "Όλες οι ασκήσεις" if index < 0 else grouped[index][0],
            key=f"log_ss_group_{n}",
        ))
        members = rows if group_index < 0 else grouped[group_index][2]
        group_id = None if group_index < 0 else grouped[group_index][1]
        by_name: dict[str, list[dict[str, Any]]] = {}
        for row in sorted(members, key=lambda row: fmt.fold(fmt.exercise_name(row))):
            by_name.setdefault(fmt.exercise_name(row), []).append(row)
        name = st.selectbox(
            f"{n}η άσκηση",
            options=list(by_name),
            index=None,
            placeholder="Γράψε ή διάλεξε — π.χ. bench",
            # The group is in the key for the same reason as the single picker:
            # a name from the previous group must not stay under the new one.
            key=f"log_ss_name_{n}" if group_index < 0 else f"log_ss_name_{n}_{group_index}",
        )
        exercise = (by_name.get(name or "") or [None])[0]
        allowed = exercises.options_of(exercise)
        if exercise is None:
            picked.append(None)
            groups.append(None)
            continue
        if not group_id:
            filed = _exercise_groups(gym_id, str(exercise["id"]))
            group_id = filed[0][0] if filed else None
            if filed:
                st.caption(f"Μυϊκή ομάδα: {fmt.md(filed[0][1])}")
        groups.append(group_id)
        if allowed is None:
            options = exercises.with_small_bar(gym_id, list(exercises.tool_labels(gym_id)))
            own = str(exercise.get("equipment") or "")
            index = options.index(own) if own in options else None
        else:
            options = exercises.with_small_bar(gym_id, allowed)
            index = 0 if len(allowed) == 1 else None
        tool = st.selectbox(
            f"Τρόπος {n}ης",
            options=options,
            format_func=lambda key: exercises.EQUIPMENT_LABELS.get(key, key),
            index=index,
            placeholder="Διάλεξε όργανο",
            key=f"log_ss_way_{n}_{fmt.fold(name or '')}",
            disabled=allowed is not None and len(options) == 1,
        )
        if allowed is not None and len(options) == 1:
            tool = options[0]
        picked.append((exercise, str(tool)) if tool else None)

    ready = all(picked) and picked[0][0]["id"] != picked[1][0]["id"]  # type: ignore[index]
    if st.button("Προσθήκη super set", key="log_add_superset", type="primary", disabled=not ready):
        pair = str(uuid.uuid4())
        try:
            for offset, (exercise, tool) in enumerate(picked):  # type: ignore[misc]
                _add_block(gym_id, session_id, str(exercise["id"]), next_position + offset, tool,
                           superset_id=pair, muscle_group_id=groups[offset] or "")
        except Exception as exc:
            # The first half may be in already; the screen has to show it.
            _clear_workout_caches(gym_id, session_id)
            ui.notice(_NOTICE, "error", f"Το super set δεν προστέθηκε: {exc}")
            st.rerun()
        _clear_workout_caches(gym_id, session_id)
        _forget_recent(gym_id, athlete_id)
        _set_active(session_id, _NEWEST)
        ui.notice(_NOTICE, "ok", "Μπήκε super set: " + " + ".join(
            _labelled(exercise, tool) for exercise, tool in picked  # type: ignore[misc]
        ))
        st.rerun()


def _superset_card(
    gym_id: str,
    session_id: str,
    athlete_id: str,
    pair: list[dict[str, Any]],
    resolved: list[dict[str, Any] | None],
    sets_of: dict[str, list[dict[str, Any]]],
    lasts: list[dict[str, Any] | None],
    names: dict[str, str],
    session_author: Any,
    today: date,
    newest: bool,
    following: str = "",
) -> None:
    """Two exercises, one card, one form: a round is a set of each.

    Kilos and reps for both, one press, two sets written — the way a superset
    is actually done, without switching cards between the two halves.
    """
    first_id = str(pair[0]["id"])
    kinds = [_kind_of(sets_of.get(str(b["id"]), []), resolved[i], str(b.get("equipment") or ""))
             for i, b in enumerate(pair)]
    if resolved[0] is None or resolved[1] is None or not all(k in ("weight_reps", "bodyweight") for k in kinds):
        # Time or distance in a pair: each half keeps its own form.
        for i, block in enumerate(pair):
            # Both are open at once, and two containers may not share a key.
            _block_card(gym_id, session_id, athlete_id, block, resolved[i], sets_of.get(str(block["id"]), []),
                        lasts[i], names, session_author, today, newest=newest, following=following,
                        card_key="log_active_card" if i == 0 else "log_active_card_2")
        return

    labels = [_labelled(resolved[i], str(b.get("equipment") or "")) for i, b in enumerate(pair)]
    rounds = min(len(sets_of.get(str(b["id"]), [])) for b in pair)
    any_sets = any(sets_of.get(str(b["id"])) for b in pair)
    open_now = newest
    with st.container(border=True, key="log_active_card" if open_now else None):
        title_col, fold_col = st.columns([5, 1], vertical_alignment="center")
        heading = "Super set · " + " + ".join(labels) + (f" · {rounds} γύροι" if rounds else "")
        title_col.markdown(f"{'### ' if open_now else '**'}{fmt.md(heading)}{'' if open_now else '**'}")
        fold_col.button("▾" if open_now else "▸", key=f"log_fold_{first_id}",
                        on_click=_set_active, args=(session_id, "" if open_now else first_id))
        if not open_now:
            return

        for i, block in enumerate(pair):
            rows = sets_of.get(str(block["id"]), [])
            st.markdown(f"**{fmt.md(labels[i])}**")
            st.markdown(_last_time_line(lasts[i], names, today))
            if rows:
                _set_rows(gym_id, session_id, athlete_id, rows, kinds[i], names, session_author)
            _block_edit(gym_id, session_id, athlete_id, str(block["id"]), resolved[i], rows, kinds[i],
                        names, session_author, str(block.get("note") or ""), labels[i])

        if any_sets:
            st.button("✓ Τέλος super set", key=f"log_done_{first_id}",
                      on_click=_set_active, args=(session_id, following))

        _prime(f"log_primed_ss_{first_id}", f"log_times_{first_id}", {
            f"log_times_{first_id}": 1,
            **{f"log_ss_kg_{b['id']}": fmt.weight_input_default((sets_of.get(str(b["id"])) or [{}])[-1].get("load_kg"))
               for b in pair},
            **{f"log_ss_reps_{b['id']}": fmt.integer((sets_of.get(str(b["id"])) or [{}])[-1].get("reps")) or 0
               for b in pair},
        }, tuple(len(sets_of.get(str(b["id"]), [])) for b in pair))
        with st.form(f"log_ss_{first_id}"):
            values: list[dict[str, Any]] = []
            problems: list[str] = []
            for i, block in enumerate(pair):
                block_id = str(block["id"])
                kg_col, reps_col = st.columns(2)
                with kg_col:
                    text = st.text_input(
                        f"{labels[i]} · {'επιπλέον κιλά' if kinds[i] == 'bodyweight' else 'κιλά'}",
                        key=f"log_ss_kg_{block_id}",
                    )
                with reps_col:
                    reps = st.number_input("επαναλήψεις", min_value=0, max_value=1000, step=1,
                                           key=f"log_ss_reps_{block_id}")
                typed = (text or "").strip()
                load = fmt.decimal(typed) if typed else None
                if typed and (load is None or load < 0 or load > _MAX_KG):
                    problems.append(f"{labels[i]}: τα κιλά δεν διαβάζονται — π.χ. 72,5.")
                elif kinds[i] == "weight_reps" and load is None:
                    problems.append(f"{labels[i]}: γράψε τα κιλά.")
                elif int(reps) < 1:
                    problems.append(f"{labels[i]}: γράψε τουλάχιστον μία επανάληψη.")
                entry: dict[str, Any] = {"reps": int(reps)}
                if load is not None:
                    entry["load_kg"] = round(load, 2)
                values.append(entry)
            times = _repeat_input(first_id)
            submitted = st.form_submit_button("Καταχώρηση γύρου", type="primary")

    if not submitted:
        return
    if problems:
        st.error(" ".join(problems))
        return
    signature = (first_id, "superset", times, tuple(tuple(sorted(v.items())) for v in values))
    if _is_double_tap(signature):
        ui.notice(_NOTICE, "ok", "Ο γύρος είχε ήδη καταχωρηθεί.")
        st.rerun()
    try:
        with st.spinner("Καταχώρηση…"):
            for i, block in enumerate(pair):
                rows = sets_of.get(str(block["id"]), [])
                _add_set(gym_id, str(block["id"]), kinds[i], _next_position(rows), values[i], times)
    except Exception as exc:
        st.session_state.pop(_LAST_WRITE_KEY, None)
        st.error("Ο γύρος δεν καταχωρήθηκε ολόκληρος. Έλεγξε τα σετ πριν ξαναδοκιμάσεις.")
        st.caption(str(exc))
        _clear_workout_caches(gym_id, session_id)
        return
    _clear_workout_caches(gym_id, session_id)
    _set_active(session_id, first_id)
    ui.notice(_NOTICE, "ok", "Super set · " + " + ".join(
        fmt.format_set(values[i], kinds[i]) for i in range(2)) + (f" × {times}" if times > 1 else ""))
    st.rerun()


def _put_in_workout(
    gym_id: str,
    session_id: str,
    athlete_id: str,
    exercise_id: str,
    next_position: int,
    by_id: dict[str, dict[str, Any]],
    equipment: str = "",
    muscle_group_id: str = "",
) -> None:
    """One exercise into the open workout, on the implement it is being done on."""
    try:
        _add_block(gym_id, session_id, exercise_id, next_position, equipment,
                   muscle_group_id=muscle_group_id)
    except Exception as exc:
        ui.notice(_NOTICE, "error", f"Η άσκηση δεν προστέθηκε: {exc}")
        st.rerun()

    _clear_workout_caches(gym_id, session_id)
    _forget_recent(gym_id, athlete_id)
    # The exercise just added is the one about to be done: it opens, the rest fold.
    _set_active(session_id, _NEWEST)
    ui.notice(_NOTICE, "ok", f"Μπήκε: {_labelled(by_id.get(exercise_id) or {}, equipment)}")
    st.rerun()


def _forget_recent(gym_id: str, athlete_id: str) -> None:
    """This athlete's recent exercises just changed. Only this athlete's.

    `.clear()` with no arguments empties the entry for every athlete of every
    gym in the process, and the long ttl on _recent_exercise_ids exists
    precisely because the closed picker re-reads it on every redraw — so one
    tap here made every other coach on the box pay two round trips.
    """
    try:
        _recent_exercise_ids.clear(gym_id, athlete_id)
    except Exception:
        _recent_exercise_ids.clear()


def _repeat_buttons(
    gym_id: str,
    session_id: str,
    athlete_id: str,
    next_position: int,
    by_id: dict[str, dict[str, Any]],
    on_screen: set[str],
) -> None:
    """What this athlete did last time, one tap each.

    A coach repeats an athlete's programme far more often than they invent one,
    so the exercises of the last few workouts are the answer to «Προσθήκη
    άσκησης» most of the time. Anything already in today's workout is left out:
    it would add a second empty heading for a movement that is on the screen.
    """
    try:
        recent = _recent_exercise_ids(gym_id, athlete_id)
    except Exception:
        # The fast path is the nicest thing here and the least essential. The
        # search below reaches every exercise either way.
        return

    offered = [
        (key, gear)
        for key, gear in recent
        if key in by_id
        and key not in on_screen
        # A block from before the tool was recorded cannot say which of the
        # exercise's tools it was; repeating it would add a block with none.
        # The three lists below ask, which is the honest way in.
        and _repeatable(by_id[key], gear)
    ][:4]
    if not offered:
        return

    st.caption("Από τις προηγούμενες προπονήσεις")
    for key, gear in offered:
        # The implement it was actually done on, on the button and on the block
        # it writes: "repeat what they did" must not quietly change the όργανο.
        # A fixed exercise's tool is written down even when the old block
        # never said it, so the new block's meaning cannot change the day the
        # owner edits the exercise.
        gear = gear or exercises.implement_of(by_id[key])
        if st.button(f"+ {_labelled(by_id[key], gear)}", key=f"log_again_{key}"):
            _put_in_workout(gym_id, session_id, athlete_id, key, next_position, by_id, gear)
    st.divider()


def _repeatable(exercise: dict[str, Any], gear: str) -> bool:
    """May last week's block be repeated as it was, through the exercise's own rules?

    Only with a tool the exercise still offers. A lateral raise logged on the
    cable before 011 is «Cable Lateral Raise» now; repeating it onto the
    dumbbell-only «Lateral Raise» would write a block the three lists could never
    have produced. And an exercise that offers a choice needs to know which:
    a block that never said is left to the lists, which ask.
    """
    allowed = exercises.options_of(exercise)
    if allowed is None:
        return True
    if gear:
        return gear in allowed
    return len(allowed) == 1


def _labelled(exercise: dict[str, Any], equipment: str = "") -> str:
    """«Πιέσεις Στήθους · Μπάρα» — the name is not enough to pick by.

    `equipment` overrides the exercise's own, for a block that recorded which
    implement it was actually done on. One movement, several implements, and the
    number on the sheet always says which.
    """
    gear = exercises.equipment_of(exercise, equipment)
    name = fmt.exercise_name(exercise)
    return f"{name} · {gear}" if gear else name


def _new_exercise(gym_id: str, session_id: str, athlete_id: str, next_position: int,
                  group_id: str | None, group_label: str) -> None:
    """Add an exercise the catalogue does not have, without leaving the workout.

    This is the whole reason the gym asked for a catalogue it can extend: the
    coach is at the machine, the athlete is waiting, and the movement is not in
    the list. Sending them to the Ασκήσεις screen means losing the workout they
    are in, so the exercise is created AND put into the session in one submit.

    Any active member may do this, not only the owner: `exercises_insert`
    permits the whole gym, and the original ask was that trainers add what is
    missing — they are the ones who find it missing.
    """
    st.divider()
    st.caption(f"Δεν τη βρίσκεις; Πρόσθεσέ την στο «{group_label}».")

    with st.form(f"log_new_exercise_{group_id}", clear_on_submit=True):
        name = st.text_input(
            "Όνομα άσκησης",
            max_chars=120,
            placeholder="π.χ. Cable Lateral Raise",
        )
        # Blank, not «Μπάρα». A preselected όργανο is one nobody reads, and this
        # field is what keeps 40 kg of dumbbells from being read as 80 kg of
        # barbell for the rest of the exercise's life. It is the tool of THIS
        # set of sets — the block — whatever else the exercise allows.
        tool_choices = list(exercises.tool_labels(gym_id).values())
        gear_label = st.selectbox(
            "Όργανο",
            options=tool_choices,
            index=None,
            placeholder="Διάλεξε όργανο",
            key=f"log_new_gear_{group_id}",
        )
        # The gym's two kinds of exercise, without a second screen: leave this
        # empty and the tool above is the exercise's only one, selected by its
        # name from now on; add more and the coach chooses among them each time.
        # A second widget rather than one multiselect, because nothing inside a
        # form reruns until submit — a "which of these today" question could
        # never be asked about choices made in the same form.
        # Only once the database can keep it: before 011 the extra tools would
        # be accepted here and silently dropped.
        more_labels = (
            st.multiselect(
                "Γίνεται και με",
                options=tool_choices,
                placeholder="Κανένα άλλο — το όργανο το λέει το όνομα",
                key=f"log_new_more_{group_id}",
                help="Π.χ. Bench Press: Μπάρα πάνω, και Αλτήρες / Smith εδώ — ο προπονητής θα διαλέγει κάθε φορά.",
            )
            if exercises.tools_ready(gym_id)
            else []
        )
        # Keyed, and with NO index derived from the όργανο. Inside a form
        # nothing reruns until submit, so a preselect computed from the box
        # above could never be shown — and an unkeyed selectbox hashes its
        # `index` into its identity, so on the submit run, when the όργανο
        # first had a value, this became a brand-new widget and the coach's
        # explicit «Απόσταση» was attached to a dead one and dropped. The
        # όργανο's usual measure is applied at submit instead, when it is
        # actually known.
        kind_label = st.selectbox(
            "Τι μετράει",
            options=list(exercises.KIND_CHOICES),
            index=None,
            placeholder="Αυτόματα από το όργανο",
            key=f"log_new_kind_{group_id}",
            help="Άφησέ το κενό και θα μετρήσει ό,τι μετράει συνήθως το όργανο — π.χ. χρόνο για Cardio.",
        )
        submitted = st.form_submit_button("Πρόσθεσε και βάλ' την στην προπόνηση")

    if not submitted:
        return
    if not name.strip():
        st.error("Γράψε το όνομα της άσκησης.")
        return
    gear = exercises.EQUIPMENT_CHOICES.get(gear_label or "", "")
    if not gear:
        st.error("Διάλεξε όργανο — με τι γίνεται η άσκηση.")
        return
    if not group_id:
        st.error("Διάλεξε πρώτα μυϊκή ομάδα από πάνω.")
        return
    tools = list(dict.fromkeys([gear] + [exercises.EQUIPMENT_CHOICES[label] for label in more_labels]))
    # From all of its tools, not today's: an exercise done on the body today and
    # with a barbell next week is measured in kilos, and kind_for_block() gives
    # today's bodyweight block its reps form anyway.
    kind = exercises.KIND_CHOICES[kind_label] if kind_label else exercises.default_kind(tools)

    try:
        exercise_id = exercises.create(
            gym_id,
            name=name,
            # The group's own coarse region, so the new exercise sorts with the
            # ones beside it instead of needing the coach to answer twice.
            category=_region_of(gym_id, group_id),
            equipment_options=tools,
            equipment=gear,
            kind=kind,
            primary_group=group_id,
        )
    except Exception as exc:
        st.error("Η άσκηση δεν προστέθηκε.")
        st.caption(str(exc))
        return

    # The catalogue changed the moment the row landed, whatever happens to the
    # block below. Cleared here and not after both writes: when the block
    # insert failed, the 300 s copy still lacked the new exercise, so the
    # picker could not offer it and the natural retry of the same form hit
    # the per-gym unique name index with a raw duplicate-key message.
    _catalogue.clear()
    _muscle_groups.clear()
    _exercise_muscles.clear()

    try:
        # With its tool stated: for an exercise that offers several, a block
        # with none would be a number nobody can read the implement of.
        _add_block(gym_id, session_id, exercise_id, next_position, gear)
    except Exception as exc:
        st.error(
            "Η άσκηση δημιουργήθηκε αλλά δεν μπήκε στην προπόνηση. "
            "Διάλεξέ την από τη λίστα πιο πάνω."
        )
        st.caption(str(exc))
        return

    _clear_workout_caches(gym_id, session_id)
    _forget_recent(gym_id, athlete_id)
    _set_active(session_id, _NEWEST)
    ui.notice(_NOTICE, "ok", f"{name.strip()} · {gear_label} — μπήκε στην προπόνηση.")
    st.rerun()


def _region_of(gym_id: str, group_id: str) -> str:
    """The muscle group's coarse body region, for the new exercise's category."""
    for group in _muscle_groups(gym_id):
        if str(group.get("id")) == str(group_id):
            return str(group.get("region") or "upper")
    return "upper"


# ---------------------------------------------------------------------------
# Screens
# ---------------------------------------------------------------------------

def _edit_session(
    gym_id: str,
    session: dict[str, Any],
    names: dict[str, str],
    today: date,
) -> None:
    """Fix the workout itself: what it was called, when it was, whose it was.

    Not who typed it. logged_by is stamped from the JWT and refused on UPDATE by
    sessions_guard_immutable(), and that refusal is the product: «Μαρία» beside
    a number means Μαρία typed it. Crediting the session to a colleague is the
    supported way to say it was their session, and it shows as a change.
    """
    session_id = str(session["id"])

    active = (session.get("status") or "") == "active"
    remove = "Ακύρωση προπόνησης" if active else "Διαγραφή προπόνησης"

    with st.expander(f"✏️ Επεξεργασία / 🗑️ {remove}"):
        with st.form("log_edit_session"):
            title = st.text_input(
                "Τίτλος",
                value=str(session.get("title") or ""),
                max_chars=160,
                placeholder="π.χ. Στήθος / πλάτη",
            )
            current_day = fmt.parse_local_date(session.get("local_date")) or today
            day = st.date_input(
                "Ημερομηνία",
                value=current_day,
                # touch_updated_at() clamps started_at to now(), so a future
                # day would be accepted here and silently filed as today.
                max_value=max(today, current_day),
                format="DD/MM/YYYY",
            )

            author = str(session.get("logged_by") or "")
            options: list[str | None] = [None] + sorted(
                names, key=lambda member_id: fmt.fold(names.get(member_id, ""))
            )
            credited = str(session.get("credited_to") or "")
            index = options.index(credited) if credited in options else 0
            credited_to = st.selectbox(
                "Χρεώνεται σε",
                options=options,
                index=index,
                format_func=lambda member_id: (
                    f"{fmt.author_of(names, author)} — όπως καταχωρήθηκε"
                    if member_id is None
                    else names.get(member_id, fmt.UNKNOWN_AUTHOR)
                ),
                help="Ποιανού προπόνηση ήταν. Ποιος την πληκτρολόγησε δεν αλλάζει.",
            )
            notes = st.text_area(
                "Σημειώσεις",
                value=str(session.get("notes") or ""),
                max_chars=2000,
                placeholder="Ό,τι πρέπει να ξέρει ο επόμενος προπονητής.",
            )
            saved = st.form_submit_button("Αποθήκευση", type="primary")

        if saved:
            values: dict[str, Any] = {
                "title": title.strip() or None,
                "notes": notes.strip() or None,
                "credited_to": credited_to,
            }
            current_day = fmt.parse_local_date(session.get("local_date"))
            if isinstance(day, date) and day != current_day:
                values.update(_reschedule(session, day, gym.zone(gym_id)))
            try:
                ok = _update_session(gym_id, session_id, values)
            except Exception as exc:
                st.error("Η προπόνηση δεν αποθηκεύτηκε.")
                st.caption(str(exc))
                return
            if not ok:
                st.error("Η προπόνηση δεν αποθηκεύτηκε. Δοκίμασε ξανά.")
                return
            _clear_workout_caches(gym_id, session_id)
            ui.notice(_NOTICE, "ok", "Η προπόνηση ενημερώθηκε.")
            st.rerun()

        st.divider()
        st.caption("Η διαγραφή είναι αναστρέψιμη — η προπόνηση φεύγει από τις οθόνες, δεν σβήνεται.")
        if st.button(f"🗑️ {remove}", key="log_delete_session"):
            try:
                removed = _soft_delete(gym_id, "sessions", [session_id])
            except Exception as exc:
                st.error("Η προπόνηση δεν διαγράφηκε.")
                st.caption(str(exc))
                return
            if not removed:
                st.error("Η προπόνηση δεν διαγράφηκε. Δοκίμασε ξανά.")
                return
            # The blocks and the sets are left alone on purpose. Every screen
            # reaches them THROUGH a session it has already filtered on
            # deleted_at, so one stamped row hides the whole workout — and undo
            # is then one row too, instead of a restore that has to remember
            # exactly which sets were already deleted before this.
            _clear_workout_caches(gym_id, session_id)
            st.session_state.pop("session_id", None)
            open_workouts.close(session_id)
            ui.clear_undo(_NOTICE)
            # Same stop-state as finishing, for the same reason: render() opens a
            # fresh workout whenever session_id is empty, so without this the
            # very next rerun would start a new one on the athlete just cleared.
            st.session_state[_FINISHED] = {
                "session_id": session_id,
                "athlete_id": str(session.get("athlete_id") or ""),
                "deleted": True,
            }
            st.rerun()


def _deleted_screen(gym_id: str, athlete: dict[str, Any], deleted: dict[str, Any]) -> None:
    """After «Διαγραφή προπόνησης». The undo lives here rather than in a dialog.

    A confirm before the delete would cost a tap every time the coach is right;
    this costs nothing unless they were wrong.
    """
    session_id = str(deleted.get("session_id") or "")

    st.header(fmt.md(str(athlete.get("full_name") or fmt.EMPTY)))
    st.warning("Η προπόνηση διαγράφηκε.")
    st.caption("Δεν χάθηκε τίποτα. Μέχρι να φύγεις από αυτή την οθόνη μπορείς να την επαναφέρεις.")

    undo_col, back_col = st.columns(2)
    with undo_col:
        if st.button("Αναίρεση", key="log_deleted_undo", type="primary") and session_id:
            try:
                restored = _restore(gym_id, "sessions", [session_id])
            except Exception as exc:
                st.error("Η επαναφορά δεν έγινε.")
                st.caption(str(exc))
                return
            if not restored:
                st.error("Η επαναφορά δεν έγινε. Δοκίμασε ξανά.")
                return
            st.session_state.pop(_FINISHED, None)
            st.session_state["session_id"] = session_id
            _clear_workout_caches(gym_id, session_id)
            ui.notice(_NOTICE, "ok", "Η προπόνηση επανήλθε.")
            st.rerun()
    with back_col:
        if st.button("Στον αθλητή", key="log_deleted_back"):
            st.session_state.pop(_FINISHED, None)
            _go_to("athletes")


def _undo_restore(gym_id: str, payload: dict[str, Any]) -> None:
    """Put back whatever the last delete on this screen took away."""
    # The workout the delete happened in travels inside the payload. The undo
    # bar is drawn before a workout is opened, and on the «ολοκληρώθηκε» screen
    # session_id is already gone — so reading it from session_state gave the
    # cache clear an empty scope, which is the every-tenant clear.
    session_id = str(payload.get("session_id") or st.session_state.get("session_id") or "")
    table = str(payload.get("table") or "")
    ids = [str(value) for value in (payload.get("ids") or []) if value]
    if not table or not ids:
        return
    try:
        restored = _restore(gym_id, table, ids)
        # A removed exercise carries its sets, so undo returns both or the
        # exercise comes back as an empty heading.
        _restore(gym_id, "sets", [str(value) for value in (payload.get("sets") or []) if value])
    except Exception as exc:
        ui.notice(_NOTICE, "error", f"Η επαναφορά δεν έγινε: {exc}")
        st.rerun()
    _clear_workout_caches(gym_id, session_id)
    if not restored:
        # An UPDATE no policy let through — or one aimed at a row that is no
        # longer there — matches nothing and reports success. «Επανήλθε.» over
        # a set that is still deleted is the one message worse than an error.
        ui.notice(_NOTICE, "error", "Η επαναφορά δεν έγινε. Δοκίμασε ξανά.")
        st.rerun()
    ui.notice(_NOTICE, "ok", "Επανήλθε.")
    st.rerun()


def _finished_screen(gym_id: str, athlete: dict[str, Any], finished: dict[str, Any]) -> None:
    """After Τέλος προπόνησης. It exists so the screen does not reopen a workout.

    session_id has been cleared, and render() opens a workout whenever it is
    empty — without this stop the very next rerun would insert a fresh empty
    session and the coach could never leave.
    """
    st.header(fmt.md(str(athlete.get("full_name") or fmt.EMPTY)))
    st.success("Η προπόνηση ολοκληρώθηκε.")

    session_id = str(finished.get("session_id") or "")
    if session_id:
        try:
            blocks = _blocks(gym_id, session_id)
            rows = _sets(gym_id, session_id)
        except Exception:
            blocks, rows = [], []

        by_block: dict[str, list[dict[str, Any]]] = {}
        for row in rows:
            by_block.setdefault(str(row.get("block_id")), []).append(row)
        try:
            rows_of_catalogue = _catalogue(gym_id)
        except Exception:
            rows_of_catalogue = []
        catalogue = {str(row["id"]): row for row in rows_of_catalogue}
        canonical = _canonical_ids(rows_of_catalogue)

        summary = []
        for block in blocks:
            performed = by_block.get(str(block["id"]), [])
            if not performed:
                continue
            exercise = _resolve_exercise(
                gym_id, catalogue, canonical, str(block.get("exercise_id") or "")
            )
            kind = fmt.dominant_kind(performed)
            top = fmt.top_set(performed, kind)
            if top is None:
                continue
            # The block's own όργανο, as the card showed it: the last thing the
            # coach reads before closing the sheet must not name the exercise's
            # default implement for a number done on another.
            gear = str(block.get("equipment") or "")
            summary.append(
                f"- {fmt.md(_labelled(exercise, gear))} · {fmt.format_set(top, kind)} "
                f"({len(performed)} σετ)"
            )
        if summary:
            st.markdown("\n".join(summary))
        else:
            st.caption("Δεν καταγράφηκε κανένα σετ.")

    back_col, again_col = st.columns(2)
    with back_col:
        if st.button("Στον αθλητή", key="log_finished_back"):
            st.session_state.pop(_FINISHED, None)
            _go_to("athletes")
    with again_col:
        if st.button("Νέα προπόνηση", key="log_finished_again", type="primary"):
            st.session_state.pop(_FINISHED, None)
            st.session_state.pop("session_id", None)
            st.rerun()


def _open_or_reuse(gym_id: str, athlete_id: str) -> dict[str, Any] | None:
    """The workout this screen writes into. Reuse what is open, else start one."""
    stored = str(st.session_state.get("session_id") or "")
    if stored:
        try:
            row = _session_row(gym_id, stored)
        except Exception as exc:
            st.error("Η προπόνηση δεν φορτώθηκε.")
            st.caption(str(exc))
            return None
        # A stored id can outlive its athlete: the coach switched sheets, or a
        # colleague finished this session from another phone. Appending to it
        # would file one athlete's sets under another's name.
        if (
            row
            and str(row.get("athlete_id")) == athlete_id
            and str(row.get("status")) == "active"
        ):
            return row
        st.session_state.pop("session_id", None)

    try:
        row = _open_session(gym_id, athlete_id)
    except Exception as exc:
        st.error("Η προπόνηση δεν ξεκίνησε.")
        st.caption(str(exc))
        return None
    if not row:
        st.error("Η προπόνηση δεν ξεκίνησε.")
        return None

    st.session_state["session_id"] = str(row["id"])
    # The workout that was just created, not the one that was stored: `stored`
    # is empty or stale by the time this line runs, which is why the row's own
    # id is the only scope this clear can be given.
    _clear_workout_caches(gym_id, str(row["id"]))
    return row


def _recap(
    gym_id: str,
    athlete_id: str,
    session: dict[str, Any],
    names: dict[str, str],
    today: date,
) -> None:
    """The last three workouts, always at the top: what this athlete has been doing.

    Always on screen — the owner asked for them whenever a workout is, not
    behind a tap. Three cards side by side, each opening every set and comment.
    """
    before = (
        str(session.get("local_date") or ""),
        str(session.get("started_at") or ""),
        str(session["id"]),
    )
    try:
        workouts = history.last_workouts(gym_id, athlete_id, before)
    except Exception:
        # Like «Τελευταία φορά»: the nicest thing on the screen and the least
        # essential — losing it must not stop the coach logging.
        return
    if not workouts:
        return
    st.markdown(
        "**Η προηγούμενη προπόνηση**" if len(workouts) == 1
        else f"**Οι {len(workouts)} τελευταίες προπονήσεις**"
    )
    history.boxes(workouts, names, today, key="log_recap")


_LOADED = "log_loaded_"
_LOAD_LOOKBACK_DAYS = 365
_LOAD_CHOICES = 40


def _loaded_of(block_id: str) -> dict[str, Any] | None:
    """What a block was loaded from: {"day": «Τρί 3 Νοε», "sets": [the old day's sets, in order]}."""
    value = st.session_state.get(_LOADED + block_id)
    return value if isinstance(value, dict) else None


def _prime(marker: str, drawn: str, boxes: dict[str, Any], done: Any) -> None:
    """Fill a form's boxes when what they should start on changes, and only then.

    A keyed box keeps the value it was first drawn with, so a new `value=`
    changes nothing on screen; writing its state before it is drawn does. Not on
    every run: that would wipe what the coach typed when a submit is refused.
    `drawn` is one of the boxes. A folded card takes its boxes' state with it,
    so without it the card is new and has to be filled again.
    """
    state = (done, tuple(boxes.values()))
    if st.session_state.get(marker) == state and drawn in st.session_state:
        return
    st.session_state[marker] = state
    for key, value in boxes.items():
        st.session_state[key] = value


def _prime_form(block_id: str, done: int, kind: str, start: dict[str, Any]) -> None:
    """The next set's numbers into the boxes, once per set written.

    `× σετ` and the comment go back with them: left standing, the ×3 of one set
    wrote three of the next.
    """
    load = fmt.weight_input_default(start.get("load_kg"))
    reps = fmt.integer(start.get("reps")) or 0
    seconds = fmt.integer(start.get("seconds")) or 0
    _prime(f"log_primed_{block_id}", f"log_times_{block_id}", {
        f"log_kg_{block_id}": load,
        f"log_reps_{block_id}": reps,
        f"log_bwkg_{block_id}": load,
        f"log_bwreps_{block_id}": reps,
        f"log_durkg_{block_id}": load,
        f"log_min_{block_id}": seconds // 60,
        f"log_sec_{block_id}": seconds % 60,
        f"log_m_{block_id}": fmt.weight_input_default(start.get("meters")),
        f"log_times_{block_id}": 1,
        f"log_setnote_{block_id}": "",
    }, (done, kind))


def _load_offer(
    gym_id: str, athlete_id: str, session: dict[str, Any], names: dict[str, str], today: date,
    expanded: bool = True,
) -> None:
    """«Φόρτωσε από παλιά προπόνηση»: an old day's exercises, ready to be done again.

    The coach picks a day; its exercises go in on the same tools, groups and
    supersets, and each set starts on that day's numbers — set 1 on its set 1,
    set 2 on its set 2 — so repeating «60×12, 65×10, 70×8» is a press per set.
    Nothing old is copied as done: only what to aim for.
    """
    session_id = str(session["id"])
    try:
        found = history.workouts_between(
            gym_id, athlete_id, today - timedelta(days=_LOAD_LOOKBACK_DAYS), today)
    except Exception:
        return
    found = [w for w in found if str(w["session"]["id"]) != session_id][:_LOAD_CHOICES]
    if not found:
        return
    with st.expander("📂 Φόρτωσε από παλιά προπόνηση", expanded=expanded):
        index = st.selectbox(
            "Ποια μέρα;",
            options=list(range(len(found))),
            format_func=lambda i: recap.workout_heading(
                found[i]["session"], names, today, history.groups_in(found[i])),
            key=f"log_load_pick_{session_id}",
        )
        workout = found[int(index)]
        lines = recap.workout_lines(workout["blocks"], workout["sets"], workout.get("exercises") or {},
                                    workout.get("groups") or {}, workout.get("group_names"))
        st.markdown("\n".join(f"- {fmt.md(line)}" for line in lines))
        if st.button("Φόρτωσε αυτή την προπόνηση", key="log_load_go", type="primary"):
            try:
                count = _load_workout(gym_id, session_id, workout, today)
            except Exception as exc:
                ui.notice(_NOTICE, "error", f"Η προπόνηση δεν φορτώθηκε: {exc}")
                st.rerun()
            _clear_workout_caches(gym_id, session_id)
            _forget_recent(gym_id, athlete_id)
            ui.notice(_NOTICE, "ok", f"Φορτώθηκαν {count} ασκήσεις — τα σετ ξεκινούν με τα νούμερα εκείνης της μέρας.")
            st.rerun()


def _load_workout(gym_id: str, session_id: str, workout: dict[str, Any], today: date) -> int:
    """Put an old workout's exercises into this one and remember each one's old sets."""
    session = workout["session"]
    day = fmt.parse_local_date(session.get("local_date"))
    when = f"{recap.WEEKDAYS_EL[day.weekday()][:3]} {fmt.format_day(day, today)}" if day else fmt.EMPTY
    exercises_by_id = workout.get("exercises") or {}
    by_block: dict[str, list[dict[str, Any]]] = {}
    for row in workout["sets"]:
        by_block.setdefault(str(row.get("block_id")), []).append(row)
    sources = [b for b in recap._ordered(workout["blocks"]) if by_block.get(str(b.get("id")))]
    pairs: dict[str, str] = {}
    payload = []
    for position, block in enumerate(sources):
        exercise_id = str(block.get("exercise_id") or "")
        # A folded duplicate is loaded as the row it was folded into.
        target = str((exercises_by_id.get(exercise_id) or {}).get("merged_into_id") or "")
        row: dict[str, Any] = {
            "gym_id": gym_id, "session_id": session_id, "position": position,
            "exercise_id": target if target in exercises_by_id else exercise_id,
        }
        if block.get("equipment"):
            row["equipment"] = block["equipment"]
        if block_columns.ready(gym_id):
            if block.get("muscle_group_id"):
                row["muscle_group_id"] = block["muscle_group_id"]
            old_pair = str(block.get("superset_id") or "")
            if old_pair:
                row["superset_id"] = pairs.setdefault(old_pair, str(uuid.uuid4()))
        payload.append(row)
    if not payload:
        return 0
    written = db.client().table("blocks").insert(payload).execute().data or []
    for source, new in zip(sources, written):
        old_sets = recap._ordered(by_block[str(source["id"])])
        new_id = str(new.get("id") or "")
        if not new_id:
            continue
        st.session_state[_LOADED + new_id] = {
            "day": when,
            "sets": [{k: r.get(k) for k in ("kind", "load_kg", "reps", "seconds", "meters")} for r in old_sets],
        }
        if fmt.dominant_kind(old_sets) == "duration":
            st.session_state[f"log_measure_{new_id}"] = "time"
    return len(written)


def _program_offer(gym_id: str, athlete_id: str, session: dict[str, Any]) -> bool:
    """On an empty workout: which programme day to fill it with, in one tap.

    The followed programme's next day is preselected, not imposed: the same list
    has the athlete's other programmes and the general ones, and the coach can
    ignore the card and add exercises as always. Returns True when there was a
    next day to preselect.
    """
    if not programs.ready(gym_id):
        return False
    try:
        row = programs.assignment(gym_id, athlete_id)
        offered = programs.for_athlete(programs.programs(gym_id), athlete_id)
        following = programs.next_step(gym_id, athlete_id, row) if row else 0
    except Exception:
        return False
    choices = programs.choices(offered, row, following)
    if not choices:
        return False

    session_id = str(session["id"])
    catalogue = {str(e["id"]): e for e in _catalogue(gym_id)}
    upcoming = next((i for i, c in enumerate(choices) if c["next"]), None)
    with st.container(border=True):
        st.markdown("**📋 Από πρόγραμμα**")
        chosen = st.selectbox(
            "Ποια προπόνηση;",
            options=list(range(len(choices))),
            index=upcoming,
            format_func=lambda i: programs.choice_label(choices[i]),
            placeholder="Διάλεξε προπόνηση",
            key=f"log_prog_step_{session_id}",
        )
        if chosen is None:
            return False
        choice = choices[int(chosen)]
        day = choice["day"] or {}
        items = day.get("items") or []
        if items:
            st.markdown("\n".join(
                f"- {fmt.md(_labelled(catalogue.get(str(i.get('exercise_id'))) or {}, str(i.get('equipment') or '')))}"
                f" · {fmt.md(programs.target_text(i))}"
                for i in items
            ))
        else:
            st.caption("Αυτή η μέρα δεν έχει ασκήσεις ακόμα.")
        if st.button("Ξεκίνα με το πρόγραμμα", key="log_prog_start", type="primary", disabled=not items):
            counts = choice["step"] is not None
            try:
                count = programs.start_day(
                    gym_id, session_id, row if counts else None, choice["step"] or 0, day,
                    title="" if session.get("title") else programs.day_label(day, choice["position"]),
                )
            except Exception as exc:
                ui.notice(_NOTICE, "error", f"Το πρόγραμμα δεν μπήκε: {exc}")
                st.rerun()
            _clear_workout_caches(gym_id, session_id)
            _forget_recent(gym_id, athlete_id)
            ui.notice(_NOTICE, "ok", f"Μπήκαν {count} ασκήσεις από το πρόγραμμα.")
            st.rerun()
    return upcoming is not None


def _workout(gym_id: str, athlete: dict[str, Any], session: dict[str, Any]) -> None:
    athlete_id = str(athlete["id"])
    session_id = str(session["id"])

    today = gym.today(gym_id)

    names = gym.names_or_empty(gym_id)

    if st.button("← Στον αθλητή", key="log_back"):
        _go_to("athletes")

    st.header(fmt.md(str(athlete.get("full_name") or fmt.EMPTY)))
    day = fmt.parse_local_date(session.get("local_date"))
    st.markdown(
        "**:blue[Σε εξέλιξη] · "
        + fmt.md(
            fmt.author_of(names, session.get("logged_by"))
            + " · "
            + (fmt.format_day(day, today) if day else fmt.EMPTY)
        )
        + "**"
    )
    # Side by side they cut each other's labels to «📅 Άλλη μ…» on a phone.
    _date_control(gym_id, session, day or today, today)
    # Up here: at the bottom, under every exercise, nobody found it.
    _edit_session(gym_id, session, names, today)
    _save_as_program(gym_id, athlete, session)

    try:
        blocks = _blocks(gym_id, session_id)
    except Exception as exc:
        st.error("Οι ασκήσεις της προπόνησης δεν φορτώθηκαν.")
        st.caption(str(exc))
        return

    try:
        rows = _sets(gym_id, session_id)
    except Exception as exc:
        st.error("Τα σετ δεν φορτώθηκαν.")
        st.caption(str(exc))
        rows = []

    by_block: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        by_block.setdefault(str(row.get("block_id")), []).append(row)

    try:
        rows_of_catalogue = _catalogue(gym_id)
    except Exception as exc:
        st.error("Ο κατάλογος ασκήσεων δεν φορτώθηκε.")
        st.caption(str(exc))
        rows_of_catalogue = []
    catalogue = {str(row["id"]): row for row in rows_of_catalogue}
    canonical = _canonical_ids(rows_of_catalogue)

    raw_ids = {str(block.get("exercise_id") or "") for block in blocks} - {""}
    on_screen = {canonical.get(raw, raw) for raw in raw_ids}
    # Both halves of a merged movement's history, keyed by the canonical id it
    # all belongs to. An id the catalogue has never heard of stands for itself.
    exercise_keys = tuple(
        sorted(
            {(raw, canon) for raw, canon in canonical.items() if canon in on_screen}
            | {(exercise_id, exercise_id) for exercise_id in on_screen}
        )
    )
    current_session = (
        str(session.get("local_date") or ""),
        str(session.get("started_at") or ""),
        session_id,
    )
    try:
        # Each exercise's own όργανο travels with the keys, so a block from
        # before 008 — equipment NULL — is matched against the same implement an
        # explicit choice would name.
        defaults = tuple(
            sorted(
                # implement_of, not the column: an exercise that offers a
                # choice has no tool a tool-less block can be assumed to be.
                (str(row["id"]), exercises.implement_of(row))
                for row in rows_of_catalogue
                if row.get("id")
            )
        )
        last = _last_performance(
            gym_id, athlete_id, exercise_keys, current_session, defaults
        )
    except Exception:
        # The history is the nicest thing on this screen and the least essential:
        # losing it must not stop the coach logging the set in front of them.
        last = {}

    # Drawn here, above the set forms, but filled after them: its reads must not
    # hold back the form the coach is waiting to type into.
    recap_slot = st.container()

    if not blocks:
        offered = _program_offer(gym_id, athlete_id, session)
        _load_offer(gym_id, athlete_id, session, names, today, expanded=not offered)
        st.info(
            "Καμία άσκηση ακόμα. " + ("Ξεκίνα με το πρόγραμμα, φόρτωσε" if offered else "Φόρτωσε")
            + " μια παλιά προπόνηση ή πρόσθεσε από το «Προσθήκη άσκησης»."
        )

    def last_of(block: dict[str, Any]) -> dict[str, Any] | None:
        exercise_id = str(block.get("exercise_id") or "")
        return last.get((
            canonical.get(exercise_id, exercise_id),
            exercises.implement_of(catalogue.get(exercise_id), str(block.get("equipment") or "")),
        ))

    # The exercise being worked on stays open. Usually that is the newest one;
    # in a workout filled from a programme or an old day every exercise is
    # there from the start, so it is the first one whose planned sets are not
    # all done yet — otherwise the first set of the first exercise folded it.
    def planned(block: dict[str, Any]) -> int:
        loaded = _loaded_of(str(block["id"]))
        if loaded and loaded.get("sets"):
            return len(loaded["sets"])
        target = _target_of(gym_id, block) if block.get("program_item_id") else None
        return fmt.integer((target or {}).get("sets")) or 0

    guess = next(
        (b for b in blocks if planned(b) and len(by_block.get(str(b["id"]), [])) < planned(b)),
        blocks[-1] if blocks else None,
    )
    # A fragment: opening or folding an exercise redraws the cards and nothing
    # else, once. As a full page run, twice per tap, the gym's tablet was left
    # looking at an open card with nothing in it. Every write still ends in
    # st.rerun(), which runs the whole page and refreshes what is closed over.
    @st.fragment
    def cards() -> None:
        # A tap in here runs this function alone, past the gate that renews the
        # sign-in: after an hour on one screen every set was refused.
        renewed = auth.renew()
        # What the coach said wins over the guess: the exercise they just added,
        # logged into or opened. The guess alone sent a coach who added an exercise
        # to a loaded workout back to the loaded one after the new one's first set.
        chosen = _active_choice(session_id)
        by_id = {str(b["id"]): b for b in blocks}
        if chosen == _NEWEST:
            current = blocks[-1] if blocks else None
            if current is not None:
                _set_active(session_id, str(current["id"]))
        elif chosen == "":
            current = None
        elif chosen in by_id:
            current = by_id[chosen]
        else:
            current = guess

        pairs = block_columns.pairs(blocks)
        # Each card's head, in order: where «Τέλος άσκησης» goes next.
        heads: list[str] = []
        for block in blocks:
            pair_key = str(block.get("superset_id") or "")
            head = str(pairs[pair_key][0]["id"]) if pair_key in pairs else str(block["id"])
            if head not in heads:
                heads.append(head)
        following = {head: (heads[i + 1] if i + 1 < len(heads) else "") for i, head in enumerate(heads)}

        drawn: set[str] = set()
        for block in blocks:
            exercise_id = str(block.get("exercise_id") or "")
            pair_key = str(block.get("superset_id") or "")
            if pair_key in pairs:
                if pair_key in drawn:
                    continue
                drawn.add(pair_key)
                pair = pairs[pair_key][:2]
                _superset_card(
                    gym_id, session_id, athlete_id, pair,
                    [_resolve_exercise(gym_id, catalogue, canonical, str(b.get("exercise_id") or "")) for b in pair],
                    by_block, [last_of(b) for b in pair], names, session.get("logged_by"), today,
                    newest=current in pair, following=following.get(str(pair[0]["id"]), ""),
                )
                continue
            _block_card(
                gym_id,
                session_id,
                athlete_id,
                block,
                _resolve_exercise(gym_id, catalogue, canonical, exercise_id),
                by_block.get(str(block["id"]), []),
                last_of(block),
                names,
                session.get("logged_by"),
                today,
                newest=block is current,
                following=following.get(str(block["id"]), ""),
            )
        if renewed:
            # Only a full run can hand the browser its new cookie.
            st.rerun()

    cards()

    with recap_slot:
        _recap(gym_id, athlete_id, session, names, today)

    _picker(
        gym_id,
        session_id,
        athlete_id,
        _next_position(blocks),
        # Canonical ids: a movement already on the screen under the id it was
        # merged into must not be offered again under the old one.
        {canonical.get(raw, raw) for raw in raw_ids},
    )
    st.divider()
    logged = sum(len(value) for value in by_block.values())
    st.caption(
        f"{len(blocks)} ασκήσεις · {logged} σετ"
        if len(blocks) != 1
        else f"1 άσκηση · {logged} σετ"
    )

    # Below the picker and a divider, and never beside a set form: this is the
    # one button on the screen a coach must not hit with the thumb that was
    # aiming at «Καταχώρηση σετ».
    if st.button("Τέλος προπόνησης", key="log_finish"):
        try:
            ok = _finish_session(gym_id, session)
        except Exception as exc:
            st.error("Η προπόνηση δεν έκλεισε.")
            st.caption(str(exc))
            return
        if not ok:
            # An UPDATE that no policy let through matches zero rows and reports
            # success, so silence here would be a workout the coach believes is
            # closed and the database still calls active.
            st.error("Η προπόνηση δεν έκλεισε. Δοκίμασε ξανά.")
            return
        st.session_state.pop("session_id", None)
        # Finished is off the tabs. With a second athlete still training, the
        # screen goes straight to them: the finished page would put the coach
        # one tap away from the workout they are standing next to.
        after = open_workouts.close(session_id)
        if after:
            nav.open_workout(after["session_id"], after["athlete"])
            ui.notice(
                _NOTICE, "ok",
                f"✓ Ολοκληρώθηκε: {athlete.get('full_name') or ''}. "
                f"Συνεχίζεις με {after['athlete'].get('full_name') or ''}.",
            )
        else:
            st.session_state[_FINISHED] = {"session_id": session_id, "athlete_id": athlete_id}
        # A finished workout must not be what a reconnect reopens — or worse,
        # a fresh empty one started in its place.
        nav.remember(None)
        # A finished workout is the moment Πρόοδος has something new to show,
        # and it keeps the history it read for five minutes.
        from views import progress

        progress._history.clear(gym_id, athlete_id)
        history.forget(gym_id, athlete_id)
        # A pending «Αναίρεση» would otherwise be drawn over «ολοκληρώθηκε» and
        # silently change the summary under the coach.
        ui.clear_undo(_NOTICE)
        _clear_workout_caches(gym_id, session_id)
        st.rerun()


# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Two or three athletes at once
# ---------------------------------------------------------------------------


def _switch_tab(key: str) -> None:
    chosen = st.session_state.get(key)
    entry = next((e for e in open_workouts.listed() if e["session_id"] == chosen), None)
    if entry:
        nav.open_workout(entry["session_id"], entry["athlete"])


def _close_tab(session_id: str) -> None:
    """Off the tabs, not finished: it stays active and «Συνέχεια» on the sheet reopens it."""
    after = open_workouts.close(session_id)
    if after:
        nav.open_workout(after["session_id"], after["athlete"])


def _add_athlete_tab(gym_id: str, key: str) -> None:
    from views import athletes as athletes_view

    chosen = st.session_state.get(key)
    athlete = next((a for a in athletes_view._athletes(gym_id) if str(a["id"]) == chosen), None)
    if athlete:
        # Their workout already open today is the one to continue; otherwise no
        # session id, and render() starts this athlete's own, on their own sheet.
        try:
            today_row = athletes_view._todays_session(gym_id, str(athlete["id"]))
        except Exception:
            today_row = None
        active = today_row and (today_row.get("status") or "") == "active"
        nav.open_workout(str(today_row["id"]) if active else None, athlete)
    st.session_state.pop(key, None)


def _workout_tabs(gym_id: str, current: str | None) -> None:
    """One tab per athlete in a personal session for two or three, and «+ Αθλητής».

    Each tab is that athlete's own workout; switching is one tap and never
    moves a set from one sheet to another.
    """
    entries = open_workouts.listed()
    # Two or more, or — on the page after «Τέλος» / a deletion — anyone still
    # training, so the coach is one tap from them.
    if len(entries) >= 2 or (current is None and entries):
        names = {e["session_id"]: str(e["athlete"].get("full_name") or fmt.EMPTY) for e in entries}
        key = f"log_tabs_{current or 'none'}"
        st.session_state[key] = current
        st.segmented_control(
            "Ανοιχτές προπονήσεις",
            options=[e["session_id"] for e in entries],
            format_func=lambda sid: names.get(sid, fmt.EMPTY),
            key=key,
            on_change=_switch_tab,
            args=(key,),
            label_visibility="collapsed",
        )
    if current is None:
        return
    add_col, close_col = st.columns(2)
    with add_col:
        with st.popover("+ Αθλητής", key="log_tab_add_pop", use_container_width=True):
            st.caption("Περσοναλ για 2–3: κάθε αθλητής γράφεται στη δική του καρτέλα.")
            from views import athletes as athletes_view

            try:
                roster = athletes_view._athletes(gym_id)
            except Exception as exc:
                st.error("Οι αθλητές δεν φορτώθηκαν.")
                st.caption(str(exc))
                roster = []
            taken = {str(e["athlete"].get("id")) for e in entries}
            options = [str(a["id"]) for a in roster if str(a["id"]) not in taken]
            by_id = {str(a["id"]): str(a.get("full_name") or fmt.EMPTY) for a in roster}
            pick_key = "log_tab_add_pick"
            st.selectbox(
                "Αθλητής",
                options=options,
                index=None,
                format_func=lambda aid: by_id.get(aid, fmt.EMPTY),
                placeholder="Διάλεξε αθλητή",
                key=pick_key,
            )
            st.button(
                "Άνοιγμα προπόνησης",
                key="log_tab_add_go",
                type="primary",
                disabled=not st.session_state.get(pick_key),
                on_click=_add_athlete_tab,
                args=(gym_id, pick_key),
            )
    if len(entries) >= 2:
        with close_col:
            st.button(
                "Κλείσιμο καρτέλας",
                key=f"log_tab_close_{current}",
                help="Η προπόνηση μένει ανοιχτή· τη βρίσκεις στον αθλητή.",
                on_click=_close_tab,
                args=(current,),
                use_container_width=True,
            )


def render() -> None:
    gym_id = db.gym_id()
    if not gym_id:
        st.header("Προπόνηση")
        st.info("Ο λογαριασμός σου δεν ανήκει ακόμη σε γυμναστήριο.")
        return

    nav.recall(gym_id)
    open_workouts.recall(gym_id)
    athlete = st.session_state.get("athlete")
    if not isinstance(athlete, dict) or not athlete.get("id"):
        # Navigation state is written by four different screens, so a malformed
        # value is dropped rather than carried into a query.
        st.session_state.pop("athlete", None)
        # After a crash or on another device: this coach's unfinished workouts
        # come back by themselves, every one as a tab. Once per browser
        # session, so leaving them on purpose is not undone.
        if not st.session_state.get(_AUTO_RESUMED):
            st.session_state[_AUTO_RESUMED] = True
            mine = open_workouts.unfinished_of_mine(gym_id)
            if mine:
                open_workouts.resume(mine)
                ui.notice(_NOTICE, "ok", "Συνέχεια: " + ", ".join(
                    str(e["athlete"].get("full_name") or "") for e in mine))
                st.rerun()
        st.header("Προπόνηση")
        st.info("Διάλεξε πρώτα αθλητή από τους «Αθλητές».")
        if st.button("Στους αθλητές", key="log_pick_athlete", type="primary"):
            _go_to("athletes")
        return

    athlete_id = str(athlete["id"])
    # In a container, so its place is there with or without a message. Drawn bare,
    # «✓ 80×8» pushed every element one place down: the browser then held the
    # old open card and a second, still empty one until the run ended.
    with st.container():
        ui.flush_notice(_NOTICE)
        ui.flush_undo(_NOTICE, lambda payload: _undo_restore(gym_id, payload), scope=athlete_id)

    finished = st.session_state.get(_FINISHED)
    if isinstance(finished, dict):
        # The page after «Τέλος» still shows who else is mid-workout.
        _workout_tabs(gym_id, None)
    stored = str(st.session_state.get("session_id") or "")
    if isinstance(finished, dict) and stored and stored != str(finished.get("session_id") or ""):
        # The screen was handed a workout — reopened from Αθλητές, started from
        # Πρόγραμμα — and the stop-state is about an older one. lib/nav.py
        # clears it on every hand-over; this is the belt for a caller that
        # writes session_id by hand.
        st.session_state.pop(_FINISHED, None)
        finished = None
    if isinstance(finished, dict) and str(finished.get("athlete_id")) == athlete_id:
        if finished.get("deleted"):
            _deleted_screen(gym_id, athlete, finished)
        else:
            _finished_screen(gym_id, athlete, finished)
        return
    # Someone else's finished workout: the coach has moved on to another athlete.
    st.session_state.pop(_FINISHED, None)

    session = _open_or_reuse(gym_id, athlete_id)
    if session is None:
        return

    nav.remember(athlete_id, str(session["id"]))
    open_workouts.register(athlete, str(session["id"]))
    _workout_tabs(gym_id, str(session["id"]))
    _workout(gym_id, athlete, session)

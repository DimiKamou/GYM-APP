"""An athlete's past workouts, read once and drawn the same way on every screen.

The log screen, the athlete sheet and Πρόοδος all show past workouts as the same
box: the day and the coach, one line per exercise in the owner's words, and a
«Λεπτομέρειες» fold with every set, who typed it, and every comment. One reader
and one box, so the three screens never disagree about what happened.

Also the month calendar, where a day the athlete trained opens that workout.
"""

from __future__ import annotations

import calendar as _calendar
from datetime import date, datetime
from html import escape
from typing import Any, Callable

import streamlit as st

from lib import blocks as block_columns
from lib import auth, db, fmt, recap
from lib.exercises import columns, equipment_of

WORKOUTS = 3
# Sessions read to find three that had a set done in them: a workout opened and
# left empty is skipped rather than shown as a blank box.
_LOOKBACK = 12
# How many past workouts a list offers to pick from.
PICK_FROM = 40
# Ids per `in_(...)` filter; the list travels in the URL.
_CHUNK = 60

_SESSION_COLUMNS = "id, local_date, started_at, status, logged_by, credited_to, title, notes"


def _order(local_date: Any, started_at: Any, session_id: Any) -> tuple[date, datetime, str]:
    """(gym day, instant, id): the total order every "before this one" uses."""
    day = fmt.parse_local_date(local_date) or date.min
    instant = fmt.parse_instant(started_at) or datetime.min.replace(tzinfo=None)
    if instant.tzinfo is not None:
        instant = instant.replace(tzinfo=None)
    return (day, instant, str(session_id or ""))


def _in(client: Any, table: str, select: str, gym_id: str, column: str, ids: list[str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for start in range(0, len(ids), _CHUNK):
        query = client.table(table).select(select).in_(column, ids[start : start + _CHUNK])
        if gym_id:
            query = query.eq("gym_id", gym_id)
        rows += query.is_("deleted_at", "null").execute().data or []
    return rows


def _read(
    gym_id: str,
    athlete_id: str,
    before: tuple[str, str, str] | None,
) -> list[dict[str, Any]]:
    client = db.client()
    query = (
        client.table("sessions")
        .select(_SESSION_COLUMNS)
        .eq("gym_id", gym_id)
        .eq("athlete_id", athlete_id)
        .is_("deleted_at", "null")
    )
    # Bounded at the open workout's day BEFORE the limit: a workout reopened
    # from a month ago otherwise spent the whole window on the sessions after it.
    if before and before[0]:
        query = query.lte("local_date", before[0])
    sessions = (
        query.order("local_date", desc=True)
        .order("started_at", desc=True)
        .order("id", desc=True)
        .limit(_LOOKBACK + 1)
        .execute()
        .data
        or []
    )
    if before:
        limit = _order(*before)
        sessions = [
            row for row in sessions
            if str(row.get("id")) != before[2]
            and _order(row.get("local_date"), row.get("started_at"), row.get("id")) < limit
        ]
    return _assemble(client, gym_id, sessions[:_LOOKBACK], WORKOUTS)


def _groups_of(client: Any, exercise_ids: list[str]) -> tuple[dict[str, str], dict[str, str]]:
    """(exercise -> its primary group's name, every group's name); empty when they cannot be read,
    because a group only names what was already read."""
    try:
        links = _in(client, "exercise_muscles", "exercise_id, muscle_group_id, role, deleted_at",
                    "", "exercise_id", exercise_ids)
        named = (
            client.table("muscle_groups")
            .select("id, name_el, name_en")
            .is_("deleted_at", "null")
            .execute()
            .data
            or []
        )
        return recap.primary_groups(links, named), recap.group_names(named)
    except Exception:
        return {}, {}


def _assemble(
    client: Any, gym_id: str, sessions: list[dict[str, Any]], limit: int | None
) -> list[dict[str, Any]]:
    """Sessions -> workouts with their blocks, sets, names and groups, in the order given.

    A session with no set done is skipped: an opened-and-abandoned workout is
    not a workout. `limit` stops after that many; None keeps them all.
    """
    if not sessions:
        return []

    blocks = _in(
        client, "blocks",
        block_columns.columns(gym_id, "id, session_id, exercise_id, position, equipment, note"),
        gym_id, "session_id", [str(row["id"]) for row in sessions],
    )
    if not blocks:
        return []
    sets = recap.performed(_in(
        client, "sets",
        "id, block_id, position, kind, load_kg, reps, seconds, meters, note, done_at, created_by",
        gym_id, "block_id", [str(block["id"]) for block in blocks],
    ))
    session_of_block = {str(b["id"]): str(b.get("session_id")) for b in blocks}

    picked: list[dict[str, Any]] = []
    for row in sessions:
        session_id = str(row["id"])
        own_sets = [s for s in sets if session_of_block.get(str(s.get("block_id"))) == session_id]
        if not own_sets:
            continue
        picked.append({
            "session": row,
            "blocks": [b for b in blocks if str(b.get("session_id")) == session_id],
            "sets": own_sets,
        })
        if limit is not None and len(picked) == limit:
            break
    if not picked:
        return []

    # Names and groups for exactly these blocks, deleted rows included: a block
    # logged before the catalogue changed still has to read with its name.
    ids = sorted({str(b.get("exercise_id")) for w in picked for b in w["blocks"] if b.get("exercise_id")})
    found: list[dict[str, Any]] = []
    for chunk in range(0, len(ids), _CHUNK):
        found += (
            client.table("exercises")
            .select(columns(gym_id, "id, name_el, name_en, merged_into_id, equipment"))
            .in_("id", ids[chunk : chunk + _CHUNK])
            .execute()
            .data
            or []
        )
    targets = sorted({
        str(r["merged_into_id"]) for r in found
        if r.get("merged_into_id") and str(r["merged_into_id"]) not in {str(x["id"]) for x in found}
    })
    for start in range(0, len(targets), _CHUNK):
        found += (
            client.table("exercises")
            .select(columns(gym_id, "id, name_el, name_en, merged_into_id, equipment"))
            .in_("id", targets[start : start + _CHUNK])
            .execute()
            .data
            or []
        )
    exercises = {str(r["id"]): r for r in found}

    groups, names_of_groups = _groups_of(client, sorted(exercises))

    for workout in picked:
        workout["exercises"] = exercises
        workout["groups"] = groups
        workout["group_names"] = names_of_groups
    return picked


@st.cache_data(ttl=1800, show_spinner=False)
def _before(gym_id: str, athlete_id: str, before: tuple[str, str, str]) -> list[dict[str, Any]]:
    # Long: nothing typed into the open workout changes the ones before it.
    return _read(gym_id, athlete_id, before)


@st.cache_data(ttl=60, show_spinner=False)
def _latest(gym_id: str, athlete_id: str) -> list[dict[str, Any]]:
    # Short: the athlete sheet must show the workout that was just logged.
    return _read(gym_id, athlete_id, None)


def last_workouts(
    gym_id: str, athlete_id: str, before: tuple[str, str, str] | None = None
) -> list[dict[str, Any]]:
    """The athlete's last three workouts that had a set done, newest first.

    `before` is (local_date, started_at, id) of an open workout: only workouts
    strictly before it count, so a workout reopened from last week does not
    summarise the ones after it. None: the latest three, whatever they are.
    """
    if before:
        return _before(gym_id, athlete_id, before)
    return _latest(gym_id, athlete_id)


@st.cache_data(ttl=120, show_spinner=False)
def workouts_between(gym_id: str, athlete_id: str, first: date, last: date) -> list[dict[str, Any]]:
    """Every workout with a set done between two gym days, inclusive, newest first.

    For the calendar: a month is at most a few dozen sessions, so unlike the
    last three there is no lookback to bound.
    """
    client = db.client()
    sessions = (
        client.table("sessions")
        .select(_SESSION_COLUMNS)
        .eq("gym_id", gym_id)
        .eq("athlete_id", athlete_id)
        .is_("deleted_at", "null")
        .gte("local_date", first.isoformat())
        .lte("local_date", last.isoformat())
        .order("local_date", desc=True)
        .order("started_at", desc=True)
        .order("id", desc=True)
        .execute()
        .data
        or []
    )
    return _assemble(client, gym_id, sessions, None)


@st.cache_data(ttl=60, show_spinner=False)
def recent_sessions(gym_id: str, athlete_id: str) -> list[dict[str, Any]]:
    """The athlete's latest workouts by name only, newest first, for a list to pick one from.

    Four small reads, not workouts_between()'s twenty for a year of sets: the
    list sits on the athlete's sheet, which has to open fast whether or not it is
    used. Each session carries `groups` («Στήθος · Τρικέφαλοι»), because forty
    dates by the same coach are not a choice. `workout_of` reads the one picked.
    """
    client = db.client()
    sessions = (
        client.table("sessions")
        .select(_SESSION_COLUMNS)
        .eq("gym_id", gym_id)
        .eq("athlete_id", athlete_id)
        .is_("deleted_at", "null")
        .order("local_date", desc=True)
        .order("started_at", desc=True)
        .order("id", desc=True)
        .limit(PICK_FROM)
        .execute()
        .data
        or []
    )
    if not sessions:
        return []
    blocks = recap._ordered(_in(
        client, "blocks", block_columns.columns(gym_id, "id, session_id, exercise_id, position"),
        gym_id, "session_id", [str(s["id"]) for s in sessions]))
    groups, group_names = _groups_of(client, sorted({str(b.get("exercise_id")) for b in blocks}))
    trained: dict[str, list[str]] = {}
    for block in blocks:
        trained.setdefault(str(block.get("session_id")), []).append(
            group_names.get(str(block.get("muscle_group_id") or ""))
            or groups.get(str(block.get("exercise_id")), ""))
    return [dict(s, groups=recap.groups_label(trained[str(s["id"])]))
            for s in sessions if str(s["id"]) in trained]


@st.cache_data(ttl=120, show_spinner=False)
def workout_of(gym_id: str, session: dict[str, Any]) -> dict[str, Any] | None:
    """One session with everything done in it; None when no set was."""
    found = _assemble(db.client(), gym_id, [session], 1)
    return found[0] if found else None


def groups_in(workout: dict[str, Any]) -> str:
    """«Στήθος · Τρικέφαλοι» for an assembled workout: only what a set was done of."""
    done = {str(s.get("block_id")) for s in workout["sets"]}
    names, primary = workout.get("group_names") or {}, workout.get("groups") or {}
    return recap.groups_label([
        names.get(str(b.get("muscle_group_id") or "")) or primary.get(str(b.get("exercise_id")), "")
        for b in recap._ordered(workout["blocks"]) if str(b["id"]) in done
    ])


def forget(gym_id: str, athlete_id: str) -> None:
    """A workout of this athlete changed: the sheet's latest three are stale."""
    _latest.clear(gym_id, athlete_id)
    recent_sessions.clear(gym_id, athlete_id)
    workout_of.clear()
    # Every month of this athlete: which one the workout fell in is not known here.
    workouts_between.clear()


# ---------------------------------------------------------------------------
# The box
# ---------------------------------------------------------------------------

def _set_detail(row: dict[str, Any], names: dict[str, str], session_author: Any) -> str:
    kind = str(row.get("kind") or "weight_reps")
    line = fmt.format_set(row, kind)
    author = row.get("created_by")
    if author and str(author) != str(session_author or ""):
        line = f"{line} · {fmt.author_of(names, author)}"
    note = (row.get("note") or "").strip()
    if note:
        line = f"{line} — {note}"
    return line


def workout_box(
    workout: dict[str, Any],
    names: dict[str, str],
    today: date,
    key: str,
    action: tuple[str, Callable[[], None]] | None = None,
    folded_details: bool = True,
) -> None:
    """One past workout: always its summary, and a fold with everything else.

    The summary is the day, the coach and a line per exercise — the five-second
    read. «Λεπτομέρειες» opens every set, who typed it, and every comment on the
    sets, the exercises and the workout. `action` is a (label, callback) button
    inside the fold, e.g. reopening the workout to correct it.
    """
    session = workout["session"]
    exercises = workout.get("exercises") or {}
    groups = workout.get("groups") or {}
    blocks = workout["blocks"]
    sets = workout["sets"]
    with st.container(border=True):
        heading = recap.workout_heading(session, names, today)
        if str(session.get("status") or "") == "active":
            heading += " · σε εξέλιξη"
        st.markdown("**" + fmt.md(heading) + "**")
        lines = recap.workout_lines(blocks, sets, exercises, groups, workout.get("group_names"))
        st.markdown("\n".join(f"- {fmt.md(line)}" for line in lines))

        with (st.expander("Λεπτομέρειες") if folded_details else st.container()):
            by_block: dict[str, list[dict[str, Any]]] = {}
            for row in sets:
                by_block.setdefault(str(row.get("block_id")), []).append(row)
            author = session.get("logged_by")
            for block in sorted(blocks, key=lambda b: (fmt.integer(b.get("position")) or 0, str(b.get("id")))):
                rows = recap._ordered(by_block.get(str(block.get("id")), []))
                note = (block.get("note") or "").strip()
                if not rows and not note:
                    continue
                exercise = exercises.get(str(block.get("exercise_id") or ""))
                target = str((exercise or {}).get("merged_into_id") or "")
                if target in exercises:
                    exercise = exercises[target]
                gear = equipment_of(exercise, str(block.get("equipment") or ""))
                title = fmt.exercise_name(exercise) + (f" · {gear}" if gear else "")
                details = [f"**{fmt.md(title)}**"]
                details += [
                    f"{n}\\. {fmt.md(_set_detail(row, names, author))}" for n, row in enumerate(rows, 1)
                ]
                st.markdown("  \n".join(details))
                if note:
                    st.caption("💬 " + fmt.md(note))
            session_notes = (session.get("notes") or "").strip()
            if session_notes:
                st.info(fmt.md(session_notes))
            logged = fmt.author_of(names, session.get("logged_by"))
            credited = session.get("credited_to")
            if credited and credited != session.get("logged_by"):
                st.caption(f"Γράφτηκε από {fmt.md(logged)}.")
            if action is not None:
                label, callback = action
                if st.button(label, key=f"{key}_action"):
                    callback()


# Exercises on a card before «+N ακόμα»: the set forms are under the cards, and a
# long workout in full would push them off a tablet.
_CARD_LINES = 5


def _card_html(workout: dict[str, Any], names: dict[str, str], today: date) -> str:
    session = workout["session"]
    day = fmt.parse_local_date(session.get("local_date"))
    who = fmt.author_of(names, session.get("credited_to") or session.get("logged_by"))
    title = str(session.get("title") or "").strip()
    lines = recap.card_lines(workout["blocks"], workout["sets"], workout.get("exercises") or {})
    parts = [
        f"<div class='th-wk-day'>{escape(fmt.format_day(day, today) if day else fmt.EMPTY)}</div>",
        f"<div class='th-wk-who'>{escape(who)}</div>",
    ]
    if str(session.get("status") or "") == "active":
        parts.append("<div class='th-wk-live'>σε εξέλιξη</div>")
    if title:
        parts.append(f"<div class='th-wk-who'>{escape(title)}</div>")
    parts += [
        f"<div class='th-wk-ex'>{escape(name)}</div><div class='th-wk-sets'>{escape(sets)}</div>"
        for name, sets in lines[:_CARD_LINES]
    ]
    if len(lines) > _CARD_LINES:
        parts.append(f"<div class='th-wk-who'>+{len(lines) - _CARD_LINES} ακόμα</div>")
    return "<div class='th-wk'>" + "".join(parts) + "</div>"


@st.dialog("Προπόνηση", width="medium")
def _pop_up(
    workout: dict[str, Any],
    names: dict[str, str],
    today: date,
    key: str,
    action: tuple[str, Callable[[], None]] | None,
) -> None:
    if action is not None:
        # Its button writes, and a pop-up is a fragment: no gate has run.
        auth.renew()
    workout_box(workout, names, today, key, action, folded_details=False)


@st.fragment
def boxes(
    workouts: list[dict[str, Any]],
    names: dict[str, str],
    today: date,
    key: str,
    action: Callable[[dict[str, Any]], tuple[str, Callable[[], None]] | None] | None = None,
) -> None:
    """The workouts as tall cards side by side, each opening a pop-up with everything in it.

    Side by side so one exercise's kilos are read across three workouts without
    a tap. A fragment: opening one must not redraw the set forms below it.
    """
    opened = None
    with st.container(key=f"{key}_cards", horizontal=True, wrap=False, gap="small"):
        for n, workout in enumerate(workouts):
            day = fmt.parse_local_date(workout["session"].get("local_date"))
            with st.container(key=f"{key}_{n}_card", border=True, height="stretch", gap=None):
                st.markdown(_card_html(workout, names, today), unsafe_allow_html=True)
                # Laid over the whole card by the CSS below: the card is the target.
                if st.button(f"Προπόνηση {fmt.format_day(day, today) if day else ''}".strip(),
                             key=f"{key}_{n}_open"):
                    opened = n
    cards, button = f".st-key-{key}_cards", f"{key}_cards [class*='_open']"
    st.markdown(
        "<style>"
        f"{cards}{{align-items:stretch !important}}"
        f"{cards} > div,{cards} [class*='_card']{{min-width:0;flex:1 1 0;height:auto}}"
        f"{cards} [class*='_card']{{position:relative;padding:.6rem;background:#151312}}"
        # Streamlit pulls a markdown block up by a paragraph margin: the last
        # line ran over the card's border.
        f"{cards} [data-testid='stMarkdownContainer']{{margin-bottom:0 !important}}"
        f".st-key-{button}{{position:absolute;inset:0;width:100% !important;height:100%}}"
        f".st-key-{button} *{{width:100%;height:100%;min-height:100%}}"
        # Transparent, not opacity:0 — the focus ring has to show.
        f".st-key-{button} button{{background:transparent !important;border-color:transparent;color:transparent !important}}"
        ".th-wk{font-size:.8rem;line-height:1.3;overflow-wrap:anywhere}"
        ".th-wk-day{font-size:1rem;font-weight:700}"
        ".th-wk-who{opacity:.7}"
        ".th-wk-live{color:#2DD4BF}"
        ".th-wk-ex{margin-top:.4rem;opacity:.85}"
        ".th-wk-sets{font-weight:700}"
        "</style>",
        unsafe_allow_html=True,
    )
    if opened is not None:
        workout = workouts[opened]
        _pop_up(workout, names, today, f"{key}_{opened}", action(workout) if action else None)


# ---------------------------------------------------------------------------
# The calendar
# ---------------------------------------------------------------------------

_DAY_HEADS = ("Δ", "Τ", "Τ", "Π", "Π", "Σ", "Κ")


def month_grid(
    workouts: list[dict[str, Any]],
    year: int,
    month: int,
    names: dict[str, str],
    today: date,
    key: str,
) -> None:
    """The month as rows of seven; a day with a workout opens it as a pop-up.

    Widgets rather than an HTML table, because a day has to answer a tap.
    One horizontal container per week keeps the seven side by side on a
    phone, where st.columns would stack them into one column of 31.
    """
    by_day: dict[date, list[dict[str, Any]]] = {}
    for workout in workouts:
        day = fmt.parse_local_date(workout["session"].get("local_date"))
        if day:
            by_day.setdefault(day, []).append(workout)

    with st.container(key=f"{key}_cal", gap="xxsmall"):
        head = st.container(horizontal=True, wrap=False, gap="xxsmall")
        for name in _DAY_HEADS:
            head.markdown(f"<div class='th-cal-head'>{name}</div>", width="stretch",
                          unsafe_allow_html=True)
        for n, week in enumerate(_calendar.Calendar(firstweekday=0).monthdatescalendar(year, month)):
            row = st.container(horizontal=True, wrap=False, gap="xxsmall", vertical_alignment="center")
            for day in week:
                done = by_day.get(day) if day.month == month else None
                if done:
                    with row.popover(str(day.day), width="stretch", type="primary",
                                     key=f"{key}_{day.isoformat()}"):
                        for i, workout in enumerate(done):
                            workout_box(workout, names, today, f"{key}_{day.isoformat()}_{i}",
                                        folded_details=False)
                    continue
                classes = "th-cal-day" + (" out" if day.month != month else "") + (
                    " today" if day == today else "")
                row.markdown(f"<div class='{classes}'>{day.day}</div>", width="stretch",
                             unsafe_allow_html=True)
    st.markdown(
        "<style>"
        f".st-key-{key}_cal .th-cal-head{{text-align:center;font-size:.75rem;font-weight:600;opacity:.6;"
        "line-height:1.5rem;min-height:1.5rem}"
        f".st-key-{key}_cal .th-cal-day{{text-align:center;line-height:2.75rem;min-height:2.75rem}}"
        f".st-key-{key}_cal .th-cal-day.out{{opacity:.3}}"
        f".st-key-{key}_cal .th-cal-day.today{{outline:2px solid #2DD4BF;outline-offset:-4px;border-radius:.5rem}}"
        # Streamlit pulls a markdown block up by a paragraph margin, which in a
        # row that scrolls its overflow cut the weekday letters down to a dash.
        f".st-key-{key}_cal div:has(> .th-cal-head),.st-key-{key}_cal div:has(> .th-cal-day)"
        "{margin-bottom:0 !important}"
        # The chevron eats half of a seventh of a phone; the day number is the label.
        f".st-key-{key}_cal [data-testid='stPopoverButton'] [data-testid='stIconMaterial']{{display:none}}"
        f".st-key-{key}_cal [data-testid='stPopoverButton']{{padding-left:0;padding-right:0;min-width:0}}"
        "</style>",
        unsafe_allow_html=True,
    )

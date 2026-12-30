"""A workout in the words a coach uses: «Στήθος · Bench Press · Μπάρα · 3×12 · 60 kg».

One module for the two places that summarise past workouts — the log screen's
last three, and Πρόοδος's week or month — so the same workout never reads two
ways on two screens.

"3×12 · 60 kg" is sets × reps, then the load: the owner's own way of saying it.
The set lines inside a workout say "60×12", load × reps, and the explicit "kg"
here is what keeps the two from being read as each other.

Pure: no I/O, no Streamlit. The rows come from whichever screen read them.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from lib import fmt
from lib.exercises import equipment_of

WEEK = "week"
MONTH = "month"

# Between a number and its unit, so a phone never wraps «60» onto one line and
# «kg» onto the next.
_NBSP = "\u00a0"

WEEKDAYS_EL = ("Δευτέρα", "Τρίτη", "Τετάρτη", "Πέμπτη", "Παρασκευή", "Σάββατο", "Κυριακή")

# Nominative, for a month standing on its own as a heading («Οκτώβριος 2026»);
# fmt.MONTHS_EL is the short form that goes after a day number.
MONTHS_FULL_EL = (
    "Ιανουάριος", "Φεβρουάριος", "Μάρτιος", "Απρίλιος", "Μάιος", "Ιούνιος",
    "Ιούλιος", "Αύγουστος", "Σεπτέμβριος", "Οκτώβριος", "Νοέμβριος", "Δεκέμβριος",
)


# ---------------------------------------------------------------------------
# Sets
# ---------------------------------------------------------------------------

def performed(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Sets that were done. `done_at is null` is a prescription, never a lift."""
    return [row for row in rows if row.get("done_at")]


def _ordered(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # (position, id), never position alone: two offline inserts can mint the
    # same position.
    return sorted(rows, key=lambda r: (fmt.integer(r.get("position")) or 0, str(r.get("id"))))


def _identity(row: dict[str, Any]) -> str:
    # What a set prints as, not its raw columns: a bodyweight set stored with
    # load 0 and the next with no load both read «×10», and «1×10, 1×10, 1×10»
    # looks like three different sets on a line that says «3×10» on the card.
    return _run(1, row)


def _kg(load: float) -> str:
    return f"{fmt.format_weight(load)}{_NBSP}kg"


def _run(count: int, row: dict[str, Any]) -> str:
    """`count` identical sets: «3×12 · 60 kg», «3×10 · +10 kg», «2×45 δευτ.»."""
    kind = row.get("kind")
    load = fmt.decimal(row.get("load_kg"))
    reps = fmt.integer(row.get("reps"))

    if kind == "weight_reps":
        if reps is not None and load is not None:
            return f"{count}×{reps} · {_kg(load)}"
        if reps is not None:
            return f"{count}×{reps}"
        if load is not None:
            return f"{count} σετ · {_kg(load)}"
        return f"{count} σετ"

    if kind == "bodyweight":
        if reps is None:
            return f"{count} σετ"
        if load is not None and load > 0:
            return f"{count}×{reps} · +{_kg(load)}"
        return f"{count}×{reps}"

    if kind == "duration":
        seconds = fmt.integer(row.get("seconds"))
        if seconds is None or seconds < 0:
            return f"{count} σετ"
        held = f"{count}×{fmt.format_duration(seconds)}".replace(" ", _NBSP)
        return f"{held} · {_kg(load)}" if load is not None and load > 0 else held

    if kind == "distance":
        meters = fmt.decimal(row.get("meters"))
        if meters is None or meters < 0:
            return f"{count} σετ"
        return f"{count}×{fmt.format_distance(meters)}".replace(" ", _NBSP)

    return f"{count} σετ"


def _single(row: dict[str, Any]) -> str:
    """One set the way the set lines say it: «60×12» is kilos × reps."""
    kind = row.get("kind")
    load = fmt.decimal(row.get("load_kg"))
    reps = fmt.integer(row.get("reps"))
    if kind == "weight_reps":
        if reps is not None and load is not None:
            return f"{fmt.format_weight(load)}×{reps}"
        if reps is not None:
            return f"×{reps}"
        if load is not None:
            return _kg(load)
        return fmt.EMPTY
    if kind == "bodyweight":
        if reps is None:
            return fmt.EMPTY
        if load is not None and load > 0:
            return f"+{fmt.format_weight(load)}×{reps}"
        return f"×{reps}"
    if kind == "duration" and load is not None and load > 0:
        seconds = fmt.integer(row.get("seconds"))
        if seconds is not None and seconds >= 0:
            return f"{_kg(load)}×{fmt.format_duration(seconds)}".replace(" ", _NBSP)
    # Time and distance read the same alone as in a run of one.
    return _run(1, row).split("×", 1)[-1]


def sets_summary(rows: list[dict[str, Any]]) -> str:
    """Performed sets, in the order they were done, the two ways the owner writes them.

    All alike: «3×12 · 60 kg» — sets × reps, then the load. Not all alike, or a
    single set: every set as kilos × reps, «60×12, 65×10, 70×8», because a
    pyramid summed into "3 σετ · 60–70 kg" loses which weight went with which
    reps, and that is the number the coach loads.
    """
    done = _ordered(performed(rows))
    if not done:
        return ""
    if len(done) > 1 and all(_identity(row) == _identity(done[0]) for row in done):
        return _run(len(done), done[0])
    return ", ".join(_single(row) for row in done)


# ---------------------------------------------------------------------------
# Workouts
# ---------------------------------------------------------------------------

def group_names(groups: list[dict[str, Any]]) -> dict[str, str]:
    """Muscle group id -> its name («Στήθος»)."""
    return {str(g["id"]): str(g.get("name_el") or g.get("name_en") or "") for g in groups if g.get("id")}


def primary_groups(
    links: list[dict[str, Any]], groups: list[dict[str, Any]]
) -> dict[str, str]:
    """Exercise id -> the name of its primary muscle group («Στήθος»)."""
    names = {str(g["id"]): str(g.get("name_el") or g.get("name_en") or "") for g in groups if g.get("id")}
    out: dict[str, str] = {}
    for link in links:
        if link.get("role") != "primary" or link.get("deleted_at"):
            continue
        name = names.get(str(link.get("muscle_group_id") or ""))
        if name:
            out.setdefault(str(link.get("exercise_id") or ""), name)
    return out


def block_parts(
    exercise: dict[str, Any] | None, block: dict[str, Any], rows: list[dict[str, Any]]
) -> tuple[str, str] | None:
    """(«Bench Press · Μπάρα», «3×12 · 60 kg»), or None for a block with nothing done.

    The όργανο is the block's own, else what the exercise fixes; for an
    exercise that offers a choice and a block that never said, nothing — a
    guessed «Μπάρα» on 40 kg of dumbbells is the misread the column prevents.
    """
    sets = sets_summary(rows)
    if not sets:
        return None
    name = fmt.exercise_name(exercise)
    # The block's own record of the tool stands even when its exercise row could
    # not be read: «— · Μπάρα · 1×8 · 80 kg» still says what the bar held.
    gear = equipment_of(exercise, str(block.get("equipment") or ""))
    return (f"{name} · {gear}" if gear else name), sets


def workout_lines(
    blocks: list[dict[str, Any]],
    sets: list[dict[str, Any]],
    exercises_by_id: dict[str, dict[str, Any]],
    groups_by_exercise: dict[str, str],
    group_names: dict[str, str] | None = None,
) -> list[str]:
    """One line per exercise of one workout that had a set done, in workout order.

    A block still naming a folded duplicate is named after the row it was folded
    into: reads follow the merge arrow, one hop (exercises_guard_merge() refuses
    a chain). The group is the one the coach logged it for (012), else the
    exercise's primary; the two halves of a superset say «Super set ·».
    """
    paired: dict[str, int] = {}
    for block in blocks:
        key = str(block.get("superset_id") or "")
        if key:
            paired[key] = paired.get(key, 0) + 1
    by_block: dict[str, list[dict[str, Any]]] = {}
    for row in sets:
        by_block.setdefault(str(row.get("block_id") or ""), []).append(row)

    lines: list[str] = []
    for block in _ordered(blocks):
        raw_id = str(block.get("exercise_id") or "")
        exercise = _resolved(exercises_by_id, raw_id)
        exercise_id = str((exercise or {}).get("id") or raw_id)
        group = (group_names or {}).get(str(block.get("muscle_group_id") or ""), "") or (
            groups_by_exercise.get(exercise_id) or groups_by_exercise.get(raw_id, "")
        )
        parts = block_parts(exercise, block, by_block.get(str(block.get("id") or ""), []))
        if parts is None:
            continue
        line = " · ".join([group, *parts] if group else parts)
        if paired.get(str(block.get("superset_id") or ""), 0) >= 2:
            line = f"Super set · {line}"
        lines.append(line)
    return lines


def _resolved(exercises_by_id: dict[str, dict[str, Any]], raw_id: str) -> dict[str, Any] | None:
    exercise = exercises_by_id.get(raw_id)
    target = str((exercise or {}).get("merged_into_id") or "")
    return exercises_by_id.get(target) or exercise


def card_lines(
    blocks: list[dict[str, Any]],
    sets: list[dict[str, Any]],
    exercises_by_id: dict[str, dict[str, Any]],
) -> list[tuple[str, str]]:
    """The same workout for a narrow card: per exercise its name with the tool, and its sets."""
    by_block: dict[str, list[dict[str, Any]]] = {}
    for row in sets:
        by_block.setdefault(str(row.get("block_id") or ""), []).append(row)
    found = (
        block_parts(_resolved(exercises_by_id, str(block.get("exercise_id") or "")), block,
                    by_block.get(str(block.get("id") or ""), []))
        for block in _ordered(blocks)
    )
    return [parts for parts in found if parts]


def groups_label(names: list[str]) -> str:
    """«Στήθος · Τρικέφαλοι»: what a workout was, each group once, in workout order.

    Three at most, then «+2»: past that it is a list again. The same rule as
    `workoutGroups` in src/domain/recap.ts.
    """
    groups = list(dict.fromkeys(name for name in names if name))
    more = f" +{len(groups) - 3}" if len(groups) > 3 else ""
    return " · ".join(groups[:3]) + more


def workout_heading(
    session: dict[str, Any], names: dict[str, str], today: date, groups: str = ""
) -> str:
    """«Τρίτη 13 Οκτ · Μαρία · Πόδια»: the day and who it is credited to, always both.

    credited_to before logged_by, as everywhere else that names a workout's
    coach: a session Μαρία typed and re-credited to Νίκος is Νίκος's.
    `groups` stands in for the title of a workout that has none.
    """
    day = fmt.parse_local_date(session.get("local_date"))
    when = f"{WEEKDAYS_EL[day.weekday()]} {fmt.format_day(day, today)}" if day else fmt.EMPTY
    who = fmt.author_of(names, session.get("credited_to") or session.get("logged_by"))
    heading = f"{when} · {who}"
    title = str(session.get("title") or "").strip() or groups
    return f"{heading} · {title}" if title else heading


# ---------------------------------------------------------------------------
# Periods
# ---------------------------------------------------------------------------

def default_anchor(kind: str, sessions: list[dict[str, Any]], today: date) -> date:
    """A day inside the period a screen should open on.

    This period if the athlete trained in it, else the period of their latest
    workout: on a Monday morning "this week" is empty, and an empty page is not
    what a coach opening someone's progress came to read. `sessions` are the
    workouts that had a set done.
    """
    first, last = period(kind, today)
    if any(in_period(s, first, last) for s in sessions):
        return today
    days = [d for d in (fmt.parse_local_date(s.get("local_date")) for s in sessions) if d and d <= today]
    return max(days) if days else today


def period(kind: str, anchor: date) -> tuple[date, date]:
    """The calendar week (Monday to Sunday) or month that contains `anchor`."""
    if kind == MONTH:
        first = anchor.replace(day=1)
        following = (first + timedelta(days=32)).replace(day=1)
        return first, following - timedelta(days=1)
    first = anchor - timedelta(days=anchor.weekday())
    return first, first + timedelta(days=6)


def period_label(kind: str, first: date, last: date, today: date) -> str:
    """«12–18 Οκτ», «29 Σεπ – 5 Οκτ», «Οκτώβριος 2026» — with the year once it is not this one."""
    if kind == MONTH:
        return f"{MONTHS_FULL_EL[first.month - 1]} {first.year}"
    year = "" if last.year == today.year and first.year == today.year else f" {last.year}"
    if first.month == last.month:
        return f"{first.day}–{last.day} {fmt.MONTHS_EL[last.month - 1]}{year}"
    head = f"{first.day} {fmt.MONTHS_EL[first.month - 1]}"
    if first.year != last.year:
        head += f" {first.year}"
    return f"{head} – {last.day} {fmt.MONTHS_EL[last.month - 1]}{year}"


def in_period(session: dict[str, Any], first: date, last: date) -> bool:
    day = fmt.parse_local_date(session.get("local_date"))
    return day is not None and first <= day <= last

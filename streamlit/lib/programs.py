"""Programmes (ασκησιολόγια): what the owner prescribes, and which day comes next.

A programme is numbered days, each a list of exercises with sets, reps and
kilos. It is written for ONE athlete (programs.athlete_id) and is offered to
nobody else, or it is general (athlete_id NULL) and is offered to everyone: a
coach starts a workout from it, or copies it to one athlete and changes the
kilos. It is followed in an order — «1-2-3», «1-2-1-3» — and a new workout for that athlete offers the
next step of the order. The
coach takes it or logs something else: a programme fills an empty workout, it
never fences one.

013 made all of this. The app ships before the paste (CLAUDE.md), so every
reader asks `ready()` first and, until the tables exist, the screens that use
them say so or stay quiet.

Reads are cached with gym_id first, as every cache here must be.
"""

from __future__ import annotations

from typing import Any

import streamlit as st

from lib import blocks as block_columns
from lib import db, fmt

_NBSP = " "
MAX_SETS = 20


# ---------------------------------------------------------------------------
# Has 013 run?
# ---------------------------------------------------------------------------

def _missing(exc: Exception) -> bool:
    text = str(exc)
    return (
        getattr(exc, "code", None) in ("42P01", "42703", "PGRST205", "22P02")
        or "does not exist" in text
        or "Could not find the table" in text
        or "schema cache" in text
    )


@st.cache_data(ttl=60, show_spinner=False)
def has_013(gym_id: str) -> bool:
    """Do the programme tables exist yet? gym_id keys the cache."""
    try:
        db.client().table("athlete_programs").select("id").limit(1).execute()
        db.client().table("blocks").select("program_item_id").limit(1).execute()
    except Exception as exc:
        if _missing(exc):
            return False
        raise
    return True


def ready(gym_id: str) -> bool:
    """has_013 for drawing: a probe that failed says "not yet"."""
    try:
        return has_013(gym_id)
    except Exception:
        return False


# ---------------------------------------------------------------------------
# Reads
# ---------------------------------------------------------------------------

def _ordered(rows: list[dict[str, Any]], key: str = "position") -> list[dict[str, Any]]:
    # (position, id), never position alone: two inserts can mint the same one.
    return sorted(rows, key=lambda r: (fmt.integer(r.get(key)) or 0, str(r.get("id"))))


@st.cache_data(ttl=60, show_spinner=False)
def programs(gym_id: str) -> list[dict[str, Any]]:
    """Every live programme with its days and their items, templates first."""
    client = db.client()
    found = (
        client.table("programs")
        .select("id, name, athlete_id, notes, created_at")
        .eq("gym_id", gym_id)
        .is_("deleted_at", "null")
        .execute()
        .data
        or []
    )
    if not found:
        return []
    ids = [str(p["id"]) for p in found]
    days = (
        client.table("program_days")
        .select("id, program_id, position, name")
        .eq("gym_id", gym_id)
        .in_("program_id", ids)
        .is_("deleted_at", "null")
        .execute()
        .data
        or []
    )
    items = []
    if days:
        items = (
            client.table("program_items")
            .select("id, day_id, position, exercise_id, equipment, muscle_group_id, sets, reps, "
                    "load_kg, seconds, note")
            .eq("gym_id", gym_id)
            .in_("day_id", [str(d["id"]) for d in days])
            .is_("deleted_at", "null")
            .execute()
            .data
            or []
        )
    out = []
    for program in found:
        own_days = []
        for day in _ordered([d for d in days if str(d.get("program_id")) == str(program["id"])]):
            own_days.append(dict(day, items=_ordered(
                [i for i in items if str(i.get("day_id")) == str(day["id"])])))
        out.append(dict(program, days=own_days))
    # The gym's templates first, then the copies made for one athlete.
    out.sort(key=lambda p: (p.get("athlete_id") is not None, fmt.fold(str(p.get("name") or ""))))
    return out


def program_by_id(gym_id: str, program_id: str) -> dict[str, Any] | None:
    return next((p for p in programs(gym_id) if str(p["id"]) == str(program_id)), None)


@st.cache_data(ttl=60, show_spinner=False)
def assignment(gym_id: str, athlete_id: str) -> dict[str, Any] | None:
    """The athlete's live programme assignment, or None."""
    rows = (
        db.client()
        .table("athlete_programs")
        .select("id, athlete_id, program_id, sequence, created_at")
        .eq("gym_id", gym_id)
        .eq("athlete_id", athlete_id)
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def sequence_of(row: dict[str, Any] | None) -> list[int]:
    raw = (row or {}).get("sequence") or []
    if isinstance(raw, str):
        raw = [part for part in raw.strip("{}").split(",") if part.strip()]
    out = []
    for value in raw:
        number = fmt.integer(value)
        if number is not None:
            out.append(number)
    return out


@st.cache_data(ttl=60, show_spinner=False)
def last_step(gym_id: str, athlete_id: str, assignment_id: str) -> int | None:
    """The step of the order the athlete's latest programme workout was."""
    rows = (
        db.client()
        .table("sessions")
        .select("id, local_date, started_at, program_step")
        .eq("gym_id", gym_id)
        .eq("athlete_id", athlete_id)
        .eq("athlete_program_id", assignment_id)
        .is_("deleted_at", "null")
        .order("local_date", desc=True)
        .order("started_at", desc=True)
        .order("id", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return fmt.integer(rows[0].get("program_step")) if rows else None


def next_step(gym_id: str, athlete_id: str, row: dict[str, Any]) -> int:
    """Where the order goes next: the step after the latest one, wrapping round."""
    order = sequence_of(row)
    if not order:
        return 0
    last = last_step(gym_id, athlete_id, str(row["id"]))
    return 0 if last is None else (last + 1) % len(order)


def day_at(program: dict[str, Any] | None, position: int) -> dict[str, Any] | None:
    return next((d for d in (program or {}).get("days", []) if fmt.integer(d.get("position")) == position), None)


def for_athlete(found: list[dict[str, Any]], athlete_id: str) -> list[dict[str, Any]]:
    """What this athlete may be offered: their own programmes, then the general
    ones, never another athlete's. A general one comes back naming this athlete,
    so a day of it starts their workout, and flagged, so a screen can say so."""
    own = [p for p in found if str(p.get("athlete_id") or "") == athlete_id]
    return own + [dict(p, athlete_id=athlete_id, general=True) for p in found if not p.get("athlete_id")]


def choices(
    offered: list[dict[str, Any]], row: dict[str, Any] | None, following: int
) -> list[dict[str, Any]]:
    """Every day an empty workout can start from; `programDayChoices` in
    src/domain/recap.ts is the same rule.

    The followed programme first, step by step in its order, with the step it
    expects marked `next`; then the days of the athlete's other programmes and
    of the general ones. Those carry step None: they fill the workout and move
    no order.
    """
    followed = next((p for p in offered if row and str(p["id"]) == str(row["program_id"])), None)
    order = sequence_of(row) if followed else []
    out = [{"program": followed, "day": day_at(followed, position), "position": position,
            "step": step, "next": step == following} for step, position in enumerate(order)]
    for program in offered:
        for day in program.get("days", []):
            position = fmt.integer(day.get("position"))
            if day.get("items") and not (program is followed and position in order):
                out.append({"program": program, "day": day, "position": position, "step": None, "next": False})
    return out


def choice_label(choice: dict[str, Any]) -> str:
    """«1η Προπόνηση · Ημέρα 1 (η επόμενη)»."""
    program = choice["program"]
    label = f"{program.get('name') or ''} · {day_label(choice['day'], choice['position'])}"
    if choice["next"]:
        return f"{label} (η επόμενη)"
    return f"{label} (γενικό)" if program.get("general") else label


def day_label(day: dict[str, Any] | None, position: int | None = None) -> str:
    """«Ημέρα 2 · Πόδια»."""
    number = position if position is not None else fmt.integer((day or {}).get("position"))
    name = str((day or {}).get("name") or "").strip()
    return f"Ημέρα {number}" + (f" · {name}" if name else "")


def parse_sequence(text: str, positions: list[int]) -> list[int]:
    """«1-2-3», «1 2 1 3», «1,2,3» → [1, 2, 3]; ValueError naming what is wrong."""
    cleaned = (text or "").replace(",", " ").replace("-", " ").replace("·", " ").split()
    if not cleaned:
        raise ValueError("Γράψε τη σειρά των ημερών, π.χ. 1-2-3.")
    order = []
    for part in cleaned:
        number = fmt.integer(part) if part.isdigit() else None
        if number is None:
            raise ValueError(f"Το «{part}» δεν είναι αριθμός ημέρας.")
        if number not in positions:
            raise ValueError(f"Το πρόγραμμα δεν έχει Ημέρα {number}.")
        order.append(number)
    if len(order) > 60:
        raise ValueError("Η σειρά είναι πολύ μεγάλη.")
    return order


def target_text(item: dict[str, Any]) -> str:
    """What is prescribed, the way the owner says it: «3×12 · 60 kg», «3×45 δευτ.»."""
    sets = fmt.integer(item.get("sets")) or 1
    reps = fmt.integer(item.get("reps"))
    seconds = fmt.integer(item.get("seconds"))
    load = fmt.decimal(item.get("load_kg"))
    if seconds:
        head = f"{sets}×{fmt.format_duration(seconds)}".replace(" ", _NBSP)
    elif reps:
        head = f"{sets}×{reps}"
    else:
        head = f"{sets} σετ"
    if load:
        head += f" · {fmt.format_weight(load)}{_NBSP}kg"
    note = str(item.get("note") or "").strip()
    return f"{head} — {note}" if note else head


def forget(gym_id: str = "", athlete_id: str = "") -> None:
    programs.clear()
    assignment.clear()
    last_step.clear()
    items_by_id.clear()


# ---------------------------------------------------------------------------
# Writes (the owner's; RLS refuses anyone else)
# ---------------------------------------------------------------------------

def create_program(gym_id: str, name: str, athlete_id: str | None = None) -> str:
    payload: dict[str, Any] = {"gym_id": gym_id, "name": name.strip()}
    if athlete_id:
        payload["athlete_id"] = athlete_id
    rows = db.client().table("programs").insert(payload).execute().data or []
    forget()
    if not rows:
        raise RuntimeError("Το πρόγραμμα δεν γράφτηκε — μόνο ο ιδιοκτήτης φτιάχνει προγράμματα.")
    return str(rows[0]["id"])


def _reached(response: Any) -> None:
    """An UPDATE a policy refused, or of a row already gone, matches nothing and
    reports success; the screen then said «αφαιρέθηκε» about a row still there."""
    if not (response.data or []):
        raise RuntimeError("δεν άλλαξε τίποτα στη βάση. Ανανέωσε και δοκίμασε ξανά.")


def rename_program(gym_id: str, program_id: str, name: str) -> None:
    _reached(db.client().table("programs").update({"name": name.strip()}).eq(
        "gym_id", gym_id).eq("id", program_id).execute())
    forget()


def add_day(gym_id: str, program: dict[str, Any], name: str = "") -> str:
    position = max([fmt.integer(d.get("position")) or 0 for d in program.get("days", [])] or [0]) + 1
    payload: dict[str, Any] = {"gym_id": gym_id, "program_id": program["id"], "position": position}
    if name.strip():
        payload["name"] = name.strip()
    rows = db.client().table("program_days").insert(payload).execute().data or []
    # The day is in, whatever becomes of the order: the screen has to show it.
    forget()
    _extend_default_order(gym_id, program, position)
    forget()
    return str(rows[0]["id"]) if rows else ""


def _extend_default_order(gym_id: str, program: dict[str, Any], position: int) -> None:
    """A new day joins the order of whoever follows the programme, if the order was the plain one.

    1-2 becomes 1-2-3 by itself; an order the owner wrote by hand (1-2-1) is
    theirs, and is left as it is.
    """
    try:
        # By programme, not by athlete: a general one may have several followers.
        rows = (
            db.client().table("athlete_programs").select("id, sequence").eq("gym_id", gym_id)
            .eq("program_id", program["id"]).is_("deleted_at", "null").execute().data or []
        )
    except Exception:
        return
    for row in rows:
        if sequence_of(row) == list(range(1, position)):
            db.client().table("athlete_programs").update({"sequence": list(range(1, position + 1))}).eq(
                "gym_id", gym_id).eq("id", row["id"]).execute()


def add_item(gym_id: str, day: dict[str, Any], values: dict[str, Any]) -> None:
    position = max([fmt.integer(i.get("position")) or 0 for i in day.get("items", [])] or [-1]) + 1
    payload = {"gym_id": gym_id, "day_id": day["id"], "position": position}
    payload.update({k: v for k, v in values.items() if v not in (None, "")})
    db.client().table("program_items").insert(payload).execute()
    forget()


def update_item(gym_id: str, item_id: str, values: dict[str, Any]) -> None:
    _reached(db.client().table("program_items").update(values).eq("gym_id", gym_id).eq("id", item_id).execute())
    forget()


def soft_delete(gym_id: str, table: str, row_id: str) -> None:
    from datetime import datetime, timezone

    _reached(db.client().table(table).update({"deleted_at": datetime.now(timezone.utc).isoformat()}).eq(
        "gym_id", gym_id).eq("id", row_id).execute())
    forget()


def restore(gym_id: str, table: str, row_id: str) -> None:
    _reached(db.client().table(table).update({"deleted_at": None}).eq("gym_id", gym_id).eq("id", row_id).execute())
    forget()


def copy_for_athlete(
    gym_id: str, program: dict[str, Any], athlete_id: str | None, name: str = ""
) -> str:
    """A programme copied to this athlete, or to a general one, days and kilos and all, to adjust."""
    new_id = create_program(gym_id, (name or str(program["name"]))[:120], athlete_id)
    client = db.client()
    for day in program.get("days", []):
        payload: dict[str, Any] = {"gym_id": gym_id, "program_id": new_id, "position": day["position"]}
        if day.get("name"):
            payload["name"] = day["name"]
        rows = client.table("program_days").insert(payload).execute().data or []
        if not rows or not day.get("items"):
            continue
        copied = []
        for item in day["items"]:
            row = {k: item.get(k) for k in ("position", "exercise_id", "equipment", "muscle_group_id",
                                             "sets", "reps", "load_kg", "seconds", "note")}
            row = {k: v for k, v in row.items() if v is not None}
            copied.append(dict(row, gym_id=gym_id, day_id=rows[0]["id"]))
        client.table("program_items").insert(copied).execute()
    forget()
    return new_id


def new_for_athlete(
    gym_id: str, athlete_id: str | None, name: str, copy_of: dict[str, Any] | None = None
) -> str:
    """A programme for this athlete, empty with Ημέρα 1 or copied from another, and put in use.

    `athlete_id` None makes a general one, which nobody follows until told to.

    Assigned at once, in the plain order of its days, unless the athlete
    already follows a programme: then it waits to be chosen on their sheet.
    """
    if copy_of:
        program_id = copy_for_athlete(gym_id, copy_of, athlete_id, name)
    else:
        program_id = create_program(gym_id, name, athlete_id)
        add_day(gym_id, {"id": program_id, "days": []})
    if athlete_id and not assignment(gym_id, athlete_id):
        program = program_by_id(gym_id, program_id) or {"days": []}
        positions = [fmt.integer(d.get("position")) or 0 for d in program.get("days", [])] or [1]
        assign(gym_id, athlete_id, program_id, positions)
    return program_id


def assign(gym_id: str, athlete_id: str, program_id: str, order: list[int]) -> None:
    """Hand a programme to an athlete. The previous one, if any, ends first —
    and comes back if the new one is not written, or the athlete has none."""
    from datetime import datetime, timezone

    client = db.client()
    current = assignment(gym_id, athlete_id)
    if current:
        client.table("athlete_programs").update(
            {"deleted_at": datetime.now(timezone.utc).isoformat()}
        ).eq("gym_id", gym_id).eq("id", current["id"]).execute()
    try:
        rows = client.table("athlete_programs").insert({
            "gym_id": gym_id, "athlete_id": athlete_id, "program_id": program_id, "sequence": order,
        }).execute().data
        if not rows:
            raise RuntimeError("Η ανάθεση δεν γράφτηκε — μόνο ο ιδιοκτήτης αναθέτει προγράμματα.")
    except Exception:
        if current:
            try:
                restore(gym_id, "athlete_programs", str(current["id"]))
            except Exception:
                pass
        forget()
        raise
    forget()


def unassign(gym_id: str, assignment_id: str) -> None:
    soft_delete(gym_id, "athlete_programs", assignment_id)


def start_day(
    gym_id: str,
    session_id: str,
    row: dict[str, Any] | None,
    step: int,
    day: dict[str, Any],
    first_position: int = 0,
    title: str = "",
) -> int:
    """Fill an open workout with a day's exercises; return how many went in.

    Each block remembers the item it came from, so the card can show the
    target and the set form can start on it. The session remembers the step,
    so the next workout offers the one after.
    """
    client = db.client()
    payload = []
    for offset, item in enumerate(day.get("items", [])):
        block: dict[str, Any] = {
            "gym_id": gym_id,
            "session_id": session_id,
            "exercise_id": item["exercise_id"],
            "position": first_position + offset,
            "program_item_id": item["id"],
        }
        if item.get("equipment"):
            block["equipment"] = item["equipment"]
        if item.get("muscle_group_id") and block_columns.ready(gym_id):
            block["muscle_group_id"] = item["muscle_group_id"]
        payload.append(block)
    if payload:
        client.table("blocks").insert(payload).execute()
    values: dict[str, Any] = {}
    # `row` None: a programme the athlete is not following right now. Its day
    # still fills the workout, but counts in no order — the order belongs to
    # the assignment, and a step written against another one would move it.
    if row:
        values.update({"athlete_program_id": row["id"], "program_step": step})
    if title:
        values["title"] = title[:120]
    if values:
        client.table("sessions").update(values).eq("gym_id", gym_id).eq("id", session_id).execute()
    last_step.clear()
    return len(payload)


@st.cache_data(ttl=300, show_spinner=False)
def items_by_id(gym_id: str, ids: tuple[str, ...]) -> dict[str, dict[str, Any]]:
    """The prescriptions some blocks came from, deleted ones included."""
    if not ids:
        return {}
    rows = (
        db.client()
        .table("program_items")
        .select("id, sets, reps, load_kg, seconds, note")
        .eq("gym_id", gym_id)
        .in_("id", list(ids))
        .execute()
        .data
        or []
    )
    return {str(r["id"]): r for r in rows}


def items_from_workout(
    blocks: list[dict[str, Any]], sets: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """A workout read back as a programme day: one item per exercise, in its order.

    Each item prescribes what was done: as many sets as were logged, and the
    best set's reps or seconds and kilos — «3×8 · 80 kg» from 70×10, 80×8,
    80×8. An exercise with nothing logged yet goes in as «3 σετ», for the owner
    to fill. The tool is the block's own; a block that names none leaves it to
    the exercise, as the block itself did.
    """
    by_block: dict[str, list[dict[str, Any]]] = {}
    for row in sets:
        by_block.setdefault(str(row.get("block_id")), []).append(row)
    ordered = sorted(blocks, key=lambda b: (fmt.integer(b.get("position")) or 0, str(b.get("id"))))
    out = []
    for block in ordered:
        rows = by_block.get(str(block["id"]), [])
        item: dict[str, Any] = {
            "exercise_id": block["exercise_id"],
            "equipment": block.get("equipment") or None,
            "muscle_group_id": block.get("muscle_group_id") or None,
            "sets": 3,
        }
        if rows:
            kind = fmt.dominant_kind(rows)
            top = fmt.top_set(rows, kind) or {}
            item["sets"] = max(1, min(MAX_SETS, sum(1 for r in rows if str(r.get("kind") or "") == kind)))
            reps = fmt.integer(top.get("reps"))
            seconds = fmt.integer(top.get("seconds"))
            load = fmt.decimal(top.get("load_kg"))
            item["reps"] = reps if reps and 1 <= reps <= 1000 else None
            item["seconds"] = seconds if seconds and 1 <= seconds <= 86400 else None
            item["load_kg"] = round(load, 2) if load and load > 0 else None
        out.append(item)
    return out


def items_from_past(workout: dict[str, Any]) -> list[dict[str, Any]]:
    """items_from_workout for a workout of lib/history.py: what was done that day.

    An exercise opened and never lifted is left out, and a folded duplicate goes
    in as the row it was folded into — as «Φόρτωσε από παλιά προπόνηση» does.
    """
    done = {str(s.get("block_id")) for s in workout["sets"]}
    known = workout.get("exercises") or {}
    blocks = []
    for block in workout["blocks"]:
        if str(block["id"]) not in done:
            continue
        target = str((known.get(str(block.get("exercise_id"))) or {}).get("merged_into_id") or "")
        blocks.append(dict(block, exercise_id=target) if target in known else block)
    return items_from_workout(blocks, workout["sets"])


def day_name_of(session: dict[str, Any]) -> str:
    """The workout's title as a day's name, unless it only says which day it was."""
    title = str(session.get("title") or "").strip()
    return "" if title.startswith("Ημέρα ") else title[:60]


def save_workout(
    gym_id: str,
    athlete_id: str,
    items: list[dict[str, Any]],
    program_id: str | None,
    name: str = "",
    day_name: str = "",
) -> tuple[str, str]:
    """A workout's exercises as a new day — of a new programme for this athlete, or the end
    of one of theirs. Returns (programme id, «Ημέρα N · …»).

    A new programme is put in use at once when the athlete follows none, the
    way «Νέο πρόγραμμα» does; an existing one gains the day in its order by
    _extend_default_order, as any added day does.
    """
    if program_id is None:
        program_id = create_program(gym_id, (name.strip() or "Πρόγραμμα")[:120], athlete_id)
    program = program_by_id(gym_id, program_id) or {"id": program_id, "athlete_id": athlete_id, "days": []}
    day_id = add_day(gym_id, program, day_name[:60])
    if not day_id:
        raise RuntimeError("Η μέρα δεν γράφτηκε — μόνο ο ιδιοκτήτης γράφει προγράμματα.")
    payload = []
    for position, item in enumerate(items):
        row = {k: v for k, v in item.items() if v not in (None, "")}
        payload.append(dict(row, gym_id=gym_id, day_id=day_id, position=position))
    if payload:
        db.client().table("program_items").insert(payload).execute()
    if not assignment(gym_id, athlete_id):
        fresh = program_by_id(gym_id, program_id) or {"days": []}
        positions = [fmt.integer(d.get("position")) or 0 for d in fresh.get("days", [])] or [1]
        assign(gym_id, athlete_id, program_id, positions)
    forget()
    day = next((d for d in (program_by_id(gym_id, program_id) or {}).get("days", [])
                if str(d.get("id")) == day_id), None)
    return program_id, day_label(day)

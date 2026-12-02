"""The workouts a coach has open at once: tabs above the Προπόνηση screen.

A personal session for two or three people is two or three workouts, each on
its own athlete's sheet, logged in turns. Never one session for the group:
every set must stay on one athlete's sheet with its coach. The React app keeps
the same list (`src/domain/openSessions.ts`) with the same rules — four hours,
four tabs, one per athlete.

The list lives in st.session_state, which is per browser session, and rides
in the address (`?o=`) the way the athlete and workout do (`lib/nav.py`): a
locked phone starts a new browser session, and the coach must not come back to
one tab out of three in the middle of a round.
"""

from __future__ import annotations

import time
from typing import Any

import streamlit as st

KEY = "log_open"
URL_KEY = "o"
TTL_SECONDS = 4 * 60 * 60
MAX_OPEN = 4


def _now() -> float:
    return time.time()


def listed() -> list[dict[str, Any]]:
    """The live tabs, oldest first. Expired ones fall off on read."""
    raw = st.session_state.get(KEY)
    if not isinstance(raw, list):
        return []
    now = _now()
    live = [
        entry
        for entry in raw
        if isinstance(entry, dict)
        and isinstance(entry.get("athlete"), dict)
        and entry.get("session_id")
        and now - float(entry.get("at") or 0) < TTL_SECONDS
    ]
    if len(live) != len(raw):
        _store(live)
    return live


def _store(entries: list[dict[str, Any]]) -> None:
    st.session_state[KEY] = entries
    value = ",".join(f"{e['athlete']['id']}:{e['session_id']}" for e in entries)
    params = st.query_params
    if value:
        if params.get(URL_KEY) != value:
            params[URL_KEY] = value
    elif URL_KEY in params:
        del params[URL_KEY]


def register(athlete: dict[str, Any], session_id: str) -> None:
    """Make this workout a tab, or keep its place and restart its clock.

    A second workout for the same athlete replaces their tab; past the limit
    the oldest goes.
    """
    entries = listed()
    athlete_id = str(athlete.get("id") or "")
    for entry in entries:
        if entry["session_id"] == session_id:
            entry["at"] = _now()
            entry["athlete"] = athlete
            _store(entries)
            return
    entries = [e for e in entries if str(e["athlete"].get("id")) != athlete_id]
    entries.append({"athlete": athlete, "session_id": str(session_id), "at": _now()})
    _store(entries[-MAX_OPEN:])


def close(session_id: str) -> dict[str, Any] | None:
    """Drop a tab. Returns the one to show instead: right of it, else left."""
    entries = listed()
    index = next((i for i, e in enumerate(entries) if e["session_id"] == session_id), -1)
    if index < 0:
        return entries[-1] if entries else None
    rest = entries[:index] + entries[index + 1 :]
    _store(rest)
    if not rest:
        return None
    return rest[min(index, len(rest) - 1)]


def forget_all() -> None:
    """Sign-out: the next trainer on this tablet inherits no tabs."""
    st.session_state.pop(KEY, None)
    if URL_KEY in st.query_params:
        del st.query_params[URL_KEY]


def recall(gym_id: str) -> None:
    """After a fresh browser session, rebuild the tabs the address names.

    Read under the caller's own policies, so an address from another gym names
    nothing; a workout finished meanwhile (from another phone) is left out.
    """
    if isinstance(st.session_state.get(KEY), list):
        return
    raw = str(st.query_params.get(URL_KEY) or "")
    pairs = [p.split(":", 1) for p in raw.split(",") if ":" in p][:MAX_OPEN]
    if not pairs:
        st.session_state[KEY] = []
        return
    from lib import db

    try:
        athletes = {
            str(row["id"]): row
            for row in (
                db.client()
                .table("athletes")
                .select("id, full_name, plan_phase, plan_focus, coach_membership_id")
                .eq("gym_id", gym_id)
                .in_("id", sorted({a for a, _ in pairs}))
                .is_("deleted_at", "null")
                .execute()
                .data
                or []
            )
        }
        active = {
            str(row["id"]): str(row.get("athlete_id"))
            for row in (
                db.client()
                .table("sessions")
                .select("id, athlete_id, status")
                .eq("gym_id", gym_id)
                .in_("id", sorted({s for _, s in pairs}))
                .eq("status", "active")
                .is_("deleted_at", "null")
                .execute()
                .data
                or []
            )
        }
    except Exception:
        # Not fatal: the workout on screen comes back through lib/nav.py anyway.
        st.session_state[KEY] = []
        return
    now = _now()
    st.session_state[KEY] = [
        {"athlete": athletes[a], "session_id": s, "at": now}
        for a, s in pairs
        if a in athletes and active.get(s) == a
    ]

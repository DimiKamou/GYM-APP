"""The roster in categories, by how long ago each athlete trained.

Read off the workouts, so nobody has to file anyone: whoever trained today is
on top, and whoever has been missing for a month is a list of their own instead
of a name between two others. src/domain/roster.ts is the same rule.
"""

from __future__ import annotations

from datetime import date
from typing import Any

# (most days since the last workout, heading)
_RECENCY = (
    (0, "Σήμερα"),
    (7, "Τις τελευταίες 7 μέρες"),
    (30, "Τον τελευταίο μήνα"),
)
_LONG_AGO = "Πάνω από μήνα"
_NEVER = "Χωρίς προπόνηση ακόμα"


def category(last: date | None, today: date) -> str:
    if last is None:
        return _NEVER
    days = (today - last).days
    return next((title for most, title in _RECENCY if days <= most), _LONG_AGO)


def grouped(
    athletes: list[dict[str, Any]], last: dict[str, date], today: date
) -> list[tuple[str, list[dict[str, Any]]]]:
    """[(heading, athletes)], most recent first, each keeping the order it came in."""
    out: dict[str, list[dict[str, Any]]] = {}
    for athlete in athletes:
        out.setdefault(category(last.get(str(athlete["id"])), today), []).append(athlete)
    titles = [title for _, title in _RECENCY] + [_LONG_AGO, _NEVER]
    return [(title, out[title]) for title in titles if title in out]

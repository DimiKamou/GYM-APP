"""Αθλητές — the roster, and the five-second briefing behind each name.

Two screens in one `render()`, switched on `st.session_state["athlete"]`, because
they are one thought: the coach scans the roster for the person walking towards
them and opens the sheet. A separate page would put a navigation click between
08:29 and the warning that says not to load that shoulder.

The opened athlete is the whole reason this app exists, so its order is fixed and
not a layout preference:

    1. pinned warnings          — what must NOT happen, before anything else
    2. the last session         — what was actually done, and by whose hand
    3. the note history         — what the previous coaches said
    4. a new note               — append-only; a correction is a new note

Every line here that carries a number or a claim carries its date and its author
with it. `notes.author` and `sessions.logged_by` are membership ids, so they are
resolved through one per-gym lookup: an unresolvable id renders as an explicit
"unknown member" rather than silently dropping the attribution, because a
coaching number with no one to ask about it is the failure this app replaces.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any

import streamlit as st

from lib import db, fmt, gym, history, nav, programs, roster, share, ui

# Same count as the PWA's briefing card. Three lines is what a coach reads
# standing up; the fourth is already scrolling.

_NOTICE = "athletes_notice"
_QUERY = "athletes_query"


# ---------------------------------------------------------------------------
# Reads
#
# Every one of these takes gym_id first, even where the body does not need it.
# @st.cache_data is global to the server process, so a cache hit is served
# without ever reaching a policy — the tenant has to be part of the key or the
# cache is the leak that RLS was there to prevent.
# ---------------------------------------------------------------------------

@st.cache_data(ttl=30, show_spinner=False)
def _athletes(gym_id: str) -> list[dict[str, Any]]:
    return (
        db.client()
        .table("athletes")
        .select("id, full_name, plan_phase, plan_focus, coach_membership_id")
        .eq("gym_id", gym_id)
        .is_("deleted_at", "null")
        .order("full_name")
        .execute()
        .data
        or []
    )


_PAGE = 1000


@st.cache_data(ttl=30, show_spinner=False)
def _last_dates(gym_id: str) -> dict[str, date]:
    """Athlete id -> the day of their latest workout."""
    out: dict[str, date] = {}
    start = 0
    while True:
        # PostgREST cuts an answer at 1000 rows and says nothing (CLAUDE.md): an
        # athlete last seen past the cut would read as one who never trained.
        rows = (
            db.client()
            .table("sessions")
            .select("id, athlete_id, local_date")
            .eq("gym_id", gym_id)
            .is_("deleted_at", "null")
            .order("local_date", desc=True)
            .order("id", desc=True)
            .range(start, start + _PAGE - 1)
            .execute()
            .data
            or []
        )
        for row in rows:
            day = fmt.parse_local_date(row.get("local_date"))
            if day:
                out.setdefault(str(row.get("athlete_id")), day)
        if len(rows) < _PAGE:
            return out
        start += _PAGE


@st.cache_data(ttl=30, show_spinner=False)
def _notes(gym_id: str, athlete_id: str) -> list[dict[str, Any]]:
    """Every live note for one athlete, newest first.

    Pinned and dismissed notes come back too and are separated in the view: a
    dismissed warning that vanished from both the top of the screen and the
    history would be a deletion, and nothing in this schema deletes.
    """
    return (
        db.client()
        .table("notes")
        .select("id, body, pinned, author, dismissed_at, created_at, session_id")
        .eq("gym_id", gym_id)
        .eq("athlete_id", athlete_id)
        .is_("deleted_at", "null")
        .order("created_at", desc=True)
        .order("id", desc=True)
        .execute()
        .data
        or []
    )


@st.cache_data(ttl=30, show_spinner=False)
def _last_session(gym_id: str, athlete_id: str) -> dict[str, Any] | None:
    """The most recent session. Ordered by the gym day first, then the instant.

    local_date before started_at because the gym day is the fact a coach reasons
    about; the instant and the id are there only to make the order total.
    """
    rows = (
        db.client()
        .table("sessions")
        .select("id, title, notes, status, local_date, started_at, logged_by, credited_to")
        .eq("gym_id", gym_id)
        .eq("athlete_id", athlete_id)
        .is_("deleted_at", "null")
        .order("local_date", desc=True)
        .order("started_at", desc=True)
        .order("id", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


# ---------------------------------------------------------------------------
# Small view helpers
# ---------------------------------------------------------------------------

def _attribution(names: dict[str, str], membership_id: Any, day: date | None, today: date) -> str:
    """"Μαρία · 12 Αυγ". Both halves, always — see the module docstring."""
    when = fmt.format_day(day, today) if day else fmt.EMPTY
    return f"{fmt.author_of(names, membership_id)} · {when}"


def _open_athlete(athlete: dict[str, Any]) -> None:
    st.session_state["athlete"] = athlete
    st.rerun()


_SAME_DAY = "athletes_same_day"


def _todays_session(gym_id: str, athlete_id: str) -> dict[str, Any] | None:
    """This athlete's newest workout of today, open or finished. Not cached: it
    decides whether a second one is about to be started."""
    rows = (
        db.client()
        .table("sessions")
        .select("id, title, notes, status, local_date, started_at, logged_by, credited_to")
        .eq("gym_id", gym_id)
        .eq("athlete_id", athlete_id)
        .eq("local_date", gym.today(gym_id).isoformat())
        .is_("deleted_at", "null")
        .order("started_at", desc=True)
        .order("id", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _start_session(athlete: dict[str, Any], *, force: bool = False) -> None:
    """Hand the log page an athlete and no open session, then go there.

    session_id is cleared rather than left alone: whatever workout was open
    belonged to whoever was on the screen before, and inheriting it would append
    this athlete's sets to another athlete's session.

    A workout already on today's sheet asks first (_same_day_prompt): two
    workouts of one day split the day's sets in two, and the second reads the
    first as «Τελευταία φορά».
    """
    gym_id = db.gym_id() or ""
    if not force and gym_id:
        try:
            existing = _todays_session(gym_id, str(athlete["id"]))
        except Exception:
            existing = None
        if existing:
            st.session_state[_SAME_DAY] = {"athlete": athlete, "session": existing}
            st.rerun()
    st.session_state.pop(_SAME_DAY, None)
    nav.open_workout(None, athlete)
    page = (st.session_state.get("pages") or {}).get("log")
    if page is None:
        ui.notice(_NOTICE, "error", "Η σελίδα καταγραφής δεν είναι διαθέσιμη.")
        st.rerun()
    st.switch_page(page)


def _same_day_prompt(gym_id: str) -> None:
    """«Υπάρχει ήδη προπόνηση σήμερα»: continue that one, or really start another."""
    pending = st.session_state.get(_SAME_DAY)
    if not isinstance(pending, dict) or not pending.get("athlete") or not pending.get("session"):
        return
    _same_day_dialog(gym_id, pending["athlete"], pending["session"])


# A dialog, not a box at the top: «Νέα προπόνηση» is pressed far down the list,
# and an answer drawn above the fold was an answer nobody saw.
def _forget_same_day() -> None:
    # Closing with × is «Άκυρο»: the question must not come back on the next tap.
    st.session_state.pop(_SAME_DAY, None)


@st.dialog("Υπάρχει ήδη προπόνηση σήμερα", on_dismiss=_forget_same_day)
def _same_day_dialog(gym_id: str, athlete: dict[str, Any], session: dict[str, Any]) -> None:
    finished = (session.get("status") or "") != "active"
    st.markdown(
        f"Ο/Η **{fmt.md(athlete.get('full_name') or fmt.EMPTY)}** έχει ήδη προπόνηση σήμερα"
        + (" (ολοκληρωμένη)." if finished else ".")
        + " Συνέχεια σε αυτή ή νέα;"
    )
    if st.button("Συνέχεια αυτής", key="athletes_same_day_continue", type="primary", use_container_width=True):
        st.session_state.pop(_SAME_DAY, None)
        st.session_state["athlete"] = athlete
        _reopen_session(gym_id, session)
    if st.button("Νέα προπόνηση", key="athletes_same_day_new", use_container_width=True):
        _start_session(athlete, force=True)
    if st.button("Άκυρο", key="athletes_same_day_cancel", use_container_width=True):
        st.session_state.pop(_SAME_DAY, None)
        st.rerun()


def _reopen_session(gym_id: str, session: dict[str, Any]) -> None:
    """Open a past workout on the log screen so it can be corrected.

    Reopening rather than a second read-only edit screen: the Προπόνηση screen
    already knows how to draw blocks, sets, the picker and the corrections, and
    a coach fixing yesterday's sheet is doing the same things as a coach writing
    today's. `status` goes back to active because that is exactly what is true —
    the workout is open again — and finished_at is cleared with it so
    sessions_finish_after_start cannot see a finish that precedes a later edit.
    """
    session_id = str(session["id"])
    if str(session.get("status") or "") != "active":
        try:
            rows = (
                db.client()
                .table("sessions")
                .update({"status": "active", "finished_at": None})
                .eq("gym_id", gym_id)
                .eq("id", session_id)
                .execute()
                .data
                or []
            )
        except Exception as exc:
            ui.notice(_NOTICE, "error", f"Η προπόνηση δεν άνοιξε: {exc}")
            st.rerun()
        if not rows:
            # An UPDATE no policy let through matches zero rows and reports
            # success, so silence here would send the coach to a screen that
            # then refuses the session it was sent for.
            ui.notice(_NOTICE, "error", "Η προπόνηση δεν άνοιξε. Δοκίμασε ξανά.")
            st.rerun()

    _last_session.clear()
    _last_dates.clear()
    history.forget(gym_id, str((st.session_state.get("athlete") or {}).get("id") or ""))
    nav.open_workout(session_id)
    page = (st.session_state.get("pages") or {}).get("log")
    if page is None:
        ui.notice(_NOTICE, "error", "Η σελίδα καταγραφής δεν είναι διαθέσιμη.")
        st.rerun()
    st.switch_page(page)


# ---------------------------------------------------------------------------
# The roster
# ---------------------------------------------------------------------------

def _new_athlete_form(gym_id: str, expanded: bool) -> None:
    with st.expander("Νέος αθλητής", expanded=expanded):
        # A form so the whole thing is one round trip: a widget outside one
        # re-runs the script on every keystroke.
        with st.form("athletes_new", clear_on_submit=True):
            full_name = st.text_input(
                "Ονοματεπώνυμο",
                max_chars=160,
                placeholder="Νίκος Παπαδόπουλος",
            )
            submitted = st.form_submit_button("Προσθήκη", type="primary")

        if not submitted:
            return

        name = (full_name or "").strip()
        if not name:
            st.error("Γράψε το ονοματεπώνυμο του αθλητή.")
            return

        try:
            # gym_id and full_name only. created_by is stamped by the column
            # DEFAULT from the JWT, and everything else is the athlete's own
            # detail, edited later on their sheet.
            db.client().table("athletes").insert(
                {"gym_id": gym_id, "full_name": name}
            ).execute()
        except Exception as exc:
            message = str(exc)
            if "athletes_gym_name_uniq" in message or "duplicate key" in message:
                st.error(f"Υπάρχει ήδη αθλητής με το όνομα «{name}».")
            else:
                st.error("Ο αθλητής δεν καταχωρήθηκε.")
                st.caption(message)
            return

        _athletes.clear()
        ui.notice(_NOTICE, "ok", f"Ο/Η {name} μπήκε στη λίστα.")
        st.rerun()


def _roster(gym_id: str) -> None:
    st.header("Αθλητές")

    try:
        athletes = _athletes(gym_id)
    except Exception as exc:
        st.error("Η λίστα αθλητών δεν φορτώθηκε.")
        st.caption(str(exc))
        return

    # A selectbox and not a text field, and the difference is the whole point:
    # st.text_input reruns on Enter or on blur, so on a phone the roster only
    # filtered once the coach dismissed the keyboard — typing «Καμου» did
    # nothing until then. A selectbox filters in the browser as the letters
    # arrive, with no round trip at all.
    by_id = {str(a["id"]): (a.get("full_name") or fmt.EMPTY) for a in athletes}
    picked = st.selectbox(
        "Αναζήτηση",
        options=list(by_id),
        format_func=lambda key: by_id.get(key, fmt.EMPTY),
        index=None,
        placeholder="Γράψε όνομα — π.χ. Καμου",
        label_visibility="collapsed",
        key=_QUERY,
    )

    shown = [a for a in athletes if picked is None or str(a["id"]) == str(picked)]

    if not athletes:
        st.info("Κανένας αθλητής ακόμα. Πρόσθεσε τον πρώτο πιο κάτω.")
    else:
        today = gym.today(gym_id)
        try:
            last = _last_dates(gym_id)
            groups = roster.grouped(shown, last, today)
        except Exception:
            # The categories are a help; the names are the screen.
            last, groups = {}, [("", shown)]
        for title, members in groups:
            if title:
                st.markdown(f"##### {title} · {len(members)}")
            for athlete in members:
                with st.container(border=True):
                    details, open_col, log_col = st.columns([6, 2, 3], vertical_alignment="center")
                    with details:
                        st.markdown(f"**{fmt.md(athlete.get('full_name') or fmt.EMPTY)}**")
                        day = last.get(str(athlete["id"]))
                        about = [(athlete.get("plan_phase") or "").strip(),
                                 f"τελευταία {fmt.format_day(day, today)}" if day else ""]
                        if any(about):
                            st.caption(fmt.md(" · ".join(part for part in about if part)))
                    with open_col:
                        if st.button("Άνοιγμα", key=f"athlete_open_{athlete['id']}"):
                            _open_athlete(athlete)
                    with log_col:
                        if st.button(
                            "Νέα προπόνηση",
                            key=f"athlete_log_{athlete['id']}",
                            type="primary",
                        ):
                            _start_session(athlete)

        st.caption("1 αθλητής" if len(shown) == 1 else f"{len(shown)} αθλητές")

    st.divider()
    # Below the roster, and never behind an early return: the empty roster is
    # exactly the moment this form has to be on the screen.
    _new_athlete_form(gym_id, expanded=not athletes)


# ---------------------------------------------------------------------------
# One athlete — the briefing
# ---------------------------------------------------------------------------

def _pinned_section(notes: list[dict[str, Any]], names: dict[str, str], tz: Any, today: date) -> None:
    """The warnings, above everything else and in the colour of a warning.

    A pinned note is "Προσοχή στον αριστερό ώμο". It is not a heading with a note
    under it: it is the first thing on the screen, it wraps rather than truncates,
    and it carries the name of the coach who wrote it so the covering trainer
    knows who to ask.
    """
    pinned = [n for n in notes if n.get("pinned") and not n.get("dismissed_at")]
    if not pinned:
        return
    for note in pinned:
        day = fmt.instant_day(note.get("created_at"), tz)
        st.error(
            f"{fmt.md(note.get('body') or '')}\n\n"
            f"— {fmt.md(_attribution(names, note.get('author'), day, today))}"
        )


def _last_session_section(
    gym_id: str,
    athlete_id: str,
    names: dict[str, str],
    today: date,
) -> None:
    """The last three workouts, each a box that opens for its sets and comments.

    What the coach covering a colleague reads first: what this athlete has been
    doing, day by day, with who coached it.
    """
    st.subheader("Τελευταίες προπονήσεις")

    try:
        session = _last_session(gym_id, athlete_id)
    except Exception as exc:
        st.error("Η τελευταία προπόνηση δεν φορτώθηκε.")
        st.caption(str(exc))
        return

    if not session:
        st.info("Καμία προπόνηση ακόμα.")
        return

    # An open workout is the one thing on this sheet a coach may need to get
    # back into — with or without a set in it yet.
    if (session.get("status") or "") == "active":
        day = fmt.parse_local_date(session.get("local_date"))
        st.caption(
            ":blue[Σε εξέλιξη]: "
            + fmt.md(_attribution(names, session.get("logged_by"), day, today))
        )
        if st.button("Συνέχεια προπόνησης", key="athlete_edit_session", type="primary"):
            _reopen_session(gym_id, session)

    try:
        workouts = history.last_workouts(gym_id, athlete_id)
    except Exception as exc:
        st.caption("Οι προπονήσεις δεν φορτώθηκαν.")
        st.caption(str(exc))
        return
    if not workouts:
        st.caption("Καμία καταγεγραμμένη άσκηση ακόμα.")
        return

    def _open(workout: dict[str, Any]):
        row = workout["session"]
        label = "Συνέχεια" if (row.get("status") or "") == "active" else "Άνοιγμα για αλλαγές"
        return label, lambda: _reopen_session(gym_id, row)

    history.boxes(workouts, names, today, key="athlete_recent", action=_open)


_CALENDAR_KEY = "athlete_calendar"


def _athlete_programs(gym_id: str, athlete: dict[str, Any], mine: list[dict[str, Any]],
                      current: dict[str, Any] | None) -> None:
    """The athlete's programmes, with the same editor Προγράμματα has: one is written
    and corrected with the athlete's sheet in front of you."""
    from views import log
    from views import programs as programs_view

    ui.flush_notice(programs_view._NOTICE)
    ui.flush_undo(programs_view._NOTICE, programs_view._restore)
    if not mine:
        return
    try:
        catalogue = {str(e["id"]): e for e in log._catalogue(gym_id)}
        group_names = {str(g["id"]): str(g.get("name_el") or g.get("name_en") or "")
                       for g in log._muscle_groups(gym_id)}
    except Exception:
        catalogue, group_names = {}, {}
    names = {str(athlete["id"]): str(athlete.get("full_name") or "")}
    for program in mine:
        in_use = current is not None and str(current["id"]) == str(program["id"])
        # A general one is read here and changed in Προγράμματα: from one athlete's
        # sheet it would look like changing that athlete's alone.
        owner = db.is_owner() and not program.get("general")
        programs_view._program(gym_id, program, owner, catalogue, group_names, names, in_use)


def _program_section(gym_id: str, athlete: dict[str, Any]) -> None:
    """The athlete's own programme and what comes next; the owner makes and assigns it.

    Only this athlete's programmes and the general ones are offered here
    (lib/programs.py), never another athlete's.
    """
    if not programs.ready(gym_id):
        return
    athlete_id = str(athlete["id"])
    try:
        row = programs.assignment(gym_id, athlete_id)
        found = programs.programs(gym_id)
    except Exception:
        return
    mine = programs.for_athlete(found, athlete_id)
    current = next((p for p in found if row and str(p["id"]) == str(row["program_id"])), None)
    owner = db.is_owner()
    if not current and not owner and not mine:
        return

    st.subheader("Πρόγραμμα")
    if current and row:
        order = programs.sequence_of(row)
        step = programs.next_step(gym_id, athlete_id, row) if order else 0
        upcoming = programs.day_label(programs.day_at(current, order[step]), order[step]) if order else ""
        st.markdown(f"📋 **{fmt.md(str(current.get('name') or ''))}** · σειρά {'-'.join(map(str, order))}")
        if upcoming:
            st.caption(f"Επόμενη: {upcoming}")
    elif owner:
        st.caption("Δεν ακολουθεί πρόγραμμα.")

    from views import programs as programs_view

    # Every programme of this athlete, kept on their sheet: the ones the owner
    # wrote and the workouts saved «Ως πρόγραμμα». Any day starts as today's
    # workout, for any coach; the owner also corrects them here.
    _athlete_programs(gym_id, athlete, mine, current)
    if not owner:
        return

    with st.expander("Νέο πρόγραμμα για τον αθλητή"):
        try:
            names = gym_athlete_names(gym_id)
        except Exception:
            names = {}
        names.setdefault(athlete_id, str(athlete.get("full_name") or ""))
        programs_view.new_program_form(gym_id, names, found, key=f"athlete_prog_new_{athlete_id}",
                                       athlete_id=athlete_id)
        st.caption("Μόλις φτιαχτεί, αλλάζεις από πάνω τις μέρες και τις ασκήσεις του.")

    if not mine:
        return
    with st.expander("Σειρά ημερών / αλλαγή προγράμματος"):
        picked = st.selectbox(
            "Πρόγραμμα", options=[str(p["id"]) for p in mine],
            format_func=lambda pid: next(
                f"{p.get('name') or ''}" + (" · γενικό" if p.get("general") else "")
                for p in mine if str(p["id"]) == pid),
            index=next((i for i, p in enumerate(mine) if current and p["id"] == current["id"]), 0),
            key=f"athlete_prog_pick_{athlete_id}",
        )
        program = next(p for p in mine if str(p["id"]) == picked)
        positions = [fmt.integer(d.get("position")) or 0 for d in program.get("days", [])]
        st.caption(" · ".join(programs.day_label(d) for d in program.get("days", [])) or "Χωρίς μέρες ακόμα.")
        default = row and str(row["program_id"]) == picked and programs.sequence_of(row) or positions
        order_text = st.text_input(
            "Σειρά ημερών", value="-".join(map(str, default)),
            help="Π.χ. 1-2-3, ή 1-2-1-3. Μετά την τελευταία ξαναρχίζει από την αρχή.",
            key=f"athlete_prog_order_{athlete_id}_{picked}",
        )
        if st.button("Αποθήκευση", key=f"athlete_prog_assign_{athlete_id}", type="primary"):
            try:
                programs.assign(gym_id, athlete_id, picked, programs.parse_sequence(order_text, positions))
            except Exception as exc:
                st.error(str(exc))
            else:
                ui.notice(_NOTICE, "ok", "Το πρόγραμμα του αθλητή αποθηκεύτηκε.")
                st.rerun()
        if current and row and st.button("Τέλος προγράμματος", key=f"athlete_prog_end_{athlete_id}"):
            try:
                programs.unassign(gym_id, str(row["id"]))
            except Exception as exc:
                ui.notice(_NOTICE, "error", f"Το πρόγραμμα δεν σταμάτησε: {exc}")
            else:
                ui.notice(_NOTICE, "ok", "Ο αθλητής δεν ακολουθεί πια πρόγραμμα.")
            st.rerun()


def gym_athlete_names(gym_id: str) -> dict[str, str]:
    """Every athlete's name, for naming whose programme a copy starts from."""
    rows = (
        db.client().table("athletes").select("id, full_name").eq("gym_id", gym_id).execute().data or []
    )
    return {str(r["id"]): str(r.get("full_name") or "") for r in rows}


def _period_picker(gym_id: str, athlete_id: str, today: date, current: dict[str, Any] | None,
                   key: str) -> dict[str, Any] | None:
    """«Περίοδος»: μήνας, 3 μήνες, 6 μήνες, χρόνος, ή από–έως. None before 014."""
    if not share.periods_ready(gym_id):
        return None
    kinds = list(share.PERIODS)
    start = share.period_kind(current) if current else "3m"
    kind = st.segmented_control(
        "Περίοδος", options=kinds, format_func=lambda k: share.PERIOD_LABELS[k],
        default=start, key=f"{key}_kind",
    ) or start
    if kind != "custom":
        return share.period_values(kind)
    first_default = fmt.parse_local_date((current or {}).get("from_date")) or today - timedelta(days=90)
    last_default = fmt.parse_local_date((current or {}).get("to_date")) or today
    picked = st.date_input(
        "Από – έως", value=(first_default, last_default), max_value=today, format="DD/MM/YYYY",
        key=f"{key}_range",
    )
    first, last = (tuple(picked) + (None, None))[:2] if isinstance(picked, (list, tuple)) else (picked, None)
    try:
        return share.period_values("custom", first, last)
    except ValueError as exc:
        st.caption(str(exc))
        return {}


def _share_section(gym_id: str, athlete: dict[str, Any]) -> None:
    """A read-only link to the athlete's progress for a chosen period: QR on screen, or by mail."""
    if not programs.ready(gym_id):
        return
    athlete_id = str(athlete["id"])
    name = str(athlete.get("full_name") or "")
    today = gym.today(gym_id)
    with st.expander("📤 Κοινοποίηση προόδου"):
        try:
            live = share.active(gym_id, athlete_id)
        except Exception as exc:
            st.caption(f"Ο σύνδεσμος δεν διαβάστηκε: {exc}")
            return
        if not live:
            st.caption("Ένας σύνδεσμος που δείχνει τις προπονήσεις και την πρόοδο της περιόδου που διαλέγεις, "
                       "χωρίς σύνδεση. Τον ακυρώνεις όποτε θέλεις.")
            period = _period_picker(gym_id, athlete_id, today, None, f"athlete_share_period_{athlete_id}")
            if st.button("Δημιουργία συνδέσμου", key=f"athlete_share_new_{athlete_id}", type="primary",
                         disabled=period == {}):
                try:
                    share.create(gym_id, athlete_id, period or None)
                except Exception as exc:
                    st.error(str(exc))
                else:
                    st.rerun()
            return
        url = share.link(str(live["token"]))
        if share.periods_ready(gym_id):
            st.markdown(f"Περίοδος: **{fmt.md(share.period_text(live, today))}**")
        try:
            st.image(share.qr_png(url), width=220, caption="Σκάναρε με την κάμερα του κινητού")
        except Exception:
            pass
        st.code(url, language=None)
        row = st.container(horizontal=True)
        row.link_button("✉️ Αποστολή με email", share.mail_link(url, name))
        if row.button("Ακύρωση συνδέσμου", key=f"athlete_share_revoke_{athlete_id}"):
            try:
                share.revoke(gym_id, str(live["token"]))
            except Exception as exc:
                ui.notice(_NOTICE, "error", f"Ο σύνδεσμος ΔΕΝ ακυρώθηκε, ανοίγει ακόμα: {exc}")
            else:
                ui.notice(_NOTICE, "ok", "Ο σύνδεσμος ακυρώθηκε· όποιος τον έχει δεν βλέπει πια τίποτα.")
            st.rerun()
        if share.periods_ready(gym_id):
            with st.popover("Αλλαγή περιόδου", key=f"athlete_share_change_{athlete_id}"):
                period = _period_picker(gym_id, athlete_id, today, live, f"athlete_share_edit_{athlete_id}")
                st.caption("Ο ίδιος σύνδεσμος, άλλη περίοδος — δεν χρειάζεται να τον ξαναστείλεις.")
                if st.button("Αποθήκευση περιόδου", key=f"athlete_share_save_{athlete_id}", type="primary",
                             disabled=not period):
                    try:
                        share.set_period(gym_id, str(live["token"]), period or {})
                    except Exception as exc:
                        ui.notice(_NOTICE, "error", f"Η περίοδος δεν άλλαξε: {exc}")
                    else:
                        ui.notice(_NOTICE, "ok", "Η περίοδος του συνδέσμου άλλαξε.")
                    st.rerun()


def _calendar_section(gym_id: str, athlete_id: str, names: dict[str, str], today: date) -> None:
    """A month at a glance; a day the athlete trained opens that workout."""
    stored = st.session_state.get(_CALENDAR_KEY)
    if isinstance(stored, dict) and stored.get("athlete") == athlete_id:
        year, month = stored["year"], stored["month"]
    else:
        year, month = today.year, today.month

    def _go(step: int) -> None:
        y, m = year, month + step
        if m == 0:
            y, m = y - 1, 12
        elif m == 13:
            y, m = y + 1, 1
        st.session_state[_CALENDAR_KEY] = {"athlete": athlete_id, "year": y, "month": m}

    st.subheader("Ημερολόγιο")
    row = st.container(horizontal=True, vertical_alignment="center", wrap=False)
    if row.button("‹", key="athlete_cal_back", width=48):
        _go(-1)
        st.rerun()
    from lib import recap

    row.markdown(
        f"**{recap.MONTHS_FULL_EL[month - 1]} {year}**", width="stretch", text_alignment="center"
    )
    if row.button("›", key="athlete_cal_forward", width=48,
                  disabled=(year, month) >= (today.year, today.month)):
        _go(1)
        st.rerun()
    first = date(year, month, 1)
    last = date(year + (month == 12), month % 12 + 1, 1) - timedelta(days=1)
    try:
        workouts = history.workouts_between(gym_id, athlete_id, first, last)
    except Exception as exc:
        st.caption(f"Το ημερολόγιο δεν φορτώθηκε: {exc}")
        return
    history.month_grid(workouts, year, month, names, today, "athlete_month")
    count = len({w["session"].get("local_date") for w in workouts})
    st.caption(
        "Καμία προπόνηση αυτόν τον μήνα." if not count
        else ("1 προπόνηση" if count == 1 else f"{count} προπονήσεις") + " αυτόν τον μήνα."
    )


def _history_section(notes: list[dict[str, Any]], names: dict[str, str], tz: Any, today: date) -> None:
    st.subheader("Σημειώσεις")

    if not notes:
        st.info("Καμία σημείωση ακόμα.")
        return

    for note in notes:
        day = fmt.instant_day(note.get("created_at"), tz)
        with st.container(border=True):
            st.markdown(fmt.md(note.get("body") or ""))
            meta = _attribution(names, note.get("author"), day, today)
            if note.get("pinned") and not note.get("dismissed_at"):
                meta = f"Καρφιτσωμένη · {meta}"
            elif note.get("dismissed_at"):
                meta = f"Αποκρύφθηκε · {meta}"
            st.caption(fmt.md(meta))


_NOTE_TURN = "athletes_note_turn"


def _new_note_form(gym_id: str, athlete_id: str) -> None:
    st.subheader("Νέα σημείωση")
    # Said out loud, because a trainer who expects to edit writes half a
    # correction and leaves the wrong half standing. There is no UPDATE policy on
    # notes.body and no column grant for it: an edit control here would not be a
    # missing feature, it would be a button that fails at the database.
    st.caption("Οι σημειώσεις δεν αλλάζουν. Μια διόρθωση γράφεται ως νέα σημείωση.")

    # A new key once a note is in, not clear_on_submit: that emptied the box when
    # the write failed as well, and the note was gone with the wifi.
    turn = int(st.session_state.get(_NOTE_TURN) or 0)
    with st.form("athlete_new_note"):
        body = st.text_area(
            "Σημείωση",
            key=f"athlete_note_{athlete_id}_{turn}",
            max_chars=500,
            placeholder="Τι πρέπει να ξέρει ο επόμενος προπονητής;",
            label_visibility="collapsed",
        )
        pinned = st.checkbox("Καρφίτσωμα — εμφανίζεται ως προειδοποίηση στην κορυφή του αθλητή",
                             key=f"athlete_note_pin_{athlete_id}_{turn}")
        submitted = st.form_submit_button("Καταχώριση", type="primary")

    if not submitted:
        return

    text = (body or "").strip()
    if not text:
        st.error("Γράψε τη σημείωση πριν την καταχωρίσεις.")
        return

    try:
        # `author` is deliberately not sent. Its column DEFAULT is
        # app.my_membership(), and notes_insert demands author = app.my_membership()
        # anyway — so the server names the author from the JWT and the client
        # cannot get it wrong or forge it.
        db.client().table("notes").insert(
            {"gym_id": gym_id, "athlete_id": athlete_id, "body": text, "pinned": bool(pinned)}
        ).execute()
    except Exception as exc:
        st.error("Η σημείωση δεν καταχωρήθηκε.")
        st.caption(str(exc))
        return

    _notes.clear()
    st.session_state[_NOTE_TURN] = turn + 1
    ui.notice(_NOTICE, "ok", "Η σημείωση καταχωρήθηκε.")
    st.rerun()


_CONFIRM_DELETE = "athletes_confirm_delete"


def _edit_athlete(gym_id: str, athlete: dict[str, Any], names: dict[str, str]) -> None:
    """Correct the sheet's own details, and — for the owner — remove the athlete.

    This is the one place in the app that keeps a confirm dialog instead of an
    undo, and CLAUDE.md says why: removing an athlete takes their whole history
    off every screen at once. An undo banner that scrolls away is not a good
    enough answer to that, the way it is for one set.

    The removal is still a soft delete — there is no DELETE policy anywhere in
    this schema — so the row and its sessions survive and a mistake is
    recoverable from the database. It is the SCREEN that treats it as final.
    """
    athlete_id = str(athlete["id"])

    with st.expander("✏️  Επεξεργασία / διαγραφή αθλητή"):
        with st.form("athlete_edit"):
            full_name = st.text_input(
                "Ονοματεπώνυμο",
                value=str(athlete.get("full_name") or ""),
                max_chars=160,
            )
            phase = st.text_input(
                "Φάση προγράμματος",
                value=str(athlete.get("plan_phase") or ""),
                max_chars=120,
                placeholder="π.χ. Όγκος",
            )
            focus = st.text_input(
                "Έμφαση",
                value=str(athlete.get("plan_focus") or ""),
                max_chars=120,
                placeholder="π.χ. Πλάτη / ώμοι",
            )
            # Who works here now, not everyone who ever did: `names` keeps
            # removed members because they wrote history, but an athlete
            # assigned to a trainer who left last year is a roster filter that
            # points at nobody. The current coach stays in the list whatever
            # their status, so the form can show what is stored.
            active = _active_coaches(gym_id, names)
            coach = str(athlete.get("coach_membership_id") or "")
            if coach and coach not in active and coach in names:
                active[coach] = names[coach]
            options: list[str | None] = [None] + sorted(
                active, key=lambda member_id: fmt.fold(active.get(member_id, ""))
            )
            picked = st.selectbox(
                "Προπονητής",
                options=options,
                index=options.index(coach) if coach in options else 0,
                format_func=lambda member_id: (
                    "Κανένας συγκεκριμένα"
                    if member_id is None
                    else names.get(member_id, fmt.UNKNOWN_AUTHOR)
                ),
                help=(
                    "Φίλτρο και όχι φράχτης: όποιος προπονητής του γυμναστηρίου "
                    "μπορεί να καταγράψει προπόνηση για οποιονδήποτε αθλητή."
                ),
            )
            saved = st.form_submit_button("Αποθήκευση", type="primary")

        if saved:
            name = (full_name or "").strip()
            if not name:
                st.error("Το ονοματεπώνυμο δεν μπορεί να μείνει κενό.")
                return
            try:
                rows = (
                    db.client()
                    .table("athletes")
                    .update(
                        {
                            "full_name": name,
                            "plan_phase": (phase or "").strip() or None,
                            "plan_focus": (focus or "").strip() or None,
                            "coach_membership_id": picked,
                        }
                    )
                    .eq("gym_id", gym_id)
                    .eq("id", athlete_id)
                    .execute()
                    .data
                    or []
                )
            except Exception as exc:
                message = str(exc)
                if "athletes_gym_name_uniq" in message or "duplicate key" in message:
                    st.error(f"Υπάρχει ήδη αθλητής με το όνομα «{name}».")
                else:
                    st.error("Οι αλλαγές δεν αποθηκεύτηκαν.")
                    st.caption(message)
                return
            if not rows:
                # An UPDATE no policy let through matches zero rows and reports
                # success, so silence here would be a change the coach believes
                # they made.
                st.error("Οι αλλαγές δεν αποθηκεύτηκαν. Δοκίμασε ξανά.")
                return

            _athletes.clear()
            st.session_state["athlete"] = {**athlete, "full_name": name}
            ui.notice(_NOTICE, "ok", "Τα στοιχεία ενημερώθηκαν.")
            st.rerun()

        st.divider()
        _remove_athlete(gym_id, athlete)


def _active_coaches(gym_id: str, names: dict[str, str]) -> dict[str, str]:
    """The members an athlete can be assigned to. The whole roster if unreadable."""
    try:
        return dict(gym.active_member_names(gym_id))
    except Exception:
        return dict(names)


def _remove_athlete(gym_id: str, athlete: dict[str, Any]) -> None:
    """Two taps and a sentence, owner only.

    `athletes_delete_owner_only` is AS RESTRICTIVE, so a trainer's attempt is
    refused by the database — and a button that the database will refuse is
    worse than no button, because the trainer reads the refusal as a bug.
    """
    athlete_id = str(athlete["id"])
    name = str(athlete.get("full_name") or fmt.EMPTY)

    if not db.is_owner():
        st.caption("Μόνο ο ιδιοκτήτης του γυμναστηρίου μπορεί να αφαιρέσει αθλητή.")
        return

    if st.session_state.get(_CONFIRM_DELETE) != athlete_id:
        st.caption("Η αφαίρεση βγάζει τον αθλητή και το ιστορικό του από όλες τις οθόνες.")
        if st.button("Αφαίρεση αθλητή", key="athlete_remove"):
            st.session_state[_CONFIRM_DELETE] = athlete_id
            st.rerun()
        return

    st.warning(f"Να αφαιρεθεί ο/η {name}; Οι προπονήσεις του φεύγουν από κάθε οθόνη.")
    cancel_col, confirm_col = st.columns(2)
    with cancel_col:
        if st.button("Ακύρωση", key="athlete_remove_cancel", type="primary"):
            st.session_state.pop(_CONFIRM_DELETE, None)
            st.rerun()
    with confirm_col:
        if st.button("Ναι, αφαίρεσέ τον", key="athlete_remove_confirm"):
            try:
                rows = (
                    db.client()
                    .table("athletes")
                    .update({"deleted_at": datetime.now(timezone.utc).isoformat()})
                    .eq("gym_id", gym_id)
                    .eq("id", athlete_id)
                    .execute()
                    .data
                    or []
                )
            except Exception as exc:
                st.error("Ο αθλητής δεν αφαιρέθηκε.")
                st.caption(str(exc))
                return
            if not rows:
                st.error("Ο αθλητής δεν αφαιρέθηκε. Δοκίμασε ξανά.")
                return

            _athletes.clear()
            _last_session.clear()
            _last_dates.clear()
            _notes.clear()
            st.session_state.pop(_CONFIRM_DELETE, None)
            # The sheet is about to describe a row that no longer exists, and
            # an open workout belongs to the athlete just removed.
            nav.leave_workouts()
            ui.notice(_NOTICE, "ok", f"Ο/Η {name} αφαιρέθηκε.")
            st.rerun()


def _resume_offer(gym_id: str) -> None:
    """Above the list: this coach's workouts left open — a crash, a refresh, a
    flat tablet — one tap brings all of them back as tabs."""
    from lib import open_workouts

    mine = open_workouts.unfinished_of_mine(gym_id)
    showing = {e["session_id"] for e in open_workouts.listed()}
    if not mine or {e["session_id"] for e in mine} <= showing:
        return
    with st.container(border=True):
        st.markdown("**Ανοιχτές προπονήσεις σου:** " + fmt.md(", ".join(
            str(e["athlete"].get("full_name") or "") for e in mine)))
        if st.button(f"Συνέχεια προπόνησης ({len(mine)})", key="athletes_resume", type="primary"):
            open_workouts.resume(mine)
            page = (st.session_state.get("pages") or {}).get("log")
            if page is None:
                st.rerun()
            st.switch_page(page)


def _athlete_sheet(gym_id: str, selected: dict[str, Any]) -> None:
    athlete_id = str(selected.get("id") or "")

    if st.button("← Όλοι οι αθλητές", key="athlete_back"):
        st.session_state.pop("athlete", None)
        # And out of the address: nav.recall() on the next run reads ?a= back
        # whenever no athlete is held, so the button put the same sheet back
        # and looked dead.
        nav.remember(None)
        st.rerun()

    try:
        roster = _athletes(gym_id)
    except Exception as exc:
        st.error("Ο αθλητής δεν φορτώθηκε.")
        st.caption(str(exc))
        return

    # The stored dict is a snapshot from whenever the card was clicked. Re-reading
    # it by id means a plan phase changed on another screen shows here, and an
    # athlete removed in the meantime says so instead of rendering a ghost sheet.
    current = next((a for a in roster if a.get("id") == athlete_id), None)
    if current is None:
        st.warning("Ο αθλητής δεν βρέθηκε. Ίσως αφαιρέθηκε από τη λίστα.")
        return
    st.session_state["athlete"] = current

    st.header(fmt.md(current.get("full_name") or fmt.EMPTY))
    plan = " · ".join(
        part
        for part in (
            (current.get("plan_phase") or "").strip(),
            (current.get("plan_focus") or "").strip(),
        )
        if part
    )
    if plan:
        st.caption(fmt.md(plan))

    tz = gym.zone(gym_id)
    today = gym.today(gym_id)

    # An unreachable roster must not blank the briefing: the warnings and the last
    # session still matter, and fmt.author_of falls back to a named "unknown
    # member" rather than to silence.
    names = gym.names_or_empty(gym_id)

    try:
        notes = _notes(gym_id, athlete_id)
    except Exception as exc:
        notes = []
        st.error("Οι σημειώσεις δεν φορτώθηκαν.")
        st.caption(str(exc))

    # Directly under the name, not at the foot of the sheet. It was below the
    # briefing, the last session and the notes — three sections deep on a phone —
    # and the gym reported twice that an athlete could not be edited or removed
    # at all. A control nobody scrolls to is a control that does not exist.
    _edit_athlete(gym_id, current, names)

    st.divider()
    _pinned_section(notes, names, tz, today)

    if st.button("Νέα προπόνηση", key="athlete_new_session", type="primary"):
        _start_session(current)

    _program_section(gym_id, current)
    _last_session_section(gym_id, athlete_id, names, today)
    _calendar_section(gym_id, athlete_id, names, today)
    _share_section(gym_id, current)

    st.divider()
    _history_section(notes, names, tz, today)

    st.divider()
    _new_note_form(gym_id, athlete_id)


# ---------------------------------------------------------------------------

def render() -> None:
    gym_id = db.gym_id()
    if not gym_id:
        st.header("Αθλητές")
        st.info("Ο λογαριασμός σου δεν ανήκει ακόμη σε γυμναστήριο.")
        return

    ui.flush_notice(_NOTICE)
    _same_day_prompt(gym_id)

    nav.recall(gym_id)
    selected = st.session_state.get("athlete")
    if isinstance(selected, dict) and selected.get("id"):
        nav.remember(str(selected["id"]), st.session_state.get(nav.SESSION_KEY))
        _athlete_sheet(gym_id, selected)
    else:
        nav.remember(None)
        # A malformed value is dropped rather than carried: navigation state is
        # written by four different screens.
        st.session_state.pop("athlete", None)
        _resume_offer(gym_id)
        _roster(gym_id)

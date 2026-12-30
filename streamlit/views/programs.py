"""Προγράμματα — the owner writes the programmes; every coach reads them.

A programme is numbered days, each a list of exercises with what is
prescribed: «Στήθος · Bench Press · Μπάρα · 3×12 · 60 kg». It is for one
athlete, and offered to nobody else, or general, for everyone — so the form
starts with who it is for, and the list follows. An empty workout offers the
athlete's next day (lib/programs.py).

Only the owner sees the forms. RLS refuses anyone else's write regardless
(013's RESTRICTIVE policies), so hiding them is courtesy, not the guard.
"""

from __future__ import annotations

from typing import Any

import streamlit as st

from lib import db, exercises, fmt, gym, history, nav, programs, recap, ui

_NOTICE = "programs_notice"
_OPEN_KEY = "programs_open"
# The one programme exercise open for editing; one at a time, so a sheet with five
# programmes does not draw a form for every line of them.
_EDIT_KEY = "programs_edit"
# «Για ποιον»: nobody in particular. Not an id, so it cannot be mistaken for one.
GENERAL = "general"


def _restore(payload: dict[str, Any]) -> None:
    gym_id = db.gym_id() or ""
    _attempt("Η επαναφορά δεν έγινε", programs.restore, gym_id, payload["table"], payload["id"])


def _attempt(failure: str, write: Any, *args: Any) -> None:
    """One write, or a sentence saying it did not happen — never a traceback
    over the programme, and never the success message."""
    try:
        write(*args)
    except Exception as exc:
        ui.notice(_NOTICE, "error", f"{failure}: {exc}")
        st.rerun()


def _item_line(item: dict[str, Any], catalogue: dict[str, dict[str, Any]], group_names: dict[str, str]) -> str:
    from views import log

    exercise = catalogue.get(str(item.get("exercise_id")))
    group = group_names.get(str(item.get("muscle_group_id") or ""), "")
    label = log._labelled(exercise or {}, str(item.get("equipment") or ""))
    return " · ".join(part for part in (group, label, programs.target_text(item)) if part)


def _prescription_boxes(suffix: str, item: dict[str, Any] | None = None) -> tuple[Any, ...]:
    """σετ, επαναλήψεις, κιλά, χρόνος, σημείωση — empty for a new exercise, filled for an edit."""
    item = item or {}
    load = fmt.decimal(item.get("load_kg"))
    sets_col, reps_col = st.columns(2)
    sets = sets_col.number_input("σετ", min_value=1, max_value=programs.MAX_SETS,
                                 value=fmt.integer(item.get("sets")) or 3, step=1, key=f"prog_sets_{suffix}")
    reps = reps_col.number_input("επαναλήψεις (0 = με χρόνο)", min_value=0, max_value=1000,
                                 value=fmt.integer(item.get("reps")) or (0 if item else 12),
                                 step=1, key=f"prog_reps_{suffix}")
    kg_col, sec_col = st.columns(2)
    kg_text = kg_col.text_input("κιλά (προαιρετικά)", value=fmt.format_weight(load) if load else "",
                                placeholder="π.χ. 60", key=f"prog_kg_{suffix}")
    # The database's own ceiling: a longer hold saved from a workout must still open here.
    seconds = sec_col.number_input("δευτερόλεπτα (για χρόνο)", min_value=0, max_value=86400,
                                   value=fmt.integer(item.get("seconds")) or 0, step=5, key=f"prog_sec_{suffix}")
    note = st.text_input("Σημείωση (προαιρετική)", value=str(item.get("note") or ""), max_chars=240,
                         key=f"prog_note_{suffix}")
    return sets, reps, kg_text, seconds, note


def _prescribed(typed: tuple[Any, ...]) -> dict[str, Any]:
    """The boxes as columns, or a ValueError that says which one cannot be read."""
    sets, reps, kg_text, seconds, note = typed
    load = None
    if (kg_text or "").strip():
        load = fmt.decimal(kg_text)
        if load is None or load < 0 or load > 1000:
            raise ValueError("Τα κιλά δεν διαβάζονται — π.χ. 72,5.")
    if not int(reps) and not int(seconds):
        raise ValueError("Γράψε επαναλήψεις ή δευτερόλεπτα.")
    return {
        "sets": int(sets),
        "reps": int(reps) or None,
        "seconds": int(seconds) or None,
        "load_kg": round(load, 2) if load else None,
        "note": (note or "").strip() or None,
    }


def _edit_item(gym_id: str, program_id: str, item: dict[str, Any], exercise: dict[str, Any] | None) -> None:
    """One exercise of a day, changed in place. Another exercise is ✕ and «+ Άσκηση»."""
    item_id = str(item["id"])
    tool = str(item.get("equipment") or "")
    tools = exercises.offered_tools(gym_id, exercise) if exercise else []
    if tool and tool not in tools:
        tools = [tool, *tools]
    with st.form(f"prog_edit_{item_id}"):
        if tools:
            tool = st.selectbox(
                "Όργανο", options=tools, index=tools.index(tool) if tool else None,
                format_func=lambda key: exercises.EQUIPMENT_LABELS.get(key, key),
                placeholder="Διάλεξε όργανο", key=f"prog_edit_tool_{item_id}",
            ) or ""
        typed = _prescription_boxes(item_id, item)
        buttons = st.container(horizontal=True)
        saved = buttons.form_submit_button("Αποθήκευση", type="primary")
        cancelled = buttons.form_submit_button("Άκυρο")
    if cancelled:
        st.session_state.pop(_EDIT_KEY, None)
        st.rerun()
    if not saved:
        return
    try:
        values = {**_prescribed(typed), "equipment": tool or None}
    except ValueError as exc:
        st.error(str(exc))
        return
    try:
        programs.update_item(gym_id, item_id, values)
    except Exception as exc:
        # Left open, with what was typed still in it.
        st.error(f"Η άσκηση δεν άλλαξε: {exc}")
        return
    st.session_state.pop(_EDIT_KEY, None)
    st.session_state[_OPEN_KEY] = program_id
    ui.notice(_NOTICE, "ok", f"Άλλαξε: {fmt.exercise_name(exercise)}")
    st.rerun()


def _item_form(gym_id: str, day: dict[str, Any]) -> None:
    """One exercise into a day: ομάδα, άσκηση, όργανο, then what is prescribed."""
    from views import log

    day_id = str(day["id"])
    grouped = log._grouped_exercises(gym_id)
    rows = log._pickable_rows(gym_id)
    group_index = int(st.selectbox(
        "Μυϊκή ομάδα",
        [-1] + list(range(len(grouped))),
        format_func=lambda i: "Όλες οι ασκήσεις" if i < 0 else grouped[i][0],
        key=f"prog_group_{day_id}",
    ))
    members = rows if group_index < 0 else grouped[group_index][2]
    group_id = None if group_index < 0 else grouped[group_index][1]
    by_name: dict[str, list[dict[str, Any]]] = {}
    for row in sorted(members, key=lambda r: fmt.fold(fmt.exercise_name(r))):
        by_name.setdefault(fmt.exercise_name(row), []).append(row)
    name = st.selectbox(
        "Άσκηση", options=list(by_name), index=None, placeholder="Γράψε ή διάλεξε",
        key=f"prog_name_{day_id}_{group_index}",
    )
    exercise = (by_name.get(name or "") or [None])[0]
    tools = exercises.offered_tools(gym_id, exercise)
    tool = st.selectbox(
        "Όργανο", options=tools, index=0 if len(tools) == 1 or (tools and tools[0] == "barbell") else None,
        format_func=lambda key: exercises.EQUIPMENT_LABELS.get(key, key),
        placeholder="Διάλεξε όργανο" if exercise else "Διάλεξε πρώτα άσκηση",
        key=f"prog_tool_{day_id}_{fmt.fold(name or '')}", disabled=exercise is None,
    )
    if exercise is not None and not group_id:
        filed = log._exercise_groups(gym_id, str(exercise["id"]))
        group_id = filed[0][0] if filed else None

    with st.form(f"prog_item_{day_id}", clear_on_submit=True):
        typed = _prescription_boxes(day_id)
        added = st.form_submit_button("Προσθήκη στη μέρα", type="primary")
    if not added:
        return
    if exercise is None or not tool:
        st.error("Διάλεξε άσκηση και όργανο.")
        return
    try:
        prescribed = _prescribed(typed)
    except ValueError as exc:
        st.error(str(exc))
        return
    values = {"exercise_id": exercise["id"], "equipment": tool, "muscle_group_id": group_id, **prescribed}
    try:
        programs.add_item(gym_id, day, values)
    except Exception as exc:
        st.error(f"Η άσκηση δεν μπήκε: {exc}")
        return
    ui.notice(_NOTICE, "ok", f"Μπήκε: {fmt.exercise_name(exercise)}")
    st.rerun()


def _program(gym_id: str, program: dict[str, Any], owner: bool, catalogue: dict[str, dict[str, Any]],
             group_names: dict[str, str], athlete_names: dict[str, str], in_use: bool = False) -> None:
    program_id = str(program["id"])
    title = str(program.get("name") or "")
    days = program.get("days") or []
    label = f"📋 {title} · {len(days)} {'μέρα' if len(days) == 1 else 'μέρες'}"
    label += (" · γενικό" if program.get("general") else "") + (" · σε χρήση" if in_use else "")
    following = _following_position(gym_id, program)
    with st.expander(label, expanded=st.session_state.get(_OPEN_KEY) == program_id):
        for day in days:
            day_id = str(day["id"])
            is_next = following is not None and fmt.integer(day.get("position")) == following
            st.markdown(f"**{fmt.md(programs.day_label(day))}**" + (" — :blue[η επόμενη]" if is_next else ""))
            for item in day.get("items") or []:
                line = st.container(horizontal=True, vertical_alignment="center", wrap=False)
                line.markdown(f"- {fmt.md(_item_line(item, catalogue, group_names))}", width="stretch")
                if owner and line.button("✏️", key=f"prog_edit_item_{item['id']}", width=44,
                                         help="Αλλαγή σετ, επαναλήψεων, κιλών"):
                    st.session_state[_EDIT_KEY] = str(item["id"])
                    st.session_state[_OPEN_KEY] = program_id
                if owner and line.button("✕", key=f"prog_del_item_{item['id']}", width=44):
                    st.session_state[_OPEN_KEY] = program_id
                    _attempt("Η άσκηση δεν βγήκε", programs.soft_delete, gym_id, "program_items", str(item["id"]))
                    ui.undoable(_NOTICE, "Η άσκηση βγήκε από τη μέρα.",
                                {"table": "program_items", "id": str(item["id"])})
                    st.rerun()
                if owner and st.session_state.get(_EDIT_KEY) == str(item["id"]):
                    _edit_item(gym_id, program_id, item, catalogue.get(str(item.get("exercise_id"))))
            if not day.get("items"):
                st.caption("Καμία άσκηση ακόμα.")
            elif program.get("athlete_id"):
                who = athlete_names.get(str(program["athlete_id"]), "")
                if st.button(f"▶ Προπόνηση {who}: {programs.day_label(day)}".replace(" :", ":"),
                             key=f"prog_start_{day_id}"):
                    _start_from_day(gym_id, program, day)
            if owner:
                with st.popover("+ Άσκηση σε αυτή τη μέρα", key=f"prog_add_pop_{day_id}"):
                    _item_form(gym_id, day)
                if st.button("Αφαίρεση μέρας", key=f"prog_del_day_{day_id}"):
                    st.session_state[_OPEN_KEY] = program_id
                    _attempt("Η μέρα δεν αφαιρέθηκε", programs.soft_delete, gym_id, "program_days", day_id)
                    ui.undoable(_NOTICE, f"Η {programs.day_label(day)} αφαιρέθηκε.",
                                {"table": "program_days", "id": day_id})
                    st.rerun()
            st.divider()

        if not owner:
            return
        with st.form(f"prog_new_day_{program_id}", clear_on_submit=True):
            name = st.text_input("Νέα μέρα — όνομα (προαιρετικό)", placeholder="π.χ. Πόδια", max_chars=60)
            if st.form_submit_button(f"+ Ημέρα {len(days) + 1}"):
                st.session_state[_OPEN_KEY] = program_id
                _attempt("Η μέρα δεν μπήκε", programs.add_day, gym_id, program, name or "")
                st.rerun()
        with st.form(f"prog_rename_{program_id}"):
            new_name = st.text_input("Όνομα προγράμματος", value=title, max_chars=120)
            if st.form_submit_button("Αποθήκευση ονόματος") and new_name.strip() and new_name.strip() != title:
                st.session_state[_OPEN_KEY] = program_id
                _attempt("Το όνομα δεν άλλαξε", programs.rename_program, gym_id, program_id, new_name)
                st.rerun()
        if st.button("Αφαίρεση προγράμματος", key=f"prog_del_{program_id}"):
            _attempt("Το πρόγραμμα δεν αφαιρέθηκε", programs.soft_delete, gym_id, "programs", program_id)
            ui.undoable(_NOTICE, f"Το «{title}» αφαιρέθηκε.", {"table": "programs", "id": program_id})
            st.rerun()


def _following_position(gym_id: str, program: dict[str, Any]) -> int | None:
    """The day the athlete's order expects next, when this is the programme they follow."""
    athlete_id = str(program.get("athlete_id") or "")
    if not athlete_id:
        return None
    try:
        row = programs.assignment(gym_id, athlete_id)
        if not row or str(row.get("program_id")) != str(program["id"]):
            return None
        order = programs.sequence_of(row)
        return order[programs.next_step(gym_id, athlete_id, row)] if order else None
    except Exception:
        return None


def _start_from_day(gym_id: str, program: dict[str, Any], day: dict[str, Any]) -> None:
    """A programme day straight into its athlete's workout, without the trip through Αθλητές.

    Today's open workout of that athlete is filled rather than a second one
    started: two workouts of one day split the day's sets in two, and the gym
    asked for exactly that never to happen by accident. The workout is titled
    with the day — «Ημέρα 2 · Πόδια» — and, when this is the programme the
    athlete follows, counts as that step of the order, so the next workout
    offers the day after.
    """
    from views import athletes as athletes_view
    from views import log

    athlete_id = str(program.get("athlete_id") or "")
    athlete = next((a for a in athletes_view._athletes(gym_id) if str(a.get("id")) == athlete_id), None)
    if athlete is None:
        ui.notice(_NOTICE, "error", "Ο αθλητής του προγράμματος δεν βρέθηκε.")
        st.rerun()
    position = fmt.integer(day.get("position"))
    try:
        row = programs.assignment(gym_id, athlete_id)
        if row and str(row.get("program_id")) != str(program["id"]):
            row = None
        order = programs.sequence_of(row)
        step = 0
        if row and order and position in order:
            following = programs.next_step(gym_id, athlete_id, row)
            # The step the order expects when it names this day; else the
            # day's first place in the order.
            step = following if order[following] == position else order.index(position)
        elif row:
            # The day is not in the order at all: fill the workout, count nothing.
            row = None

        session = athletes_view._todays_session(gym_id, athlete_id)
        if not session or str(session.get("status") or "") != "active":
            session = log._open_session(gym_id, athlete_id)
        if not session:
            raise RuntimeError("η προπόνηση δεν ξεκίνησε")
        session_id = str(session["id"])
        existing = log._blocks(gym_id, session_id)
        count = programs.start_day(
            gym_id, session_id, row, step, day,
            first_position=log._next_position(existing),
            title="" if session.get("title") else programs.day_label(day),
        )
    except Exception as exc:
        ui.notice(_NOTICE, "error", f"Η προπόνηση δεν ξεκίνησε: {exc}")
        st.rerun()

    log._clear_workout_caches(gym_id, session_id)
    log._forget_recent(gym_id, athlete_id)
    nav.open_workout(session_id, athlete)
    ui.notice(log._NOTICE, "ok", f"{athlete.get('full_name') or ''}: {programs.day_label(day)} · "
                                 f"{count} ασκήσεις" + (" στη σημερινή προπόνηση." if existing else "."))
    page = (st.session_state.get("pages") or {}).get("log")
    if page is None:
        st.rerun()
    st.switch_page(page)


def render() -> None:
    st.header("Προγράμματα")

    gym_id = db.gym_id()
    if not gym_id:
        st.info("Ο λογαριασμός σου δεν ανήκει ακόμη σε γυμναστήριο.")
        return
    if not programs.ready(gym_id):
        st.info("Τα προγράμματα χρειάζονται το SQL «trainhub-προγραμματα-κοινοποιηση-μικρη-μπαρα.sql». "
                "Τρέξ' το μία φορά στο Supabase SQL Editor.")
        return

    ui.flush_notice(_NOTICE)
    ui.flush_undo(_NOTICE, _restore)
    owner = db.is_owner()

    try:
        found = programs.programs(gym_id)
        from views import log

        catalogue = {str(e["id"]): e for e in log._catalogue(gym_id)}
        group_names = {str(g["id"]): str(g.get("name_el") or g.get("name_en") or "")
                       for g in log._muscle_groups(gym_id)}
        athlete_rows = (
            db.client().table("athletes").select("id, full_name").eq("gym_id", gym_id)
            .is_("deleted_at", "null").execute().data or []
        )
    except Exception as exc:
        st.error("Τα προγράμματα δεν φορτώθηκαν.")
        st.caption(str(exc))
        return
    athlete_names = {str(a["id"]): str(a.get("full_name") or "") for a in athlete_rows}

    if owner:
        chosen = new_program_form(gym_id, athlete_names, found, key="prog_new")
        # The list follows the box: with one athlete picked, another's programmes
        # under the form read as if they were theirs.
        if chosen == GENERAL:
            found = [p for p in found if not p.get("athlete_id")]
        elif chosen:
            found = programs.for_athlete(found, chosen)
    else:
        st.caption("Τα προγράμματα τα γράφει ο ιδιοκτήτης. Εδώ τα διαβάζεις· στον αθλητή φαίνεται ποιο ακολουθεί.")

    if not found:
        st.info("Κανένα πρόγραμμα ακόμα.")
        return
    # The general ones first, then athlete by athlete, in the roster's order of names.
    by_athlete: dict[str, list[dict[str, Any]]] = {}
    for program in found:
        by_athlete.setdefault(str(program.get("athlete_id") or ""), []).append(program)
    order = sorted(by_athlete, key=lambda a: (a != "", fmt.fold(athlete_names.get(a, ""))))
    for athlete_id in order:
        st.subheader(athlete_names.get(athlete_id) or ("Γενικά προγράμματα" if not athlete_id else "—"))
        for program in by_athlete[athlete_id]:
            _program(gym_id, program, owner, catalogue, group_names, athlete_names)


def _preview(
    gym_id: str, session: dict[str, Any] | None, program: dict[str, Any] | None, heading: str
) -> None:
    """What «Ξεκίνα από» would copy: a workout's exercises and kilos, or a programme's days."""
    if session is None:
        lines = [f"{programs.day_label(d)} · {len(d.get('items') or [])} ασκήσεις"
                 for d in (program or {}).get("days", [])]
    else:
        try:
            workout = history.workout_of(gym_id, session)
        except Exception:
            st.caption("Η προπόνηση δεν φορτώθηκε για προεπισκόπηση.")
            return
        lines = recap.workout_lines(
            workout["blocks"], workout["sets"], workout.get("exercises") or {},
            workout.get("groups") or {}, workout.get("group_names")) if workout else []
    with st.container(border=True):
        st.markdown(f"**{fmt.md(heading)}**")
        st.markdown("\n".join(f"- {fmt.md(line)}" for line in lines) or "Δεν έγινε κανένα σετ.")


def new_program_form(
    gym_id: str,
    athlete_names: dict[str, str],
    found: list[dict[str, Any]],
    key: str,
    athlete_id: str | None = None,
) -> str | None:
    """«Νέο πρόγραμμα»: for whom, its name, and optionally what to start from.

    `athlete_id` fixes the athlete (the form on their own sheet). Starting from
    a programme copies its days and kilos, to adjust instead of retyping: one of
    the athlete's own or a general one, never another athlete's. A general one
    may start from anybody's — that is how one athlete's becomes everyone's.
    Starting from one of the athlete's own workouts makes that day the
    programme's first. Returns who it is for, or GENERAL.
    """
    if athlete_id is None:
        # Outside the form: which workouts there are to start from depends on it.
        chosen = st.selectbox(
            "Για ποιον", options=[GENERAL] + sorted(athlete_names, key=lambda a: fmt.fold(athlete_names[a])),
            format_func=lambda a: "🌐 Γενικό πρόγραμμα (για όλους)" if a == GENERAL else athlete_names.get(a, a),
            index=None, placeholder="Διάλεξε αθλητή ή γενικό",
            key=f"{key}_athlete",
        )
    else:
        chosen = athlete_id
    past: dict[str, dict[str, Any]] = {}
    if chosen and chosen != GENERAL:
        try:
            past = {str(s["id"]): s for s in history.recent_sessions(gym_id, str(chosen))}
        except Exception:
            # The rest of the form still makes a programme.
            past = {}
    coaches = gym.names_or_empty(gym_id) if past else {}
    today = gym.today(gym_id)
    if st.session_state.pop(f"{key}_made", False):
        # Emptied here, before the boxes are drawn, and only once a programme was made:
        # clear_on_submit also wipes a form that was refused.
        st.session_state[f"{key}_name"] = ""
        st.session_state[f"{key}_source"] = None
    if chosen and chosen != GENERAL:
        found = programs.for_athlete(found, str(chosen))
    elif not chosen:
        found = [p for p in found if not p.get("athlete_id")]
    sources = {str(p["id"]): p for p in found}

    def _source_label(source_id: str) -> str:
        if source_id in past:
            session = past[source_id]
            return f"🏋️ {recap.workout_heading(session, coaches, today, session.get('groups') or '')}"
        program = sources[source_id]
        general = program.get("general") or not program.get("athlete_id")
        whose = "γενικό" if general else athlete_names.get(str(program["athlete_id"]))
        return f"📋 {program.get('name') or ''}" + (f" · {whose}" if whose else "")

    # Outside the form too: a form says nothing until it is sent, and what is in
    # the workout has to be seen before.
    source = st.selectbox(
        "Ξεκίνα από (προαιρετικά)", options=list(past) + list(sources), index=None,
        format_func=_source_label,
        placeholder="Κενό πρόγραμμα", key=f"{key}_source",
        help="🏋️ Προπόνηση του αθλητή: γίνεται η Ημέρα 1, με τα σετ που έγιναν και το καλύτερο σετ ως στόχο. "
             "📋 Πρόγραμμα: αντιγράφει τις μέρες και τα κιλά, για να τα προσαρμόσεις.",
    )
    if source:
        _preview(gym_id, past.get(source), sources.get(source), _source_label(source))
    with st.form(key):
        name = st.text_input("Όνομα προγράμματος", placeholder="π.χ. Όγκος — Νοέμβριος", max_chars=120,
                             key=f"{key}_name")
        submitted = st.form_submit_button("Δημιουργία", type="primary")
    if not submitted:
        return chosen
    if not chosen:
        st.error("Διάλεξε για ποιον αθλητή είναι, ή «Γενικό πρόγραμμα».")
        return chosen
    if not (name or "").strip():
        st.error("Γράψε όνομα.")
        return chosen
    try:
        if source in past:
            workout = history.workout_of(gym_id, past[source])
            if workout is None:
                st.error("Σε αυτή την προπόνηση δεν έγινε κανένα σετ.")
                return chosen
            new_id, _ = programs.save_workout(
                gym_id, str(chosen), programs.items_from_past(workout), None, name.strip(),
                programs.day_name_of(past[source]))
        else:
            new_id = programs.new_for_athlete(
                gym_id, None if chosen == GENERAL else str(chosen), name.strip(), sources.get(source or ""))
    except Exception as exc:
        st.error(f"Το πρόγραμμα δεν φτιάχτηκε: {exc}")
        return chosen
    st.session_state[_OPEN_KEY] = new_id
    st.session_state[f"{key}_made"] = True
    ui.notice(_NOTICE, "ok", f"Φτιάχτηκε το «{name.strip()}» για "
              + ("όλους." if chosen == GENERAL else f"{athlete_names.get(str(chosen), '')}."))
    st.rerun()

"""Sign-in, session survival, and the gate every page runs behind.

Trainers sign in with a USERNAME and a password. The username is mapped to a
synthetic email — "Dimitris" becomes "dimitris@<USERNAME_DOMAIN>" — and Supabase
Auth then does ordinary email+password from there. That keeps `auth.uid()` real,
which is what every trigger and policy in 001_init.sql is built on.

The refresh token is kept in a cookie because `st.session_state` dies with the
browser tab. Without it a trainer re-enters their credentials every time the
phone locks, mid-session, holding a barbell.
"""

from __future__ import annotations

import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import extra_streamlit_components as stx
import streamlit as st

from lib import db, nav, version


# The synthetic mail domain never receives a message; it only has to be stable
# and identical to the one the accounts were created with. The fallback keeps
# this module importable when secrets are absent — gate() refuses to draw a
# sign-in form in that state, so the fallback can never sign anyone in.
USERNAME_DOMAIN: str = (db.config("USERNAME_DOMAIN") or "trainhub.local").strip().lstrip("@").lower()

_COOKIE_NAME = "trainhub_session"
# Refresh a little before the hour is up: a token that expires mid-set turns
# every query into an empty screen.
_REFRESH_MARGIN_S = 120
# The cookie component answers one round trip after it mounts. Two short waits
# cover that; past them we stop guessing and draw the sign-in form, so a browser
# that blocks the component can still be used.
# A phone waking from lock is re-establishing its websocket at the same moment
# the cookie component is trying to answer, so the old budget — two probes,
# 0.8s in total — ran out while the answer was still in flight and dropped the
# trainer on the sign-in form with a perfectly good session in the browser.
# Past the budget we still stop guessing, so a browser that blocks the
# component reaches the form.
_PROBE_LIMIT = 5
_PROBE_PAUSE_S = 0.5

_MANAGER_KEY = "_cookie_manager"
_PENDING_COOKIE_KEY = "_cookie_pending"
_EXPIRES_KEY = "_auth_expires_at"
_EMAIL_KEY = "_auth_email"
_PROBE_KEY = "_cookie_probes"
# When the last token refresh died without reaching the server, and how long to
# leave it alone. A network failure is not a verdict on the token, so it must
# not sign anyone out — but retrying it on every rerun turns one dead spot in
# the gym's wifi into a screen that stalls on every tap.
_REFRESH_FAILED_KEY = "_auth_refresh_failed_at"
# Short, because nothing is lost while it holds — it only stops the same failed
# refresh being remade on every rerun. _REFRESH_MARGIN_S of still-valid token is
# the real budget, and this fits inside it many times over.
_REFRESH_RETRY_S = 8.0
# Sign-out is decided here and nowhere else. The cookie component answers with
# what the browser posted BEFORE the delete this run flushed, so a snapshot read
# in that run still carries the refresh token that was just destroyed — and
# handing it back to the server would sign the trainer who pressed Αποσύνδεση
# straight back in, under the next trainer's fingers.
_SIGNED_OUT_KEY = "_auth_signed_out"
# «Να με θυμάσαι». Off: no cookie is written, and this phone forgets the
# sign-in when the tab goes — for a shared tablet at the desk.
_REMEMBER_KEY = "_auth_remember"
_REMEMBER_DAYS = 365
# Set when bootstrap_gym() refused because a membership row exists that this
# session cannot read. The create-gym form must not be re-offered after that.
_BLOCKED_KEY = "_auth_membership_blocked"

# A username has to survive being an email local part.
_USERNAME_RE = re.compile(r"^[a-z0-9._-]{1,64}$")

# One sentence for every rejection the auth API can give, so the form cannot be
# used to find out which usernames exist.
_BAD_CREDENTIALS = "Λάθος χρήστης ή κωδικός."
_RATE_LIMITED = "Πολλές προσπάθειες. Περίμενε ένα λεπτό και δοκίμασε ξανά."
# Shown ONLY when the request never reached Supabase at all — _auth_error falls
# back to it when the exception carries no HTTP status. A wrong username or
# password answers with a status and says so, so this sentence must never send
# anybody looking at their password.
#
# It names the free tier's one-week pause first because that is what it almost
# always is: the gym trains, stops for a week, and comes back to a project
# Supabase has frozen. "Έλεγξε το δίκτυο" sent them hunting the wrong thing
# with a working phone in their hand.
_NO_CONNECTION = (
    "Ο διακομιστής δεν απαντά — δεν φταίει ο κωδικός σου. "
    "Αν το Supabase είναι στο δωρεάν πλάνο, παγώνει μετά από μία εβδομάδα χωρίς χρήση: "
    "μπες στο supabase.com, άνοιξε το project και πάτα «Restore». "
    "Αλλιώς έλεγξε το δίκτυο και δοκίμασε ξανά."
)
_EMPTY_FIELDS = "Συμπλήρωσε χρήστη και κωδικό."

# Zones a Greek gym actually runs in. A free-text zone that Postgres does not
# know would not fail here — it would fail much later, inside
# sessions_set_local_date(), the first time somebody logged a workout.
_TIMEZONES = (
    "Europe/Athens",
    "Europe/Nicosia",
    "Europe/Bucharest",
    "Europe/Berlin",
    "Europe/London",
    "UTC",
)

# The 44px hit-target rule lives in app.py, which writes it before gate() is
# ever called, so every screen below is already under it. A second copy here
# would be two rules to keep in step with Streamlit's DOM — and the first
# version of that rule was written against a selector Streamlit no longer
# emits, which is precisely the failure a duplicate doubles.


# ---------------------------------------------------------------------------
# Username <-> synthetic email
# ---------------------------------------------------------------------------

def email_for(username: str) -> str:
    """The address Supabase Auth knows this trainer by."""
    text = (username or "").strip().lower()
    if not text:
        raise ValueError("Γράψε όνομα χρήστη.")
    if "@" in text:
        # The very first account is created by hand in the Supabase dashboard and
        # may carry a real address. Refusing it here would lock the owner out of
        # the gym he is about to create.
        return text
    if not _USERNAME_RE.match(text):
        raise ValueError(
            "Το όνομα χρήστη δέχεται μόνο λατινικά γράμματα, αριθμούς, τελεία, παύλα και κάτω παύλα."
        )
    return f"{text}@{USERNAME_DOMAIN}"


def username_of(email: str) -> str:
    """The inverse, for anything that renders an account back to a human."""
    text = (email or "").strip()
    local, separator, domain = text.partition("@")
    if separator and domain.lower() == USERNAME_DOMAIN:
        return local
    # A real address is not a username and is shown whole rather than truncated
    # into something that looks like one.
    return text


def sign_in_name(email: str | None) -> str:
    """What this member types into the Χρήστης box.

    `username_of` already answers this, and the Ομάδα and Ρυθμίσεις screens had
    each wrapped it in a private helper of the same name — one taking an address,
    one taking a membership row, one of them re-checking the domain that
    `username_of` had just checked. One function, so the roster and the settings
    screen cannot start disagreeing about what a person signs in as.
    """
    return username_of(str(email or ""))


def current_username() -> str | None:
    """Who is signed in, before a membership row exists to name them."""
    email = st.session_state.get(_EMAIL_KEY)
    return username_of(str(email)) if email else None


# ---------------------------------------------------------------------------
# The gate
# ---------------------------------------------------------------------------

def gate() -> bool:
    """Draw whichever of the three states applies; True only when ready.

    a) signed out          -> the sign-in form.
    b) signed in, no gym   -> the bootstrap_gym form (or, if the membership
                              lookup itself failed, a retry — because showing
                              "create a gym" to an owner whose network blipped
                              is a worse screen than saying so).
    c) signed in, has gym  -> nothing drawn, True returned.
    """
    missing = [
        name
        for name in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "USERNAME_DOMAIN")
        if not db.config(name)
    ]
    if missing:
        _render_not_configured(missing)
        return False

    _begin_run()
    _flush_cookie()

    if not _ensure_session():
        _render_sign_in()
        return False

    if db.me():
        return True

    _render_bootstrap()
    return False


def sign_out() -> None:
    """End the session here and on the server. The caller reruns."""
    try:
        # THIS device only. The library's default is scope=global, which
        # revokes every refresh token the account has — so the trainer who
        # pressed Αποσύνδεση on the desk tablet at the end of a shift, as
        # Ρυθμίσεις tells them to, found their own phone signed out at its next
        # refresh, with the workout state gone.
        db.client().auth.sign_out({"scope": "local"})
    except Exception:
        # An unreachable server must not trap a trainer in a session they asked
        # to end; the local half of the sign-out happens either way.
        pass
    _sign_out_state(drop_cookie=True)


def change_password(new_password: str, current_password: str | None = None) -> None:
    """Set a new password, after proving the person typing it owns the account.

    `current_password` is optional in the signature and mandatory in the body:
    a caller still written against the one-argument version must fail loudly at
    the first attempt rather than silently keep the unverified behaviour. The
    session on a phone that lives in a gym bag lasts a year and these
    accounts have no mailbox, so a stranger who changes this password locks the
    trainer out of the only sheet their gym has, and only the owner can undo it.
    """
    password = new_password or ""
    if len(password) < 8:
        raise ValueError("Ο κωδικός πρέπει να έχει τουλάχιστον 8 χαρακτήρες.")
    if not (current_password or ""):
        raise ValueError("Γράψε τον τρέχοντα κωδικό σου για να τον αλλάξεις.")

    _reauthenticate(current_password or "")

    try:
        db.client().auth.update_user({"password": password})
    except Exception as exc:
        raise RuntimeError(_password_error(exc)) from exc


def _reauthenticate(current_password: str) -> None:
    """Ask the server whether this password is really this account's."""
    username = current_username()
    if not username:
        # Without an address there is nothing to check the password against, and
        # an unverified change is the thing this function exists to prevent.
        raise RuntimeError("Ο λογαριασμός δεν αναγνωρίστηκε. Κάνε αποσύνδεση, μπες ξανά και δοκίμασε.")
    try:
        email = email_for(username)
    except ValueError as exc:
        raise RuntimeError(_BAD_CREDENTIALS) from exc

    try:
        response = db.client().auth.sign_in_with_password(
            {"email": email, "password": current_password}
        )
    except Exception as exc:
        # Same sentence as the sign-in form gives: a settings screen that says
        # "wrong password" differently is a second thing to keep in step.
        raise RuntimeError(_auth_error(exc)) from exc

    session = getattr(response, "session", None)
    if not _remember(session):
        raise RuntimeError(_BAD_CREDENTIALS)
    # The check minted a new session and update_user() will run under it. GoTrue
    # can drop this account's other sessions when the password changes, so the
    # cookie has to carry the surviving refresh token before that happens — or
    # the next cold start on this phone lands on the sign-in form.
    _flush_cookie()


# ---------------------------------------------------------------------------
# Session lifecycle
# ---------------------------------------------------------------------------

def _ensure_session() -> bool:
    if st.session_state.get(db.ACCESS_KEY):
        if _needs_refresh() and not _refresh_on_cooldown():
            return _use_refresh_token(st.session_state.get(db.REFRESH_KEY))
        # Re-attaches the stored JWT if the client object itself was dropped.
        db.client()
        return True
    # No cooldown check here. The latch exists to stop a dead refresh being
    # retried on every rerun; it must never decide whether anybody is signed in,
    # which is how it came to put the sign-in form over a live session.
    return _restore_from_cookie()


def _refresh_on_cooldown() -> bool:
    """True while a refresh that died on the network is still too recent to retry."""
    failed_at = st.session_state.get(_REFRESH_FAILED_KEY)
    if not failed_at:
        return False
    try:
        if time.time() - float(failed_at) < _REFRESH_RETRY_S:
            return True
    except (TypeError, ValueError):
        pass
    st.session_state.pop(_REFRESH_FAILED_KEY, None)
    return False


def _needs_refresh() -> bool:
    expires_at = st.session_state.get(_EXPIRES_KEY)
    if not expires_at:
        # Unknown expiry: let the query fail loudly rather than burn a refresh
        # token on every rerun.
        return False
    try:
        return time.time() > float(expires_at) - _REFRESH_MARGIN_S
    except (TypeError, ValueError):
        return False


def _use_refresh_token(token: str | None) -> bool:
    if not token:
        # db.attach_session stores `refresh_token or ""`, so a session can hold
        # an access token with no way to renew it. Returning False on its own
        # would leave that expired token attached to postgrest behind a sign-in
        # form: the screen says signed out, the queries say signed in, and
        # nothing ever converges.
        _sign_out_state(drop_cookie=True)
        _flush_cookie()
        return False
    try:
        response = db.client().auth.refresh_session(token)
    except Exception as exc:
        # A token the server actively REJECTED is spent. A refresh that never
        # reached the server says nothing about the token, and a phone waking
        # from lock — reconnecting its websocket, its wifi, or both — is the
        # single most likely moment for one.
        #
        # This used to sign the trainer out either way. _sign_out_state() drops
        # the stored session AND pops "athlete" and "session_id", so a one-second
        # network blip on wake logged the coach out and threw away the workout
        # they were in the middle of. That is the whole of "it asks me to log in
        # again when I lock my phone, and I lose the exercises".
        if _transient(exc):
            # Nothing is dropped: not the session, not the cookie, not the open
            # workout. The access token in hand is still good — _needs_refresh
            # fires _REFRESH_MARGIN_S BEFORE expiry, so there is a whole margin
            # of valid token left to keep working with — and the latch only
            # stops every rerun re-making the same dead call inside it.
            st.session_state[_REFRESH_FAILED_KEY] = time.time()
            return True
        _sign_out_state(drop_cookie=True)
        _flush_cookie()
        return False

    session = getattr(response, "session", None)
    if not _remember(session):
        _sign_out_state(drop_cookie=True)
        _flush_cookie()
        return False
    _flush_cookie()
    return True


def renew() -> bool:
    """Renew a sign-in about to expire, from a fragment, where gate() does not run.

    True when it did, and then the caller owes a full run: the new cookie is
    queued here and only gate() writes it. A refusal is left for gate() too —
    signing out is a screen of its own.
    """
    if not st.session_state.get(db.ACCESS_KEY) or not _needs_refresh() or _refresh_on_cooldown():
        return False
    try:
        response = db.client().auth.refresh_session(st.session_state.get(db.REFRESH_KEY) or "")
    except Exception:
        st.session_state[_REFRESH_FAILED_KEY] = time.time()
        return False
    return _remember(getattr(response, "session", None))


def _transient(exc: Exception) -> bool:
    """Did the server actually answer about THIS token, or did something else happen?

    Only a 4xx other than 429 is a verdict. No status is a transport failure; 0
    is what supabase_auth gives a RuntimeError it wrapped; 429 is the whole gym
    behind one NAT address hitting the token rate limit; a 5xx is the gateway,
    Supabase restarting, or the first minute after a paused free-tier project is
    restored. The first version tested `status is None` alone, so every one of
    those signed the coach out, deleted the cookie and dropped the open workout
    — for a token the server had never even looked at.
    """
    status = getattr(exc, "status", None)
    if status is None or isinstance(status, bool) or not isinstance(status, int):
        return True
    if status == 0 or status == 429 or status >= 500:
        return True
    return exc.__class__.__name__ == "AuthRetryableError"


def _remember(session: Any) -> bool:
    """Store a session and queue the cookie that will outlive this tab."""
    access = getattr(session, "access_token", None)
    refresh = getattr(session, "refresh_token", None)
    if not access:
        return False

    user = getattr(session, "user", None)
    db.attach_session(access, refresh, getattr(user, "id", None))

    email = getattr(user, "email", None)
    if email:
        st.session_state[_EMAIL_KEY] = str(email)
    st.session_state[_EXPIRES_KEY] = _expiry_epoch(session)
    # A session in hand retires every flag whose only job is to keep one from
    # being restored, so none of them can outlive the person who caused it.
    for key in (_PROBE_KEY, _SIGNED_OUT_KEY, _BLOCKED_KEY):
        st.session_state.pop(key, None)
    if refresh and st.session_state.get(_REMEMBER_KEY, True):
        # Supabase rotates the refresh token on every use, so the cookie is
        # rewritten each time — an old one is already spent.
        st.session_state[_PENDING_COOKIE_KEY] = ("set", refresh)
    elif refresh:
        st.session_state[_PENDING_COOKIE_KEY] = ("delete", None)
    return True


def _expiry_epoch(session: Any) -> float:
    expires_at = getattr(session, "expires_at", None)
    if expires_at:
        try:
            return float(expires_at)
        except (TypeError, ValueError):
            pass
    expires_in = getattr(session, "expires_in", None)
    try:
        return time.time() + float(expires_in)
    except (TypeError, ValueError):
        return time.time() + 3600.0


def _sign_out_state(drop_cookie: bool = True) -> None:
    db.forget_session()
    for key in (_EXPIRES_KEY, _EMAIL_KEY, _PROBE_KEY, _BLOCKED_KEY):
        st.session_state.pop(key, None)
    # Navigation state belongs to a person: the next trainer on this tablet must
    # not inherit the previous one's open athlete, half-written session, stop
    # screen or pending «Αναίρεση».
    nav.leave_workouts()
    if drop_cookie:
        st.session_state[_PENDING_COOKIE_KEY] = ("delete", None)
        # Set with the delete, not after it: from here until the browser
        # confirms the cookie is gone, this flag — never a cookie snapshot — is
        # the answer to "is anyone signed in".
        st.session_state[_SIGNED_OUT_KEY] = True
    # No st.cache_data.clear() here, deliberately. It is global to the server
    # PROCESS, and one process serves every trainer of every gym: one coach
    # signing out — or one refresh failing on bad wifi, which lands here too —
    # threw away the athletes, the catalogue and the open workout of everybody
    # else on the box, and they each paid a full reload for it. It was written
    # as belt and braces over the gym_id in every cache key. The braces hold on
    # their own: a cached entry another tenant cannot name is a cached entry
    # they cannot read.


# ---------------------------------------------------------------------------
# Cookie
# ---------------------------------------------------------------------------

def _begin_run() -> None:
    """Forget the previous run's cookie manager. Called once, first thing in gate().

    The manager reads the browser's cookies ONCE, in its constructor, as the
    value of the getAll component it renders there — `self.cookies = ...` in
    extra_streamlit_components/CookieManager/__init__.py. Kept in session_state
    across runs, the object was constructed on the first run, when the iframe
    had not answered yet, and its `.cookies` stayed that empty dict for the life
    of the session: no later run ever rendered the getAll element again, so the
    browser's answer had nowhere to land. Cookie restore could not succeed —
    every cold start went through the whole probe budget and landed on the
    sign-in form with a valid session sitting in the browser.

    One manager per RUN, under one stable key, is one getAll element per run
    with an unchanged widget id, so the iframe is not remounted and the value
    the browser posted is what the next construction returns.
    """
    st.session_state.pop(_MANAGER_KEY, None)


def _cookie_manager() -> Any | None:
    """The one manager for this run. Two on a page fight over the same key."""
    manager = st.session_state.get(_MANAGER_KEY)
    if manager is not None:
        return manager
    try:
        manager = stx.CookieManager(key="trainhub_cookie_manager")
    except TypeError:
        manager = stx.CookieManager()
    except Exception:
        return None
    st.session_state[_MANAGER_KEY] = manager
    return manager


def _cookie_snapshot() -> dict[str, Any] | None:
    """What the browser has told us. None means it has not answered yet."""
    manager = _cookie_manager()
    if manager is None:
        return {}
    try:
        # `manager.cookies`, NOT `manager.get_all()`. Constructing a
        # CookieManager already renders a getAll component as a side effect —
        # `self.cookies = self.cookie_manager(method="getAll", key=key, ...)` in
        # extra_streamlit_components/CookieManager/__init__.py:22 — and
        # get_all() renders a SECOND one under the library's own default key
        # "get_all". Two components, two iframes, and each posts its value once
        # on mount. Every post is a backMsg, and every backMsg is a rerun, so
        # asking twice for the same answer cost the app an extra full refresh
        # of the page every time it looked for a session.
        cookies = getattr(manager, "cookies", None)
    except Exception:
        # In private mode and locked-down browsers the accessor itself throws.
        return {}
    if cookies is None:
        return None
    try:
        # A None value is a cookie the browser does not have; keeping it would
        # make the fallback branch above look like an answer.
        answered = {name: value for name, value in dict(cookies).items() if value is not None}
    except Exception:
        return {}
    # extra-streamlit-components returns the component's default — an empty
    # dict — until the iframe has posted, so "no cookies" and "not asked yet"
    # arrive as the same value. Reading it as "not asked yet" is what keeps the
    # sign-in form from flashing over a session that is one round trip from
    # restoring; the probe budget in _restore_from_cookie bounds the wait.
    return answered or None


def _cookie_from_request() -> str | None:
    """The session cookie as the browser sent it when this tab connected.

    Read with the page request itself, so it is there on the very first run —
    no component round trip, no probe budget. That round trip, raced against a
    phone waking from lock, is what kept putting the sign-in form over a
    session the browser still held. Frozen for the life of the connection, so
    it is only trusted for a fresh connection, never after a sign-out in it.
    """
    try:
        value = st.context.cookies.get(_COOKIE_NAME)
    except Exception:
        return None
    return str(value) if value else None


def _restore_from_cookie() -> bool:
    if not st.session_state.get(_SIGNED_OUT_KEY):
        token = _cookie_from_request()
        if token:
            # The component would read this same cookie a round trip later, so
            # a refusal here is the answer for both: _use_refresh_token signs
            # out and drops it.
            return _use_refresh_token(token)
    cookies = _cookie_snapshot()
    if cookies is None:
        probes = int(st.session_state.get(_PROBE_KEY, 0) or 0)
        if probes < _PROBE_LIMIT:
            st.session_state[_PROBE_KEY] = probes + 1
            with st.spinner("Έλεγχος σύνδεσης…"):
                time.sleep(_PROBE_PAUSE_S)
            st.rerun()
        # The budget is spent: stop guessing and treat silence as no cookie, so
        # a browser that blocks the component still reaches the form.
        cookies = {}

    token = cookies.get(_COOKIE_NAME)
    if st.session_state.get(_SIGNED_OUT_KEY):
        if not token:
            # The browser has answered without it, so the delete has landed and
            # any cookie from here on belongs to a new sign-in.
            st.session_state.pop(_SIGNED_OUT_KEY, None)
        return False
    if not token:
        return False
    return _use_refresh_token(str(token))


def _flush_cookie() -> None:
    """Perform a queued cookie write. Called before anything else is drawn."""
    pending = st.session_state.pop(_PENDING_COOKIE_KEY, None)
    if not pending:
        return
    manager = _cookie_manager()
    if manager is None:
        return

    action, token = pending
    # One key per action, stable for the life of the session. It used to carry a
    # sequence number, which made every single write a widget Streamlit had
    # never seen — so it mounted a fresh iframe, the iframe posted on mount, and
    # the post rerun the page. A cookie write is not a thing the coach asked
    # for, so the refresh it caused had no visible cause either.
    #
    # Two writes cannot collide on the key: this function pops ONE pending
    # operation per run and returns if there is none.
    key = f"trainhub_cookie_{action}"

    try:
        if action == "set" and token:
            manager.set(
                _COOKIE_NAME,
                token,
                expires_at=datetime.now(timezone.utc) + timedelta(days=_REMEMBER_DAYS),
                secure=_cookie_secure(),
                same_site="lax",
                key=key,
            )
        elif action == "delete":
            manager.delete(_COOKIE_NAME, key=key)
    except Exception:
        # No cookie means no survival across a locked phone. The session in this
        # tab still works, so this is a degradation, not a failure.
        pass


def _cookie_secure() -> bool:
    # Secure by default; the escape hatch exists because a Secure cookie is
    # dropped over plain http, which is how a laptop on the gym LAN serves it.
    value = (db.config("COOKIE_SECURE", "1") or "1").strip().lower()
    return value not in ("0", "false", "no", "off")


# ---------------------------------------------------------------------------
# Screens
# ---------------------------------------------------------------------------

def _render_not_configured(missing: list[str]) -> None:
    st.title("TrainHub")
    st.error("Ο διακομιστής δεν έχει ρυθμιστεί.")
    st.caption("Λείπουν οι ρυθμίσεις: " + ", ".join(missing) + ".")


def _render_sign_in() -> None:
    st.title("TrainHub")
    # The version is on the FIRST screen, before sign-in, because "is the new
    # thing actually deployed" is a question asked from a phone by someone who
    # cannot open a menu to find out.
    st.caption(f"Όπου καταγράφεται κάθε επανάληψη. · έκδοση {version.VERSION}")

    with st.form("trainhub_sign_in"):
        st.subheader("Σύνδεση")
        username = st.text_input("Χρήστης", autocomplete="username")
        password = st.text_input("Κωδικός", type="password", autocomplete="current-password")
        remember = st.checkbox(
            "Να με θυμάσαι σε αυτή τη συσκευή", value=True,
            help="Μένεις συνδεδεμένος έναν χρόνο, ακόμα κι αν κλείσεις την εφαρμογή. "
                 "Βγάλ' το σε κοινόχρηστο tablet.",
        )
        submitted = st.form_submit_button("Σύνδεση", type="primary")

    # There is no self-service reset: these accounts have no reachable mailbox,
    # so the only recovery path is the owner, from the Ομάδα screen.
    st.caption("Ξέχασες τον κωδικό; Ο ιδιοκτήτης του γυμναστηρίου τον αλλάζει από την Ομάδα.")

    # The form is on screen, so the probe budget is spent whether the cookie
    # iframe ever answered or not: from here a rerun to wait for it would throw
    # away the password being typed into the boxes above.
    st.session_state[_PROBE_KEY] = _PROBE_LIMIT

    if not submitted:
        return

    if not (username or "").strip() or not password:
        st.error(_EMPTY_FIELDS)
        return

    try:
        email = email_for(username)
    except ValueError:
        # Not "that is not a valid username" — the screen says the same thing
        # whatever was wrong with it.
        st.error(_BAD_CREDENTIALS)
        return

    try:
        response = db.client().auth.sign_in_with_password(
            {"email": email, "password": password}
        )
    except Exception as exc:
        st.error(_auth_error(exc))
        return

    st.session_state[_REMEMBER_KEY] = bool(remember)
    if not _remember(getattr(response, "session", None)):
        st.error(_BAD_CREDENTIALS)
        return

    db.clear_identity()
    st.rerun()


def _render_bootstrap() -> None:
    st.title("TrainHub")

    who = current_username()
    if who:
        st.caption(f"Σύνδεση ως {who}")

    failure = st.session_state.get(db.LOAD_ERROR_KEY)
    if failure:
        st.error("Ο λογαριασμός σου δεν διαβάστηκε. Έλεγξε τη σύνδεση και δοκίμασε ξανά.")
        st.caption(str(failure)[:200])
        if st.button("Δοκίμασε ξανά", key="gate_retry"):
            db.clear_identity()
            st.rerun()
        _render_sign_out_button()
        return

    if st.session_state.get(_BLOCKED_KEY):
        _render_blocked_account()
        return

    st.subheader("Νέο γυμναστήριο")
    st.write(
        "Ο λογαριασμός σου δεν ανήκει ακόμη σε γυμναστήριο. "
        "Φτιάξε το τώρα και γίνεσαι ο ιδιοκτήτης του."
    )

    with st.form("trainhub_bootstrap"):
        gym_name = st.text_input("Όνομα γυμναστηρίου", max_chars=120)
        display_name = st.text_input("Το όνομά σου", max_chars=120)
        gym_timezone = st.selectbox("Ζώνη ώρας", _TIMEZONES, index=0)
        submitted = st.form_submit_button("Δημιουργία γυμναστηρίου", type="primary")

    _render_sign_out_button()

    if not submitted:
        return

    name = (gym_name or "").strip()
    display = (display_name or "").strip()
    if not name:
        st.error("Γράψε το όνομα του γυμναστηρίου.")
        return
    if not display:
        st.error("Γράψε το όνομά σου.")
        return

    try:
        db.client().rpc(
            "bootstrap_gym",
            {"p_name": name, "p_display_name": display, "p_timezone": gym_timezone},
        ).execute()
    except Exception as exc:
        message, stale = _bootstrap_error(exc)
        if stale:
            # The server knows about a membership this session had not read yet,
            # so which screen is right is decided by a fresh read and not here.
            # Leaving the create-gym form up under an error that contradicts it
            # is what gets the button pressed a second time.
            st.session_state[_BLOCKED_KEY] = True
            db.clear_identity()
            st.rerun()
        st.error(message)
        return

    db.clear_identity()
    st.rerun()


def _render_blocked_account() -> None:
    """For an account that has a membership row it cannot use.

    Never the create-gym form: bootstrap_gym() would hand a removed trainer a
    second, empty gym with themselves as its owner, and the owner who removed
    them could not add them back — create_member() registers a project-global
    address and refuses one that already exists.
    """
    st.subheader("Ο λογαριασμός δεν είναι ενεργός")
    st.write(
        "Ο λογαριασμός σου έχει αφαιρεθεί από το γυμναστήριο ή δεν έχει ενεργοποιηθεί ακόμη. "
        "Μίλα με τον ιδιοκτήτη του γυμναστηρίου."
    )
    _render_sign_out_button()


def _render_sign_out_button() -> None:
    if st.button("Αποσύνδεση", key="gate_sign_out"):
        sign_out()
        st.rerun()


# ---------------------------------------------------------------------------
# Error copy
# ---------------------------------------------------------------------------

def _auth_error(exc: Exception) -> str:
    status = getattr(exc, "status", None)
    if status == 429:
        return _RATE_LIMITED
    if _transient(exc):
        # No answer, or an answer about the server rather than the password: a
        # 502 while Supabase restarts must not send anyone to change a
        # password that is right.
        return _NO_CONNECTION
    # A 4xx means the server answered and refused. Unknown user, wrong
    # password, unconfirmed address — all one sentence.
    return _BAD_CREDENTIALS


def _bootstrap_error(exc: Exception) -> tuple[str, bool]:
    """Map the two errors bootstrap_gym() actually raises. Second value: recheck."""
    text = str(exc).lower()
    if "sign in first" in text:
        return "Η σύνδεση έληξε. Κάνε αποσύνδεση, μπες ξανά και δοκίμασε.", False
    if "already belongs to a gym" in text:
        return "Ο λογαριασμός σου ανήκει ήδη σε γυμναστήριο.", True
    if getattr(exc, "code", None) is None and getattr(exc, "status", None) is None:
        # Nothing answered: no PostgREST error code and no HTTP status.
        return _NO_CONNECTION, False
    return "Το γυμναστήριο δεν δημιουργήθηκε. Δοκίμασε ξανά.", False


def _password_error(exc: Exception) -> str:
    text = str(exc).lower()
    if "different from the old" in text or "should be different" in text:
        return "Ο νέος κωδικός πρέπει να διαφέρει από τον παλιό."
    if "weak" in text or "at least" in text or "short" in text:
        return "Ο κωδικός είναι πολύ αδύναμος. Διάλεξε μεγαλύτερο."
    if _transient(exc):
        return _NO_CONNECTION
    return "Ο κωδικός δεν άλλαξε. Δοκίμασε ξανά."

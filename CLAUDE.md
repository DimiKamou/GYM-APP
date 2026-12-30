# TrainHub — working notes

Read `README.md` first for what this is and why. This file is the stuff that is easy to get wrong.

## The product in one line

One durable, attributed, always-legible sheet per athlete. A covering coach reads it in five seconds; every
line says who wrote it. When a change makes either of those worse, it is the wrong change however good the
feature is.

## Decisions already made — do not re-litigate without a reason

- **Supabase is the source of truth from commit one.** A persisted read cache plus a write outbox, not a
  replication engine. A full local-first sync layer was considered and rejected as the largest schedule risk.
- **Sign-in: password for trainers, Google / Microsoft / email sign-up for athletes, email code as
  recovery.** Trainers keep the username + password the Streamlit pilot gave them (`src/auth/username.ts`
  makes Streamlit's mapping). OAuth is PKCE to `/auth/callback` and is **hidden in an iOS home-screen
  app**, where the redirect finishes in Safari and leaves the installed app signed out — the original
  reason there was no OAuth. The store apps (Capacitor) open the provider in the system browser sheet and
  come back on `gr.powerhouse.app://auth/callback` (`src/native/`); there Apple is offered too (App Review 4.8).
- **Two staff roles**, `owner` and `trainer`. The four-role matrix was cut. Adding `manager` is one migration.
  The owner's bar has **Πίνακας** (`/dashboard`) in Ομάδα's place; team management is a tab of it, and
  the route redirects a trainer. A trainer's bar is unchanged.
- **An athlete account is not a membership** (015). `app.my_gym()` is null for it, so all 44 policies refuse
  it; it reads only through `my_athlete()` / `my_athlete_portal()`, which build every object column by
  column. Never give athletes access by adding a role to `memberships` or a permissive policy to a table —
  either opens every athlete's sheet and every staff note in the gym.
- **A personal session for two or three is two or three workouts**, each on its own athlete's sheet, open as
  tabs above the log (`src/domain/openSessions.ts`, kept per gym and member on the phone, expiring after
  4 hours; Streamlit: `lib/open_workouts.py`, same rules, kept in `?o=`). Never one shared session for a group: every set must stay on one athlete's sheet with its coach.
- **A programme is one athlete's or general** (`programs.athlete_id` NULL). One athlete's is never offered to another,
  not even to copy; a general one is offered to all. Days outside the followed order fill the workout and move no step.
- **The roster is grouped by last workout** (`src/domain/roster.ts`, `streamlit/lib/roster.py`), never filed by hand.
- **Assignment is a filter, never a fence.** Any active member may log for any athlete in the gym. Fencing by
  assignment stops work when a coach covers a sick colleague, and the workaround is a shared login.
- **Greek is the default locale.** English is the fallback.
- **PowerHouse Night (dark) is the default theme, Day its light pair.** Pure token files; the ids stay
  `slate` / `daylight` because stored preferences say so. 60-30-10: black 60, orange 30 as tint or outline (`--th-brand*`:
  tabs, selections, avatars, charts), 10 the same orange **filled** (`--th-accent*`: the primary action
  only). The third colour is turquoise (`--th-signal`), for what the app *tells* (live, next,
  today, links), never a button. No purple: the gym asked for black and orange. Streamlit carries the same
  palette in both copies of `.streamlit/config.toml`. A second solid-orange button on one screen is a bug.
- **Screens with more than one subject are tabs** (`Tabs` + `useTabParam` in `src/ui/`), `?tab=` replaced,
  never pushed. The athlete's briefing card stays above the tabs: the five-second read is never a tab away.
- **Soft delete everywhere, undo instead of confirm.** No DELETE policy exists in the schema. Confirm dialogs
  survive only for removing an athlete or a trainer.
- **The service worker ships** on the web. A new build waits for a tap on the update banner, and
  the button waits while the outbox holds writes. `sw.js` must stay `no-cache` in `firebase.json`.
- **Play gets a TWA (`twa/`), iPhone gets the PWA.** The Play app is the website full screen, so
  `firebase deploy` updates it; `twa/twa-manifest.json` is its source, and `assetlinks.json` must name
  its keys or it shows an address bar. The Capacitor shells (`android/`, `ios/`) stay only for a
  future App Store app (a web wrapper fails review 4.2); `android/` is never uploaded — same app id.
  Their native edits are hand-made — never regenerate those folders without carrying them over.
- **The brand is PowerHouse, for now.** It is `brand.name` in `src/i18n/`, the manifest, `index.html`
  and the icons. The badge is `public/brand/logo.svg`, redrawn from the gym's own; every icon, splash and
  store graphic is rendered from it, so no phone depends on the font its lettering is set in. Storage keys stay `trainhub.*` — renaming one signs everyone out and orphans the outbox.

## Traps

**RLS: owner-only restrictions must be `AS RESTRICTIVE`.** Permissive policies on the same table and command
are OR'd together, so "trainers may not delete athletes" written as an extra permissive policy is silently a
no-op. This is the single easiest way to ship an unenforced permission here.

**`logged_by` cannot be a column DEFAULT.** A Postgres default may not reference a sibling column, so it is a
BEFORE INSERT trigger plus an INSERT policy `with check (logged_by = app.my_membership())`.

**Sort sets and blocks by `(position, id)`, never `position` alone.** Two offline inserts can mint the same
position.

**Never render a coaching number without its date and author.** "80×8" alone is worse than nothing, because
the coach loads a bar with it. The rendering is always "80×8 · 12 Αυγ · Μαρία".

**Parse decimals with `parseDecimal`, never `Number()`.** `Number("72,5")` is `NaN`, a Greek trainer types a
comma, and that NaN propagates into every volume total and chart. This is the likeliest silent data loss in
the whole app.

**Wrap every `localStorage` / IndexedDB access in try/catch.** In private mode and locked-down browsers the
accessor itself throws, not just the read.

**Mutations run with `networkMode: 'always'`, and an empty error code is "no network".** React Query's
default pauses a mutation offline, so the write never reaches the outbox and dies with the tab. And
postgrest-js reports a dropped connection as `code: ''`: read as a refusal, it dead-letters the coach's sets.

**PostgREST cuts an answer at 1000 rows and says nothing.** A read that can grow goes through `allRows` /
`rowsForIds` in `src/data/repo/supabase.ts`, with a total order; ids travel in the URL, a hundred at a time.

**Links the app hands out are built from `publicOrigin()`, never `window.location.origin`.** In the
store apps the origin is the phone (`https://localhost`); an invite built from it opens nothing.

**The staff's free text never reaches an athlete.** `notes`, `sessions.notes`, `blocks.note` and
`sets.note` are written for the next coach. `my_athlete_portal()` leaves them out by name, and the local
repository's `portalOf()` nulls them. A new free-text column is staff-only until someone decides otherwise.

**`.well-known/` must deploy.** Firebase's default `**/.*` ignore rule drops it, and without
`assetlinks.json` the Play Store app shows a browser URL bar. It is removed from `firebase.json`; keep it out.

**Notes are append-only.** There is no UPDATE policy on `notes.body`. That is what keeps them safe under
last-write-wins — otherwise a trainer holding a stale athlete row republishes old notes over a colleague's.

## The Streamlit pilot in `streamlit/`

A second client on the same Supabase project, for the first-phase pilot. It signs
trainers in with a **username and password** — `Dimitris` becomes
`dimitris@<USERNAME_DOMAIN>` internally — so `auth.uid()` is real and every
trigger and policy in `001_init.sql` works untouched. Deployed from `main` on
Streamlit Community Cloud, entry point `streamlit_app.py` at the repository root.

### Traps that are specific to it

**`@st.cache_resource` and `@st.cache_data` are global to the server process.**
One Python process serves every trainer. Cache the Supabase client and the next
visitor inherits the previous one's JWT — their gym, their identity on every set
they write. The client lives in `st.session_state`, which is per browser session.

**Every `@st.cache_data` takes `gym_id` as its first argument**, even where the
body ignores it. A cache hit is served from this process and never reaches
PostgREST, so RLS never sees the request: leave the tenant out of the key and
gym B is served gym A's athletes out of memory, past every policy.

**`service_role` touches `auth.users` and nothing else.** It is confined to
`lib/admin.py`, for creating accounts. The moment it reads or writes any
`public.*` table, the 44 policies stop being what protects the data — and
`sessions_stamp_author()` raises without a JWT anyway, so a session cannot even
be created.

**Checking a signature is not checking the screen.** `st.navigation(...,
position="top")` is accepted by the signature and ignored by the renderer in
1.62; combined with a collapsed sidebar whose control the app hides, it put six
of seven screens behind no door at all, with no error. Every test until then had
stopped at the sign-in form — the screen before the broken one. `tests/` is the
answer to that: `python3 tests/run.py` presses real buttons through
`streamlit.testing.v1.AppTest` against an in-memory PostgREST, and
`streamlit run tests/demo_app.py` puts the whole app in a browser with no
Supabase behind it.

**A fragment never passes `auth.gate()`.** The exercise cards are one, so they renew the sign-in themselves
(`auth.renew()`); without it every set was refused after an hour on the same workout.

**Set boxes take their value from `_prime_form`, never from `value=` or `clear_on_submit`.** A folded card
drops its boxes' state, a keyed box ignores a new `value=`, and `clear_on_submit` also wipes a refused form.

**Ask for every column you read.** PostgREST returns exactly the columns named
in `.select(...)` and nothing complains about the rest — a screen reading one it
forgot to ask for gets `None` and renders an empty string. `equipment` was
missing from the log screen's catalogue read for a week: the όργανο never
appeared anywhere, and the code that was supposed to show it looked correct.
The fake in `tests/` projects the select list for this reason.

**Equipment belongs to the block, chosen from the exercise's list — never to the set.**
40 kg of dumbbells is not 80 kg of barbell. `exercises.equipment_options` (011)
says what an exercise can be done with: one tool = fixed by the name and
preselected («Cable Lateral Raise»); several = the coach picks at log time,
nothing preselected («Bench Press»); NULL = an exercise from before 011. The
block records the tool actually used (008), and "τελευταία φορά" is keyed on
(exercise, tool). For an exercise with several tools, `exercises.equipment` is
only the schema's required fallback: never print it as if it were known — use
`exercises.implement_of()`. Exercise names live in `name_en` (English only,
one namespace for uniqueness); `name_el` is NULL on the gym's catalogue.

**The app ships before the SQL.** Streamlit Cloud redeploys on merge; the owner
pastes migrations by hand later. A select naming a column the database does not
have yet is refused outright (42703), so a read of a new column goes through a
probe (`exercises.has_tool_lists`, `blocks.has_012`, `programs.has_013`, `share.has_014`) until the paste has happened. The files at
the repository root are the paste copies; `supabase/tests/run.sh` fails if they
differ from their migration by a byte. A migration without a paste copy is never
run: 005, 007 and 008 had none, the gym's database never got 008, and every
screen that reads `blocks.equipment` was refused until a catch-up paste
(`trainhub-προηγουμενες-αλλαγες.sql`).

**The one door for anon is `shared_progress(token)`.** Since 016 it leaves out `notes` / `note` by name;
re-adding a column there sends it to whoever a parent forwards the link to. A shared progress link
(`?share=<token>`, drawn in `app.py` before the gate) reads through that SECURITY
DEFINER function and nothing else; no table has an anon grant or policy. Widen
what it returns and you widen what a forwarded link shows to anyone who has it.
The link's period (014) is enforced there too, never by the page.

**The small bar is offered, never stored as an exercise's tool.** `small_barbell`
(013) appears beside «Μπάρα» via `exercises.with_small_bar()` once 013 has run;
`exercises.BASE_TOOLS` is every other tool, and is what a tool list is written
from, so a database before 013 is never sent a value it would refuse.

**The SQL editor may split a paste.** Supabase ran 011 one statement at a time,
each in a session of its own: the temp table one statement created was gone by
the next (42P01), and the DDL before it committed with nothing after it. A
paste that must be atomic, or that keeps anything in the session, is ONE
statement — a DO block. `run.sh` checks 011's shape.

## Conventions

- Comment **why**, never **what**. A comment restating the line above it gets deleted in review.
- Code, identifiers and comments are English. UI strings are Greek first, and live only in `src/i18n/`.
- `src/domain/types.ts` is the contract. When the schema changes, it changes in the same commit.
- Pure logic goes in `src/domain/` with tests. Nothing there does I/O.
- 44px minimum hit target, and nothing destructive within a thumb's width of something routine.

## The design handoff is not fully trustworthy

`trainhub_web_handoff/` is the visual and behavioural spec, but: all seven `screens/*.png` are JPEGs with a
`.png` extension, `workout-log.png` is byte-identical to `athlete-detail.png`, and two others are stale
Athletes-list captures. There is no reference image for the Workout Log. Use the running prototype
(`design_reference/TrainHub.html`) rather than the screenshots, and treat `README.md` in that package as out
of date wherever it disagrees with the prototype source.

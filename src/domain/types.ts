/**
 * Domain types.
 *
 * These mirror `supabase/migrations/001_init.sql` exactly. When the schema changes,
 * this file changes in the same commit — it is the contract every other module imports.
 *
 * Three shapes deliberately differ from the design prototype (see the build plan):
 *  1. A set is a ROW, not a leaf of a nested session document. The smallest write is one
 *     set, so two coaches appending to the same session merge as a union.
 *  2. `gymId` is on every entity. It cannot be added once real history exists.
 *  3. Authorship is two fields: `loggedBy` (server-stamped, immutable) and `creditedTo`
 *     (editable). One field alone cannot represent both "who typed this" and "whose
 *     session it was", and the workaround for that is a shared login.
 */

/** UUIDv7 — client-minted, so an offline insert needs no round-trip. */
export type Uuid = string
/** `YYYY-MM-DD`, always the gym's local date (never a UTC slice of an instant). */
export type LocalDate = string
/** ISO-8601 instant. */
export type Timestamp = string

export type MemberRole = 'owner' | 'trainer'
export type MemberStatus = 'invited' | 'active' | 'removed'

/**
 * What a set actually measures. The prototype stored 20 treadmill minutes and 10
 * pull-ups identically as `{kg: 0, reps: N}`, so every volume total silently counted
 * both as zero.
 */
export type SetKind = 'weight_reps' | 'bodyweight' | 'duration' | 'distance'
export type SessionStatus = 'active' | 'finished'

export type ExerciseCategory = 'upper' | 'lower' | 'core' | 'cardio' | 'mobility'
export type Equipment =
  | 'barbell'
  | 'dumbbell'
  | 'machine'
  | 'cable'
  | 'bodyweight'
  | 'cardio'
  | 'kettlebell'
  /** Its own value, not `machine`: 60 kg on a Smith rack and on a chest press are not comparable. */
  | 'smith'
  /** Their own values rather than `other`, because a load only compares within one implement. */
  | 'ez_bar'
  | 'trap_bar'
  | 'sandbag'
  | 'bosu'
  | 'box'
  | 'equalizer'
  /** A short bar (013): its own tool, so plates on it are never read as kilos on a 20 kg bar. */
  | 'small_barbell'
  | 'other'

/** Columns every table carries. Reads always filter `deletedAt === null`. */
export interface Auditable {
  createdAt: Timestamp
  updatedAt: Timestamp
  /** Soft delete. A hard delete is invisible to sync and the row resurrects. */
  deletedAt: Timestamp | null
  createdBy: Uuid | null
}

export interface Gym extends Auditable {
  id: Uuid
  name: string
  /** IANA zone. Drives `Session.localDate`; never inferred from the device. */
  timezone: string
  displayUnit: 'kg' | 'lb'
}

export interface Membership extends Auditable {
  id: Uuid
  gymId: Uuid
  /** `auth.users.id`. Null while an invite is outstanding. */
  userId: Uuid | null
  displayName: string
  email: string
  role: MemberRole
  status: MemberStatus
}

export interface Athlete extends Auditable {
  id: Uuid
  gymId: Uuid
  fullName: string
  /** Soft ownership — a filter and a reporting dimension, never an access fence. */
  coachMembershipId: Uuid | null
  /** "Δύναμη, εβδ. 3/6" — one line of prose, not a template engine. */
  planPhase: string | null
  planFocus: string | null
  birthDate: LocalDate | null
  phone: string | null
  email: string | null
}

export type MuscleRole = 'primary' | 'secondary'

/**
 * A μυϊκή ομάδα — the fine axis the gym owner asked for, sitting alongside
 * `ExerciseCategory` rather than replacing it.
 *
 * `region` is that coarse category, denormalised here so the picker can group the groups
 * ("Άνω κορμός" → Στήθος, Πλάτη, Ώμοι…) without joining the whole catalogue first. Category
 * stays the body region on every historical block and keeps driving the pill colours; this is
 * an additional column of the same sheet, not a rename of it.
 *
 * `slug` is the canonical form `normalizeText()` produces — accentless, lowercase, final
 * sigma folded — because it is matched against what a coach types, exactly like an alias.
 *
 * `position` exists so the picker opens on Στήθος rather than on whatever sorts first: in
 * Greek alphabetical order Τρικέφαλοι lands above Στήθος, which is nobody's mental model.
 */
export interface MuscleGroup extends Auditable {
  id: Uuid
  /** `null` = the shared taxonomy every gym reads. Non-null = this gym's own addition. */
  gymId: Uuid | null
  slug: string
  /** Greek is required; English is the courtesy, as everywhere else in this schema. */
  nameEl: string
  nameEn: string | null
  region: ExerciseCategory
  position: number
}

/**
 * Which muscles an exercise trains, and how directly.
 *
 * Many-to-many with a role rather than a column on `Exercise`, because a bench press is
 * chest PRIMARY and triceps plus front delts SECONDARY. A single column forces a lie, and
 * the lie defeats the only question the axis exists to answer: how much chest work has this
 * athlete actually done.
 *
 * No `id`: the primary key is `(exerciseId, muscleGroupId)`, so the same pairing can never
 * be inserted twice by two offline devices. `gymId` is denormalised as on every other table,
 * and is `null` for a link between two shared rows.
 */
export interface ExerciseMuscle extends Auditable {
  exerciseId: Uuid
  muscleGroupId: Uuid
  gymId: Uuid | null
  role: MuscleRole
}

/** One line of `Exercise.muscles`: the group itself, not just its id. */
export interface ResolvedMuscle {
  group: MuscleGroup
  role: MuscleRole
}

export interface Exercise extends Auditable {
  id: Uuid
  /** `null` = the shared bilingual catalogue. Non-null = this gym's own addition. */
  gymId: Uuid | null
  /** Null on the gym's English-only rows, so every renderer falls back to `nameEn`. */
  nameEl: string | null
  nameEn: string | null
  category: ExerciseCategory
  /** The usual implement — and, when `equipmentOptions` lists two or more, only a fallback. */
  equipment: Equipment
  /**
   * Which implements this movement may be done with. Three meanings, because the catalogue
   * holds both kinds of movement and the legacy rows that predate the distinction:
   *  - `null` — legacy, any implement; `equipment` is the usual one.
   *  - one element — the tool is fixed by the exercise ("Cable Lateral Raise" is a cable).
   *  - two or more — the coach chooses among exactly these at log time ("Bench Press" with a
   *    bar, dumbbells or the Smith), so `equipment` alone says nothing about a given block.
   * When non-null it is non-empty and contains `equipment`; the schema checks both.
   */
  equipmentOptions: Equipment[] | null
  defaultSetKind: SetKind
  defaultRestS: number
  /** Fold a duplicate into the canonical row without orphaning historical blocks. */
  mergedIntoId: Uuid | null
  isArchived: boolean
  /**
   * Optional and absent by default — `listExercises` returns bare rows and the picker joins
   * the taxonomy itself. Making it required would break every construction site in the app
   * and, worse, would make the type claim something the repositories do not actually return.
   */
  muscles?: ResolvedMuscle[]
}

export interface ExerciseAlias {
  id: Uuid
  exerciseId: Uuid
  gymId: Uuid | null
  /** Lowercased, diacritic-stripped. Two coaches genuinely call one machine two things. */
  normAlias: string
}

export interface Session extends Auditable {
  id: Uuid
  gymId: Uuid
  athleteId: Uuid
  /** Stamped by a BEFORE INSERT trigger from `auth.uid()`. Never writable by a client. */
  loggedBy: Uuid
  /** Editable, defaults to `loggedBy`. Every change writes a `session_events` row. */
  creditedTo: Uuid | null
  appointmentId: Uuid | null
  title: string | null
  notes: string | null
  status: SessionStatus
  startedAt: Timestamp
  finishedAt: Timestamp | null
  /** Trigger-derived: `(startedAt at time zone gym.timezone)::date`. */
  localDate: LocalDate
  /** The programme assignment and step of its order this workout was (013). */
  athleteProgramId?: Uuid | null
  programStep?: number | null
}

/**
 * One movement inside one session.
 *
 * It carries the όργανο as well as the exercise, because one movement can be done with
 * several: «Πιέσεις Στήθους» is one catalogue row (the gym's unique-name index says so) and
 * the block says whether today it was the bar or the dumbbells. It is on the block and not
 * on the set because one block is one movement with one implement, so 40 kg of dumbbells can
 * never be read as 80 kg of barbell — which is the whole reason equipment is stored at all.
 */
export interface Block extends Auditable {
  id: Uuid
  gymId: Uuid
  sessionId: Uuid
  exerciseId: Uuid
  /** Sort by `(position, id)` — two offline inserts can mint the same position. */
  position: number
  /** About THIS workout ("πονάει ο ώμος, πήγαμε ελαφρύ") — not the athlete's durable notes. */
  note: string | null
  /**
   * The implement of this execution. `null` means whatever the exercise says, which is every
   * block written before the column existed — except on an exercise with several
   * `equipmentOptions`, where it means the pick was not recorded. Resolve it with
   * `blockEquipment`, never by hand: it is also the implement the matched history was done with.
   */
  equipment: Equipment | null
  /** Shared by the two blocks of a superset (012). Absent or null: an ordinary exercise. */
  supersetId?: Uuid | null
  /** The muscle group this exercise counted toward today (012). Absent or null: its primary. */
  muscleGroupId?: Uuid | null
  /** The programme item this block was started from (013), for its target. */
  programItemId?: Uuid | null
}

/** A named programme of numbered days (013). `athleteId` null = a gym template. Owner-written. */
export interface Program extends Auditable {
  id: Uuid
  gymId: Uuid
  name: string
  athleteId: Uuid | null
  notes: string | null
}

export interface ProgramDay {
  id: Uuid
  gymId: Uuid
  programId: Uuid
  /** «Ημέρα N». What an athlete's `sequence` refers to. */
  position: number
  name: string | null
  createdAt: Timestamp
  deletedAt: Timestamp | null
  createdBy: Uuid | null
}

/** One prescribed exercise of a day: sets, and reps or seconds, optionally a load. */
export interface ProgramItem {
  id: Uuid
  gymId: Uuid
  dayId: Uuid
  position: number
  exerciseId: Uuid
  equipment: Equipment | null
  muscleGroupId: Uuid | null
  sets: number
  reps: number | null
  loadKg: number | null
  seconds: number | null
  note: string | null
  createdAt: Timestamp
  deletedAt: Timestamp | null
  createdBy: Uuid | null
}

/** Who follows which programme, in which order of day positions. One live row per athlete. */
export interface AthleteProgram {
  id: Uuid
  gymId: Uuid
  athleteId: Uuid
  programId: Uuid
  /** Day positions in training order, e.g. [1, 2, 1, 3]; the next workout offers the step after the last. */
  sequence: number[]
  createdAt: Timestamp
  deletedAt: Timestamp | null
  createdBy: Uuid | null
}

/** A read-only link to one athlete's progress (013), read through `shared_progress(token)`. */
export interface AthleteShare {
  token: Uuid
  gymId: Uuid
  athleteId: Uuid
  createdAt: Timestamp
  revokedAt: Timestamp | null
  createdBy: Uuid | null
  /** What the link covers (014): the last N days as of opening, or fixed `fromDate`–`toDate`. Neither: 400 days. */
  periodDays?: number | null
  fromDate?: LocalDate | null
  toDate?: LocalDate | null
}

export interface WorkoutSet extends Auditable {
  id: Uuid
  gymId: Uuid
  blockId: Uuid
  position: number
  kind: SetKind
  /** The plan. Populated only if this gym pre-writes workouts. */
  targetKg: number | null
  targetReps: number | null
  /** The performance. Canonical units are kg and metres. */
  loadKg: number | null
  reps: number | null
  seconds: number | null
  meters: number | null
  rpe: number | null
  note: string | null
  /** `null` means prescribed but not yet performed — not "missed". */
  doneAt: Timestamp | null
}

/**
 * Append-only. There is no UPDATE policy on `body`, which is what makes notes safe
 * under last-write-wins: otherwise a trainer holding a three-week-old athlete row
 * republishes stale notes over a colleague's addition.
 */
export interface Note {
  id: Uuid
  gymId: Uuid
  athleteId: Uuid
  sessionId: Uuid | null
  body: string
  /** Pinned notes render on the Briefing Card and in the Log screen header. */
  pinned: boolean
  author: Uuid
  createdAt: Timestamp
  dismissedAt: Timestamp | null
  dismissedBy: Uuid | null
}

export interface Invite {
  id: Uuid
  gymId: Uuid
  email: string | null
  role: MemberRole
  expiresAt: Timestamp
  maxUses: number
  uses: number
  revokedAt: Timestamp | null
  acceptedAt: Timestamp | null
  acceptedBy: Uuid | null
  createdAt: Timestamp
  /** Present exactly once, in the response that mints it. Never stored, never re-readable. */
  secret?: string
}

export type AppointmentType = 'personal' | 'assessment' | 'group' | 'program'
export type AppointmentStatus = 'scheduled' | 'done'

export interface Appointment extends Auditable {
  id: Uuid
  gymId: Uuid
  athleteId: Uuid
  membershipId: Uuid | null
  date: LocalDate
  /** `HH:mm`, in the gym's timezone. */
  time: string
  durationMin: number
  type: AppointmentType
  notes: string | null
  status: AppointmentStatus
  /** Set when "Start session" creates a log from this appointment. */
  sessionId: Uuid | null
}

// ---------------------------------------------------------------------------
// Read models — what screens actually consume.
// ---------------------------------------------------------------------------

/** A session with its blocks and sets rehydrated, for the Log screen. */
export interface SessionTree extends Session {
  blocks: Array<Block & { sets: WorkoutSet[] }>
}

/**
 * The previous top set for one exercise. Always rendered WITH its date and author —
 * a coaching number without provenance is worse than no number, because the coach
 * loads a bar with it.
 */
export interface LastPerformance {
  kind: SetKind
  loadKg: number | null
  reps: number | null
  seconds: number | null
  meters: number | null
  date: LocalDate
  authorName: string | null
  /**
   * The heaviest kilos of that workout, and how many workouts in a row (ending with it) peaked at
   * exactly those kilos on this exercise and tool. Absent when no set carried kilos.
   */
  sameLoad?: { kg: number; workouts: number }
  /**
   * The workouts before this one on the same exercise and tool, newest first, at most
   * PREVIOUS_SHOWN of them: three in a row tell a stall from a climb. Each is its top set with
   * its own day and author, never a bare number.
   */
  previous?: Array<Omit<LastPerformance, 'sameLoad' | 'previous'>>
}

/** Everything the Briefing Card needs above the fold. */
export interface Briefing {
  athlete: Athlete
  coachName: string | null
  pinnedNotes: Array<Note & { authorName: string | null }>
  latestNote: (Note & { authorName: string | null }) | null
  lastSession: {
    id: Uuid
    localDate: LocalDate
    title: string | null
    authorName: string | null
    topLines: string[]
  } | null
}

// ---------------------------------------------------------------------------
// Athlete accounts (015). An athlete is not a membership: no table policy admits them, and
// everything they read comes through `my_athlete()` and `my_athlete_portal()`.
// ---------------------------------------------------------------------------

/** Who a signed-in athlete is. Enough to pick the panel and title it — `my_athlete()`. */
export interface AthleteIdentity {
  gymId: Uuid
  gymName: string
  athleteId: Uuid
  fullName: string
}

/** One name the athlete's sheet prints: an author or the coach. Nothing else about staff. */
export interface PortalStaff {
  id: Uuid
  displayName: string
}

/**
 * Everything an athlete sees, from `my_athlete_portal()`. The free-text columns the staff
 * write for each other — `notes`, `sessions.notes`, `blocks.note`, `sets.note` — never leave
 * the server, so here they are always null rather than absent: the shared components that
 * render these rows read the field either way.
 */
export interface AthletePortal {
  gym: Pick<Gym, 'id' | 'name' | 'timezone' | 'displayUnit'>
  athlete: Pick<Athlete, 'id' | 'gymId' | 'fullName' | 'coachMembershipId' | 'planPhase' | 'planFocus'>
  staff: PortalStaff[]
  sessions: Session[]
  blocks: Block[]
  sets: WorkoutSet[]
  /** Every exercise a block names, deleted or merged or not: old sessions keep their names. */
  exercises: Exercise[]
}

/**
 * The programme an athlete follows, as `my_athlete_program()` (016) returns it: names and
 * targets only. The owner's remarks (`programs.notes`, `program_items.note`) are not in it.
 */
export interface PortalProgramItem {
  id: Uuid
  position: number
  exerciseId: Uuid
  nameEn: string | null
  nameEl: string | null
  equipment: Equipment | null
  sets: number
  reps: number | null
  loadKg: number | null
  seconds: number | null
}

export interface PortalProgramDay {
  id: Uuid
  position: number
  name: string | null
  items: PortalProgramItem[]
}

export interface PortalProgram {
  id: Uuid
  name: string
  /** Day positions in training order, e.g. [1, 2, 1]. */
  sequence: number[]
  /** The step of `sequence` the athlete's last workout trained, or null before the first. */
  lastStep: number | null
  days: PortalProgramDay[]
}

/** What the staff see about one athlete's account — `athlete_access()`. */
export interface AthleteAccess {
  linked: boolean
  linkedAt: Timestamp | null
  /** The address the athlete signs in with, which may not be `athletes.email`. */
  email: string | null
  /** Expiry of the one live, unredeemed link, if there is one. */
  pendingExpires: Timestamp | null
}

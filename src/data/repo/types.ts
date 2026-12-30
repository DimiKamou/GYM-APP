/**
 * The repository contract.
 *
 * Two implementations satisfy it: `supabaseRepo` talks to PostgREST and queues its writes
 * through the outbox, and `localRepo` keeps everything in IndexedDB against seeded demo data.
 * The screens never know which one they have.
 *
 * That seam is not a testing convenience. Until the gym owner creates the Supabase project
 * there is no server to talk to, and an app that cannot be opened cannot be judged — a trainer
 * deciding whether this beats their clipboard has to be able to hold it. The local repo is how
 * the whole product is clickable on day zero.
 *
 * Every read filters `deletedAt`. Every write is expressed as an intent the outbox can replay,
 * so nothing here returns a server-generated id: ids are minted client-side (UUIDv7) and the
 * caller already knows them.
 */

import type {
  Appointment,
  AppointmentType,
  Athlete,
  AthleteProgram,
  PortalProgram,
  AthleteShare,
  Block,
  Program,
  ProgramDay,
  ProgramItem,
  AthleteAccess,
  AthleteIdentity,
  AthletePortal,
  Briefing,
  Equipment,
  Exercise,
  ExerciseCategory,
  ExerciseMuscle,
  Gym,
  Invite,
  LastPerformance,
  LocalDate,
  Membership,
  MemberRole,
  MuscleGroup,
  MuscleRole,
  Note,
  Session,
  SessionTree,
  SetKind,
  Uuid,
  WorkoutSet,
} from '@/domain/types'

/** One row of the exercise picker's "this athlete, recently" list. */
export interface RecentExercise {
  exercise: Exercise
  lastUsed: LocalDate
  timesUsed: number
}

/** What the Progress section needs; the pure functions in `@/domain/analytics` do the maths. */
export interface ProgressData {
  sessions: Session[]
  sets: WorkoutSet[]
  /**
   * The columns analytics reads, plus what a past workout is drawn and reloaded with: the
   * block's own tool, its superset and the group it was logged for. Optional, so a fixture
   * written before them still satisfies the type.
   */
  blocks: Array<
    { id: Uuid; sessionId: Uuid; exerciseId: Uuid; position: number; deletedAt: string | null } & Partial<
      Pick<Block, 'equipment' | 'supersetId' | 'muscleGroupId' | 'note'>
    >
  >
  exercises: Exercise[]
  /**
   * The muscle axis, optional so a repository that predates it still satisfies the type and
   * `bodyPartShare` keeps working untouched. Both are needed together: `muscleGroupShare`
   * cannot name a group without the rows, and cannot attribute a set without the links.
   */
  muscleGroups?: MuscleGroup[]
  exerciseMuscles?: ExerciseMuscle[]
}

export interface NewSessionInput {
  id: Uuid
  athleteId: Uuid
  title?: string | null
  /** Omitted means now. Supplied when a coach logs yesterday's session from the desk. */
  startedAt?: string
}

/** What a block carries beyond its exercise: the όργανο of this execution, and a line about it. */
export interface BlockExtras {
  /** Omitted or `null` = the exercise's own equipment, which is what every old block means. */
  equipment?: Equipment | null
  note?: string | null
  /** Shared with the other half of a superset (012). */
  supersetId?: Uuid | null
  /** The muscle group the coach logged it for (012). Null: the exercise's primary. */
  muscleGroupId?: Uuid | null
  /** The programme item it was started from (013), for its target. */
  programItemId?: Uuid | null
}

/** What the server's schema can hold yet. The app ships before the paste (CLAUDE.md). */
export interface SchemaCaps {
  /** 012: blocks.superset_id and blocks.muscle_group_id. */
  blockGroups: boolean
  /** 013: programmes, athlete_programs, blocks.program_item_id, athlete_shares. */
  programs: boolean
  /** 014: athlete_shares.period_days / from_date / to_date. */
  sharePeriods: boolean
}

export const ALL_CAPS: SchemaCaps = { blockGroups: true, programs: true, sharePeriods: true }

export interface NewSetInput {
  id: Uuid
  blockId: Uuid
  kind: SetKind
  position: number
  loadKg?: number | null
  reps?: number | null
  seconds?: number | null
  meters?: number | null
  rpe?: number | null
}

/** One row of `exercise_muscles`, as a caller states it. */
export interface ExerciseMuscleInput {
  muscleGroupId: Uuid
  role: MuscleRole
}

export interface NewExerciseInput {
  id: Uuid
  /**
   * At least one of the two, as `exercises_has_a_name` demands. The gym's own catalogue (011)
   * is English-only — one namespace for uniqueness, `name_el` NULL — so the forms send
   * `nameEn` alone; the shared bilingual catalogue and older callers still send Greek.
   */
  nameEl?: string | null
  nameEn?: string | null
  category: ExerciseCategory
  equipment: Exercise['equipment']
  defaultSetKind?: SetKind
  /**
   * Files the new exercise into its muscle groups in the same call. The trainer is standing
   * in a live session when they add "Πιέσεις Στήθους σε μηχάνημα"; a second round-trip to
   * classify it is a second chance to leave it unclassified forever.
   */
  muscles?: readonly ExerciseMuscleInput[]
}

export interface NewMuscleGroupInput {
  id: Uuid
  nameEl: string
  nameEn?: string | null
  /** The coarse body region, so the new group sorts into the same sections as the shared ones. */
  region: ExerciseCategory
  /** Defaults to the folded form of `nameEl` — the shape `normalizeText()` produces. */
  slug?: string
  /** Defaults to after this gym's existing groups, so a new group never displaces Στήθος. */
  position?: number
}

export interface NewAppointmentInput {
  id: Uuid
  athleteId: Uuid
  membershipId: Uuid | null
  date: LocalDate
  time: string
  durationMin?: number
  type: AppointmentType
  notes?: string | null
}

/**
 * How a write reached the server, surfaced so the UI can be honest rather than optimistic.
 * `queued` is the normal offline state and is not an error.
 */
export type WriteState = 'saved' | 'queued' | 'failed'

export interface Repo {
  /** Which implementation is live. The Settings screen says so out loud. */
  readonly kind: 'supabase' | 'local'

  // ---- reads ----
  getGym(gymId: Uuid): Promise<Gym | null>
  listTeam(gymId: Uuid): Promise<Membership[]>
  listInvites(gymId: Uuid): Promise<Invite[]>

  listAthletes(gymId: Uuid, search?: string): Promise<Athlete[]>
  getAthlete(gymId: Uuid, athleteId: Uuid): Promise<Athlete | null>
  /** The five-second read: pinned warnings, the latest note, and the last session in one line. */
  getBriefing(gymId: Uuid, athleteId: Uuid): Promise<Briefing | null>
  listAthleteSessions(gymId: Uuid, athleteId: Uuid): Promise<Session[]>
  /** Every live session in the gym from `from` on: the owner's dashboard and the team's activity. */
  listGymSessions(gymId: Uuid, from: LocalDate): Promise<Session[]>
  listNotes(gymId: Uuid, athleteId: Uuid): Promise<Array<Note & { authorName: string | null }>>
  getProgressData(gymId: Uuid, athleteId: Uuid): Promise<ProgressData>

  getSessionTree(gymId: Uuid, sessionId: Uuid): Promise<SessionTree | null>

  listExercises(gymId: Uuid): Promise<Exercise[]>
  /**
   * Exercises by id, deleted or merged or not. History reads with this: 011 retired half the
   * gym's old list by `deleted_at`, and every session logged before it still points at those
   * rows. The live catalogue cannot name them; their own ids can. Optional and probed for.
   */
  getExercisesByIds?(gymId: Uuid, ids: readonly Uuid[]): Promise<Exercise[]>
  /** The shared taxonomy plus this gym's own groups, in display order — never alphabetical. */
  listMuscleGroups(gymId: Uuid): Promise<MuscleGroup[]>
  /**
   * Every exercise↔muscle link this gym can see: the shared catalogue's own classification
   * plus anything the gym has filed itself.
   *
   * Optional, and probed for rather than required, in the same shape as `unarchiveExercise`.
   * A repository that cannot answer leaves the picker grouping everything under "χωρίς μυϊκή
   * ομάδα", which is a degraded sheet rather than a broken one — and `Exercise.muscles` stays
   * absent by default precisely so no screen mistakes "not loaded" for "not classified".
   */
  listExerciseMuscles?(gymId: Uuid): Promise<ExerciseMuscle[]>
  /**
   * The picker's first screen. Personal training is repetitive, so the eight exercises this
   * athlete did most recently beat any search box. Falls back to the gym's most-logged when
   * an athlete is brand new — the first session with a client is when a coach is most distracted.
   */
  listRecentExercises(gymId: Uuid, athleteId: Uuid, limit?: number): Promise<RecentExercise[]>
  /**
   * Never rendered without its date and author. `equipment` is the asking block's own
   * implement (`null` = the exercise's default): only history done with the same effective
   * implement answers, because 40 kg of dumbbells is not 80 kg of barbell.
   */
  getLastPerformance(
    gymId: Uuid,
    athleteId: Uuid,
    exerciseId: Uuid,
    excludeSessionId?: Uuid,
    equipment?: Equipment | null,
  ): Promise<LastPerformance | null>

  listAppointments(gymId: Uuid, from: LocalDate, to: LocalDate): Promise<Appointment[]>

  // ---- writes ----
  createSession(gymId: Uuid, input: NewSessionInput): Promise<WriteState>
  updateSession(gymId: Uuid, sessionId: Uuid, patch: Partial<Pick<Session, 'title' | 'notes' | 'creditedTo' | 'localDate' | 'startedAt' | 'finishedAt' | 'athleteProgramId' | 'programStep'>>): Promise<WriteState>
  finishSession(gymId: Uuid, sessionId: Uuid): Promise<WriteState>
  deleteSession(gymId: Uuid, sessionId: Uuid): Promise<WriteState>
  /** The undo of `deleteSession`: one field back, and its blocks and sets are reachable again. */
  restoreSession(gymId: Uuid, sessionId: Uuid): Promise<WriteState>

  addBlock(gymId: Uuid, sessionId: Uuid, blockId: Uuid, exerciseId: Uuid, position: number, extras?: BlockExtras): Promise<WriteState>
  /** Retargets the block. `equipment` omitted leaves the block's own implement as it was. */
  setBlockExercise(gymId: Uuid, blockId: Uuid, exerciseId: Uuid, equipment?: Equipment | null): Promise<WriteState>
  /** The tool and the muscle group of a block, changed in place; omitted fields stay. */
  updateBlock(gymId: Uuid, blockId: Uuid, patch: Partial<Pick<Block, 'equipment' | 'muscleGroupId' | 'supersetId'>>): Promise<WriteState>
  /** Which of 012–014 the database has. Local: all of them. */
  capabilities(gymId: Uuid): Promise<SchemaCaps>
  deleteBlock(gymId: Uuid, blockId: Uuid): Promise<WriteState>

  addSet(gymId: Uuid, input: NewSetInput): Promise<WriteState>
  updateSet(gymId: Uuid, setId: Uuid, patch: Partial<Pick<WorkoutSet, 'loadKg' | 'reps' | 'seconds' | 'meters' | 'rpe' | 'note' | 'doneAt'>>): Promise<WriteState>
  deleteSet(gymId: Uuid, setId: Uuid): Promise<WriteState>
  /** Undo is the affordance, not a confirm dialog. Restores a soft-deleted row in place. */
  restoreSet(gymId: Uuid, setId: Uuid): Promise<WriteState>

  createAthlete(gymId: Uuid, athleteId: Uuid, fullName: string): Promise<WriteState>
  updateAthlete(gymId: Uuid, athleteId: Uuid, patch: Partial<Pick<Athlete, 'fullName' | 'coachMembershipId' | 'planPhase' | 'planFocus' | 'phone' | 'email' | 'birthDate'>>): Promise<WriteState>
  archiveAthlete(gymId: Uuid, athleteId: Uuid): Promise<WriteState>

  createExercise(gymId: Uuid, input: NewExerciseInput): Promise<WriteState>
  /**
   * Replaces an exercise's whole link set — the smallest write that cannot leave a
   * half-applied classification behind, and the only shape that coalesces correctly when two
   * coaches reclassify the same movement offline.
   *
   * Only a gym's own exercises can be refiled. The shared catalogue ships classified and no
   * gym may write it, exactly as `archiveExercise` refuses a `gymId === null` row.
   */
  setExerciseMuscles(gymId: Uuid, exerciseId: Uuid, links: readonly ExerciseMuscleInput[]): Promise<WriteState>
  createMuscleGroup(gymId: Uuid, input: NewMuscleGroupInput): Promise<WriteState>
  archiveExercise(gymId: Uuid, exerciseId: Uuid): Promise<WriteState>
  /**
   * The undo half of archiveExercise. Optional on the interface because the hook probes for it,
   * but a repo without it forces a confirm dialog on every archive — and the rule here is undo,
   * not confirm, everywhere except removing an athlete or a trainer.
   */
  unarchiveExercise?(gymId: Uuid, exerciseId: Uuid): Promise<WriteState>

  /** Append-only: there is no updateNote. A correction is a new note. */
  addNote(gymId: Uuid, noteId: Uuid, athleteId: Uuid, body: string, opts?: { pinned?: boolean; sessionId?: Uuid | null }): Promise<WriteState>
  setNotePinned(gymId: Uuid, noteId: Uuid, pinned: boolean): Promise<WriteState>
  dismissNote(gymId: Uuid, noteId: Uuid): Promise<WriteState>

  createAppointment(gymId: Uuid, input: NewAppointmentInput): Promise<WriteState>
  updateAppointment(gymId: Uuid, appointmentId: Uuid, patch: Partial<Pick<Appointment, 'date' | 'time' | 'durationMin' | 'type' | 'notes' | 'status' | 'membershipId' | 'sessionId'>>): Promise<WriteState>
  deleteAppointment(gymId: Uuid, appointmentId: Uuid): Promise<WriteState>

  updateGym(gymId: Uuid, patch: Partial<Pick<Gym, 'name' | 'timezone' | 'displayUnit'>>): Promise<WriteState>
  inviteTrainer(gymId: Uuid, email: string, role: MemberRole): Promise<{ state: WriteState; secret?: string }>
  revokeInvite(gymId: Uuid, inviteId: Uuid): Promise<WriteState>
  updateMember(gymId: Uuid, membershipId: Uuid, patch: Partial<Pick<Membership, 'displayName' | 'role' | 'status'>>): Promise<WriteState>

  // ---- athlete accounts (015) ----
  /**
   * Optional and probed for, like `unarchiveExercise`: a repository without them hides the
   * athlete-access card instead of offering a button that cannot work. Owner-only on the
   * server — a trainer gets `failed`, and the screen says who can do it before they try.
   */
  createAthleteInvite?(gymId: Uuid, athleteId: Uuid, email?: string | null): Promise<{ state: WriteState; secret?: string }>
  getAthleteAccess?(gymId: Uuid, athleteId: Uuid): Promise<AthleteAccess>
  revokeAthleteAccess?(gymId: Uuid, athleteId: Uuid): Promise<WriteState>

  /** Exports everything this gym holds, for the owner to keep. */
  exportGym(gymId: Uuid): Promise<string>
  /** Local repo only — throws on Supabase, where the server owns the data. */
  resetDemoData?(): Promise<void>
}

/**
 * The app ships before the SQL (CLAUDE.md): until 015 is pasted, PostgREST answers PGRST202 for
 * every function it adds. A read that hits that throws an Error with this message — "this gym
 * has no athlete accounts yet", not a failure to retry — and the screens say so in those words.
 */
export const ATHLETE_ACCOUNTS_MISSING = 'athlete-accounts-not-installed'

/**
 * The athlete's side of the account, kept off `Repo` for the reason `InviteRedeemer` is: every
 * method there takes a gym id, and an athlete never holds one — the server answers from
 * `auth.uid()` alone. Probed for with `athleteSideOf()`.
 */
export type AthleteRedeemOutcome = { ok: true; gymId: Uuid; athleteId: Uuid } | { ok: false; staff?: boolean }

export interface AthleteSide {
  /** `my_athlete()`: null for an account that is nobody's athlete. Throws when it cannot ask. */
  getMyAthlete(): Promise<AthleteIdentity | null>
  getAthletePortal(): Promise<AthletePortal | null>
  redeemAthleteInvite(secret: string): Promise<AthleteRedeemOutcome>
  /**
   * `my_athlete_program()` (016). Null when there is no programme; 'unavailable' on a database
   * before 016, where the tab is simply not drawn.
   */
  getMyProgram?(): Promise<PortalProgram | null | 'unavailable'>
}

export function athleteSideOf(repo: Repo): AthleteSide | null {
  const candidate = repo as Repo & Partial<AthleteSide>
  return typeof candidate.getAthletePortal === 'function' &&
    typeof candidate.redeemAthleteInvite === 'function' &&
    typeof candidate.getMyAthlete === 'function'
    ? (candidate as AthleteSide)
    : null
}

// ---------------------------------------------------------------------------
// Programmes and share links (013/014). Online-only, owner-written (shares: any member),
// like the team writes: a privilege-shaped write is never replayed from a pocket.
// ---------------------------------------------------------------------------

export type ProgramDayTree = ProgramDay & { items: ProgramItem[] }
export type ProgramTree = Program & { days: ProgramDayTree[] }

export interface NewProgramItemInput {
  exerciseId: Uuid
  equipment?: Equipment | null
  muscleGroupId?: Uuid | null
  sets: number
  reps?: number | null
  seconds?: number | null
  loadKg?: number | null
  note?: string | null
}

/** A share link's period (014). Rolling `periodDays`, or a fixed `fromDate`–`toDate`. */
export type SharePeriod =
  | { periodDays: number; fromDate: null; toDate: null }
  | { periodDays: null; fromDate: LocalDate; toDate: LocalDate }

export interface ProgramStore {
  list(gymId: Uuid): Promise<ProgramTree[]>
  assignment(gymId: Uuid, athleteId: Uuid): Promise<AthleteProgram | null>
  /** The step of the order the athlete's latest workout under this assignment was. */
  lastStep(gymId: Uuid, athleteId: Uuid, assignmentId: Uuid): Promise<number | null>
  /** Empty with Ημέρα 1, or a copy of another programme; assigned at once if none is.
   *  `athleteId` null makes a general one, which nobody follows until told to. */
  createForAthlete(gymId: Uuid, athleteId: Uuid | null, name: string, copyOf?: ProgramTree | null): Promise<Uuid>
  rename(gymId: Uuid, programId: Uuid, name: string): Promise<WriteState>
  addDay(gymId: Uuid, program: ProgramTree, name?: string): Promise<WriteState>
  addItem(gymId: Uuid, day: ProgramDayTree, input: NewProgramItemInput): Promise<WriteState>
  updateItem(gymId: Uuid, itemId: Uuid, patch: Partial<NewProgramItemInput>): Promise<WriteState>
  remove(gymId: Uuid, table: 'programs' | 'program_days' | 'program_items', id: Uuid): Promise<WriteState>
  restore(gymId: Uuid, table: 'programs' | 'program_days' | 'program_items', id: Uuid): Promise<WriteState>
  assign(gymId: Uuid, athleteId: Uuid, programId: Uuid, sequence: number[]): Promise<WriteState>
  unassign(gymId: Uuid, assignmentId: Uuid): Promise<WriteState>
  /** The prescriptions some blocks came from, deleted ones included. */
  itemsByIds(gymId: Uuid, ids: readonly Uuid[]): Promise<ProgramItem[]>
}

export interface ShareStore {
  active(gymId: Uuid, athleteId: Uuid): Promise<AthleteShare | null>
  create(gymId: Uuid, athleteId: Uuid, period: SharePeriod | null): Promise<{ state: WriteState; token?: Uuid }>
  setPeriod(gymId: Uuid, token: Uuid, period: SharePeriod): Promise<WriteState>
  revoke(gymId: Uuid, token: Uuid): Promise<WriteState>
  /** `shared_progress(token)`: anon may call it; null for a revoked or unknown link. */
  fetch(token: Uuid): Promise<SharedProgress | null>
}

/** What the public share page draws: one athlete, their period, and the rows to draw it from. */
export interface SharedProgress {
  athleteName: string
  gymName: string
  period: { periodDays: number | null; fromDate: LocalDate | null; toDate: LocalDate | null } | null
  sessions: Session[]
  blocks: Block[]
  sets: WorkoutSet[]
  exercises: Exercise[]
  exerciseMuscles: Array<{ exerciseId: Uuid; muscleGroupId: Uuid; role: MuscleRole }>
  muscleGroups: Array<{ id: Uuid; nameEl: string; nameEn: string | null }>
  members: Array<{ id: Uuid; displayName: string }>
}

export function programStoreOf(repo: Repo): ProgramStore | null {
  return (repo as Repo & { programs?: ProgramStore }).programs ?? null
}

export function shareStoreOf(repo: Repo): ShareStore | null {
  return (repo as Repo & { shares?: ShareStore }).shares ?? null
}

/**
 * The same contract, against PostgREST.
 *
 * The shape that matters here is the split between reads and writes:
 *
 *  - **Reads go straight to PostgREST and throw on failure.** React Query already knows what
 *    to do with a rejected read — keep the last good data on screen and mark it stale — and
 *    swallowing the error here would leave a coach looking at an empty roster with no way to
 *    tell that it is empty because the request failed.
 *  - **Writes go into the outbox and return `queued`.** Not because offline is an edge case
 *    but because it is the normal case: the free-weights corner has no signal, and a write
 *    that awaited a round-trip would lose the set the coach just typed. `queued` is an honest
 *    answer the UI can render as a pending mark, not an error.
 *
 * Three columns are never sent, however tempting: `logged_by` and `created_by` are stamped by
 * triggers from `auth.uid()` and the second is frozen against update, and `local_date` is
 * derived from `started_at` in the gym's timezone. Sending them is at best ignored and at
 * worst rejected, and it would make the client the authority on provenance — which is the one
 * thing this schema refuses to let it be.
 *
 * Memberships, gyms and invites are deliberately NOT outbox entities: a privilege change is an
 * online, interactive act, never something replayed from a phone that has been in a pocket for
 * three days. Those four methods write directly and report `saved` or `failed`.
 */

import type { PostgrestError } from '@supabase/supabase-js'

import { lastPerformance as lastPerformanceOf } from '@/domain/analytics'
import { matches, normalizeText, sameName } from '@/domain/text'
import {
  createOutbox,
  createSupabaseTransport,
  type EnqueueIntent,
  type Outbox,
  type OutboxEntity,
  type OutboxOp,
} from '@/data/outbox'
// Type-only, so nothing at runtime points from the repository back up at the hooks layer.
// The capability cannot live on `Repo`: every method there takes a gym id that the person
// redeeming an invite does not have yet.
import type { InviteRedeemer } from '@/data/hooks/useTeam'
import { supabase } from '@/data/supabase'
import { briefingTopLines } from '@/data/repo/local'
import type {
  Appointment,
  Athlete,
  AthleteAccess,
  AthleteIdentity,
  AthletePortal,
  PortalProgram,
  Block,
  Briefing,
  Equipment,
  Exercise,
  ExerciseMuscle,
  Gym,
  Invite,
  LastPerformance,
  MemberRole,
  Membership,
  MuscleGroup,
  Note,
  Session,
  SessionTree,
  Uuid,
  WorkoutSet,
} from '@/domain/types'
import { ATHLETE_ACCOUNTS_MISSING, type ProgramStore, type ShareStore } from '@/data/repo/types'
import { createSupabasePrograms, createSupabaseShares } from '@/data/repo/supabaseStores'

type Stores = { programs: ProgramStore; shares: ShareStore }
import type {
  AthleteRedeemOutcome,
  AthleteSide,
  SchemaCaps,
  ExerciseMuscleInput,
  NewAppointmentInput,
  NewExerciseInput,
  NewMuscleGroupInput,
  NewSessionInput,
  NewSetInput,
  ProgressData,
  RecentExercise,
  Repo,
  WriteState,
} from '@/data/repo/types'

const DEFAULT_RECENT_LIMIT = 8
/** How far back the picker and the "last time" hint look. Three months of a 4×/week block. */
const RECENT_SESSION_WINDOW = 60

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

const AUDIT = 'created_at, updated_at, deleted_at, created_by'
const GYM_COLS = `id, name, timezone, display_unit, ${AUDIT}`
const MEMBER_COLS = `id, gym_id, user_id, display_name, email, role, status, ${AUDIT}`
const ATHLETE_COLS = `id, gym_id, full_name, coach_membership_id, plan_phase, plan_focus, birth_date, phone, email, ${AUDIT}`
const EXERCISE_COLS = `id, gym_id, name_el, name_en, category, equipment, equipment_options, default_set_kind, default_rest_s, merged_into_id, is_archived, ${AUDIT}`
const MUSCLE_GROUP_COLS = `id, gym_id, slug, name_el, name_en, region, position, ${AUDIT}`
const EXERCISE_MUSCLE_COLS = `exercise_id, muscle_group_id, gym_id, role, ${AUDIT}`
const SESSION_COLS = `id, gym_id, athlete_id, logged_by, credited_to, appointment_id, title, notes, status, started_at, finished_at, local_date, ${AUDIT}`
// `note` and `equipment` are asked for by name: PostgREST returns exactly the columns named
// here, and a column left off this list arrives as `undefined` with nothing complaining —
// which is how the όργανο was missing from every screen for a week in the other client.
const BLOCK_COLS = `id, gym_id, session_id, exercise_id, position, note, equipment, ${AUDIT}`
const SET_COLS = `id, gym_id, block_id, position, kind, target_kg, target_reps, load_kg, reps, seconds, meters, rpe, note, done_at, ${AUDIT}`
const NOTE_COLS = 'id, gym_id, athlete_id, session_id, body, pinned, author, dismissed_at, dismissed_by, created_at'
const APPOINTMENT_COLS = `id, gym_id, athlete_id, membership_id, date, time, duration_min, type, notes, status, session_id, ${AUDIT}`

// ---------------------------------------------------------------------------
// Row → domain
// ---------------------------------------------------------------------------

/**
 * A PostgREST row. The generated `Database` type needs a live project to produce, and a
 * hand-written stand-in would be a second copy of `@/domain/types` drifting away from it, so
 * rows are asserted at the mapping site — which is the only place in the app that touches
 * snake_case at all.
 */
type Row = Record<string, unknown>

export function str(value: unknown): string {
  return typeof value === 'string' ? value : String(value ?? '')
}

export function strOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/**
 * `numeric` columns can arrive as JSON strings depending on the PostgREST version, and
 * `Number("72.5")` is fine while a silent `NaN` from anything else would poison every volume
 * total downstream. Anything that is not a finite number becomes null, which renders as "—".
 */
export function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function audit(row: Row) {
  return {
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
    deletedAt: strOrNull(row.deleted_at),
    createdBy: strOrNull(row.created_by),
  }
}

function toGym(row: Row): Gym {
  return {
    id: str(row.id),
    name: str(row.name),
    timezone: str(row.timezone),
    displayUnit: row.display_unit === 'lb' ? 'lb' : 'kg',
    ...audit(row),
  }
}

function toMembership(row: Row): Membership {
  return {
    id: str(row.id),
    gymId: str(row.gym_id),
    userId: strOrNull(row.user_id),
    displayName: str(row.display_name),
    email: str(row.email),
    role: row.role as MemberRole,
    status: row.status as Membership['status'],
    ...audit(row),
  }
}

function toAthlete(row: Row): Athlete {
  return {
    id: str(row.id),
    gymId: str(row.gym_id),
    fullName: str(row.full_name),
    coachMembershipId: strOrNull(row.coach_membership_id),
    planPhase: strOrNull(row.plan_phase),
    planFocus: strOrNull(row.plan_focus),
    birthDate: strOrNull(row.birth_date),
    phone: strOrNull(row.phone),
    email: strOrNull(row.email),
    ...audit(row),
  }
}

export function toExercise(row: Row): Exercise {
  return {
    id: str(row.id),
    gymId: strOrNull(row.gym_id),
    nameEl: strOrNull(row.name_el),
    nameEn: strOrNull(row.name_en),
    category: row.category as Exercise['category'],
    equipment: row.equipment as Exercise['equipment'],
    equipmentOptions: Array.isArray(row.equipment_options)
      ? (row.equipment_options as Equipment[])
      : null,
    defaultSetKind: row.default_set_kind as Exercise['defaultSetKind'],
    defaultRestS: num(row.default_rest_s) ?? 90,
    mergedIntoId: strOrNull(row.merged_into_id),
    isArchived: row.is_archived === true,
    ...audit(row),
  }
}

function toMuscleGroup(row: Row): MuscleGroup {
  return {
    id: str(row.id),
    gymId: strOrNull(row.gym_id),
    slug: str(row.slug),
    nameEl: str(row.name_el),
    nameEn: strOrNull(row.name_en),
    region: row.region as MuscleGroup['region'],
    position: num(row.position) ?? 0,
    ...audit(row),
  }
}

function toExerciseMuscle(row: Row): ExerciseMuscle {
  return {
    exerciseId: str(row.exercise_id),
    muscleGroupId: str(row.muscle_group_id),
    gymId: strOrNull(row.gym_id),
    role: row.role === 'secondary' ? 'secondary' : 'primary',
    ...audit(row),
  }
}

export function toSession(row: Row): Session {
  return {
    id: str(row.id),
    gymId: str(row.gym_id),
    athleteId: str(row.athlete_id),
    loggedBy: str(row.logged_by),
    creditedTo: strOrNull(row.credited_to),
    appointmentId: strOrNull(row.appointment_id),
    title: strOrNull(row.title),
    notes: strOrNull(row.notes),
    status: row.status === 'finished' ? 'finished' : 'active',
    startedAt: str(row.started_at),
    finishedAt: strOrNull(row.finished_at),
    localDate: str(row.local_date),
    athleteProgramId: strOrNull(row.athlete_program_id),
    programStep: num(row.program_step),
    ...audit(row),
  }
}

export function toBlock(row: Row): Block {
  return {
    id: str(row.id),
    gymId: str(row.gym_id),
    sessionId: str(row.session_id),
    exerciseId: str(row.exercise_id),
    position: num(row.position) ?? 0,
    note: strOrNull(row.note),
    equipment: (row.equipment as Equipment | null) ?? null,
    supersetId: strOrNull(row.superset_id),
    muscleGroupId: strOrNull(row.muscle_group_id),
    programItemId: strOrNull(row.program_item_id),
    ...audit(row),
  }
}

export function toSet(row: Row): WorkoutSet {
  return {
    id: str(row.id),
    gymId: str(row.gym_id),
    blockId: str(row.block_id),
    position: num(row.position) ?? 0,
    kind: row.kind as WorkoutSet['kind'],
    targetKg: num(row.target_kg),
    targetReps: num(row.target_reps),
    loadKg: num(row.load_kg),
    reps: num(row.reps),
    seconds: num(row.seconds),
    meters: num(row.meters),
    rpe: num(row.rpe),
    note: strOrNull(row.note),
    doneAt: strOrNull(row.done_at),
    ...audit(row),
  }
}

function toNote(row: Row): Note {
  return {
    id: str(row.id),
    gymId: str(row.gym_id),
    athleteId: str(row.athlete_id),
    sessionId: strOrNull(row.session_id),
    body: str(row.body),
    pinned: row.pinned === true,
    author: str(row.author),
    createdAt: str(row.created_at),
    dismissedAt: strOrNull(row.dismissed_at),
    dismissedBy: strOrNull(row.dismissed_by),
  }
}

function toAppointment(row: Row): Appointment {
  return {
    id: str(row.id),
    gymId: str(row.gym_id),
    athleteId: str(row.athlete_id),
    membershipId: strOrNull(row.membership_id),
    date: str(row.date),
    // Postgres `time` comes back as "08:30:00"; the domain contract says "HH:mm".
    time: str(row.time).slice(0, 5),
    durationMin: num(row.duration_min) ?? 60,
    type: row.type as Appointment['type'],
    notes: strOrNull(row.notes),
    status: row.status === 'done' ? 'done' : 'scheduled',
    sessionId: strOrNull(row.session_id),
    ...audit(row),
  }
}

function toInvite(row: Row): Invite {
  return {
    id: str(row.id),
    gymId: str(row.gym_id ?? ''),
    email: strOrNull(row.email),
    role: row.role as MemberRole,
    expiresAt: str(row.expires_at),
    maxUses: num(row.max_uses) ?? 1,
    uses: num(row.uses) ?? 0,
    revokedAt: strOrNull(row.revoked_at),
    acceptedAt: strOrNull(row.accepted_at),
    acceptedBy: strOrNull(row.accepted_by),
    createdAt: str(row.created_at),
  }
}

/**
 * `my_athlete_portal()`'s payload. The rows come through the same mappers as every staff read,
 * so a column the server leaves out (`notes`, `note`, `deleted_at` on a live row) lands as null
 * exactly as it would from a select that never named it.
 */
export function toAthletePortal(raw: Row): AthletePortal {
  const gym = (raw.gym ?? {}) as Row
  const athlete = (raw.athlete ?? {}) as Row
  const list = (key: string): Row[] => (Array.isArray(raw[key]) ? (raw[key] as Row[]) : [])
  return {
    gym: {
      id: str(gym.id),
      name: str(gym.name),
      timezone: str(gym.timezone),
      displayUnit: gym.display_unit === 'lb' ? 'lb' : 'kg',
    },
    athlete: {
      id: str(athlete.id),
      gymId: str(athlete.gym_id),
      fullName: str(athlete.full_name),
      coachMembershipId: strOrNull(athlete.coach_membership_id),
      planPhase: strOrNull(athlete.plan_phase),
      planFocus: strOrNull(athlete.plan_focus),
    },
    staff: list('staff').map((row) => ({ id: str(row.id), displayName: str(row.display_name) })),
    sessions: list('sessions').map(toSession),
    blocks: list('blocks').map(toBlock),
    sets: list('sets').map(toSet),
    exercises: list('exercises').map(toExercise),
  }
}

function toAthleteAccess(raw: Row | null): AthleteAccess {
  return {
    linked: raw?.linked === true,
    linkedAt: strOrNull(raw?.linked_at),
    email: strOrNull(raw?.email),
    pendingExpires: strOrNull(raw?.pending_expires),
  }
}

function toPortalProgram(row: Row): PortalProgram {
  const days = Array.isArray(row.days) ? (row.days as Row[]) : []
  return {
    id: str(row.id),
    name: str(row.name),
    sequence: Array.isArray(row.sequence) ? (row.sequence as unknown[]).map((n) => num(n) ?? 0) : [],
    lastStep: row.last_step === null || row.last_step === undefined ? null : num(row.last_step),
    days: days.map((d) => ({
      id: str(d.id),
      position: num(d.position) ?? 0,
      name: strOrNull(d.name),
      items: (Array.isArray(d.items) ? (d.items as Row[]) : []).map((i) => ({
        id: str(i.id),
        position: num(i.position) ?? 0,
        exerciseId: str(i.exercise_id),
        nameEn: strOrNull(i.name_en),
        nameEl: strOrNull(i.name_el),
        equipment: (strOrNull(i.equipment) as PortalProgram['days'][number]['items'][number]['equipment']) ?? null,
        sets: num(i.sets) ?? 1,
        reps: num(i.reps),
        loadKg: num(i.load_kg),
        seconds: num(i.seconds),
      })),
    })),
  }
}

function isMissingFunction(error: PostgrestError): boolean {
  return error.code === 'PGRST202' || /could not find the function/i.test(error.message)
}

// ---------------------------------------------------------------------------
// What the schema can hold yet
// ---------------------------------------------------------------------------

/**
 * The app ships before the SQL (CLAUDE.md): a select naming a column 012–014 add is refused
 * outright (42703) until the owner pastes them, and the screen reading it goes down with it.
 * So the columns are asked about once a minute, as the Streamlit client does, and until they
 * exist every read is the one from before them.
 */
const CAPS_TTL_MS = 60_000
let capsCache: { at: number; value: SchemaCaps } | null = null
const NO_CAPS: SchemaCaps = { blockGroups: false, programs: false, sharePeriods: false }

async function hasColumns(table: string, columns: string): Promise<boolean> {
  const { error } = await supabase.from(table).select(columns).limit(0)
  if (!error) return true
  if (['42703', '42P01', 'PGRST204', 'PGRST205'].includes(error.code ?? '')) return false
  if (/does not exist|schema cache|could not find/i.test(error.message)) return false
  throw new Error(error.message)
}

export async function schemaCaps(): Promise<SchemaCaps> {
  if (capsCache && Date.now() - capsCache.at < CAPS_TTL_MS) return capsCache.value
  try {
    const [blockGroups, programItems, assignments, sharePeriods] = await Promise.all([
      hasColumns('blocks', 'superset_id, muscle_group_id'),
      hasColumns('blocks', 'program_item_id'),
      hasColumns('athlete_programs', 'id'),
      hasColumns('athlete_shares', 'period_days, from_date, to_date'),
    ])
    capsCache = { at: Date.now(), value: { blockGroups, programs: programItems && assignments, sharePeriods } }
    return capsCache.value
  } catch {
    // Could not ask (no signal). "Not yet" is always a correct answer; it is not cached.
    return capsCache?.value ?? NO_CAPS
  }
}

async function blockCols(): Promise<string> {
  const caps = await schemaCaps()
  return `${BLOCK_COLS}${caps.blockGroups ? ', superset_id, muscle_group_id' : ''}${caps.programs ? ', program_item_id' : ''}`
}

async function sessionCols(): Promise<string> {
  const caps = await schemaCaps()
  return caps.programs ? `${SESSION_COLS}, athlete_program_id, program_step` : SESSION_COLS
}

// ---------------------------------------------------------------------------
// Query plumbing
// ---------------------------------------------------------------------------

interface Answer<T> {
  data: T | null
  error: PostgrestError | null
}

/** Reads throw. React Query turns that into a retry and a stale-but-readable screen. */
function rows<T>(answer: Answer<unknown[]>, map: (row: Row) => T): T[] {
  if (answer.error) throw new Error(answer.error.message)
  return ((answer.data ?? []) as Row[]).map(map)
}

function first<T>(answer: Answer<unknown[]>, map: (row: Row) => T): T | null {
  const list = rows(answer, map)
  return list[0] ?? null
}

/** PostgREST answers at most this many rows (the project's max-rows) and says nothing about the rest. */
const PAGE = 1000
/** Ids travel in the URL, and the gateway refuses one past ~16 KB — about 400 uuids. */
const IDS_PER_REQUEST = 100

/** Every row of a read, page by page. The query must have a total order or pages overlap. */
export async function allRows<T>(
  page: (from: number, to: number) => PromiseLike<Answer<unknown[]>>,
  map: (row: Row) => T,
): Promise<T[]> {
  const out: T[] = []
  for (;;) {
    const got = rows(await page(out.length, out.length + PAGE - 1), map)
    for (const row of got) out.push(row)
    if (got.length < PAGE) return out
  }
}

/** The same read over a long id list, a hundred ids at a time. */
export async function rowsForIds<T>(
  ids: readonly Uuid[],
  page: (chunk: Uuid[], from: number, to: number) => PromiseLike<Answer<unknown[]>>,
  map: (row: Row) => T,
): Promise<T[]> {
  const chunks: Uuid[][] = []
  for (let at = 0; at < ids.length; at += IDS_PER_REQUEST) chunks.push(ids.slice(at, at + IDS_PER_REQUEST))
  const parts = await Promise.all(chunks.map((chunk) => allRows((from, to) => page(chunk, from, to), map)))
  return parts.flat()
}

/**
 * The server's rows with this phone's unsent writes on top, so a refetch that beats the outbox
 * cannot take the set just typed off the screen — a coach who sees it vanish types it twice.
 */
export function withPending(
  stored: readonly Row[],
  ops: readonly OutboxOp[],
  entity: OutboxEntity,
  belongs: (payload: Row) => boolean,
): Row[] {
  const byId = new Map(stored.map((row) => [str(row.id), row]))
  for (const op of ops) {
    const current = byId.get(op.entityId)
    if (op.kind === `${entity}.delete`) {
      if (current) byId.set(op.entityId, { ...current, deleted_at: op.clientAt })
    } else if (op.kind === `${entity}.upsert`) {
      if (current) byId.set(op.entityId, { ...current, ...op.payload })
      else if (belongs(op.payload)) {
        byId.set(op.entityId, {
          created_at: op.clientAt,
          updated_at: op.clientAt,
          ...op.payload,
          id: op.entityId,
        })
      }
    }
  }
  return [...byId.values()].filter((row) => !row.deleted_at)
}

/**
 * One outbox per gym, kept for the life of the tab.
 *
 * It is cached rather than constructed per call because the queue's ordering and its backoff
 * live in the instance: a fresh Outbox for every write would drain the same rows twice and
 * reset the retry timer on each attempt.
 */
const outboxes = new Map<Uuid, Outbox>()

export function outboxFor(gymId: Uuid): Outbox {
  const existing = outboxes.get(gymId)
  if (existing) return existing
  const created = createOutbox({ gymId, transport: createSupabaseTransport(supabase) })
  outboxes.set(gymId, created)
  // Attaches the online/visibilitychange triggers and flushes whatever a previous tab left.
  created.start()
  return created
}

/** How long a write waits for the server before the screen carries on without its answer. */
const ANSWER_MS = 3_000

/** Every mutation takes this path. The op is durable before the caller is told anything. */
async function send(gymId: Uuid, intent: EnqueueIntent): Promise<WriteState> {
  try {
    const outbox = outboxFor(gymId)
    const op = await outbox.enqueue(intent)
    const verdict = await outbox.flush(op.opId, ANSWER_MS)
    return verdict === 'applied' ? 'saved' : verdict === 'rejected' ? 'failed' : 'queued'
  } catch {
    // The queue itself could not be written — the only case where a coach's input is really
    // gone, and the one the UI must not render as saved.
    return 'failed'
  }
}

const enqueue = (gymId: Uuid, entity: OutboxEntity, id: Uuid, payload: Record<string, unknown>) =>
  send(gymId, { entity, action: 'upsert', id, payload })

const enqueueDelete = (gymId: Uuid, entity: OutboxEntity, id: Uuid) => send(gymId, { entity, action: 'delete', id })

/** `2026-03-09` for an instant, on this phone's calendar. */
function deviceDay(instant: string): string {
  const at = new Date(instant)
  return [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

/** Drops the keys a patch did not mention, so an omitted field keeps its stored value. */
function defined(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(payload)) if (value !== undefined) out[key] = value
  return out
}

async function direct(run: () => Promise<{ error: PostgrestError | null }>): Promise<WriteState> {
  try {
    const { error } = await run()
    return error ? 'failed' : 'saved'
  } catch {
    return 'failed'
  }
}

// ---------------------------------------------------------------------------

export function createSupabaseRepo(): Repo & InviteRedeemer & AthleteSide & Stores {
  async function liveSessions(gymId: Uuid, athleteId: Uuid, limit?: number): Promise<Session[]> {
    const columns = await sessionCols()
    const query = () =>
      supabase
        .from('sessions')
        .select(columns)
        .eq('gym_id', gymId)
        .eq('athlete_id', athleteId)
        .is('deleted_at', null)
        .order('local_date', { ascending: false })
        .order('started_at', { ascending: false })
        .order('id', { ascending: false })
    if (limit !== undefined) return rows(await query().limit(limit), toSession)
    return allRows((from, to) => query().range(from, to), toSession)
  }

  async function blockRows(gymId: Uuid, sessionIds: readonly Uuid[]): Promise<Row[]> {
    if (sessionIds.length === 0) return []
    const columns = await blockCols()
    return rowsForIds(
      sessionIds,
      (ids, from, to) =>
        supabase
          .from('blocks')
          .select(columns)
          .eq('gym_id', gymId)
          .in('session_id', ids)
          .is('deleted_at', null)
          .order('id')
          .range(from, to),
      (row) => row,
    )
  }

  async function blocksFor(gymId: Uuid, sessionIds: readonly Uuid[]): Promise<Block[]> {
    return (await blockRows(gymId, sessionIds)).map(toBlock)
  }

  function setRows(gymId: Uuid, blockIds: readonly Uuid[]): Promise<Row[]> {
    return rowsForIds(
      blockIds,
      (ids, from, to) =>
        supabase
          .from('sets')
          .select(SET_COLS)
          .eq('gym_id', gymId)
          .in('block_id', ids)
          .is('deleted_at', null)
          .order('id')
          .range(from, to),
      (row) => row,
    )
  }

  async function setsFor(gymId: Uuid, blockIds: readonly Uuid[]): Promise<WorkoutSet[]> {
    return (await setRows(gymId, blockIds)).map(toSet)
  }

  async function team(gymId: Uuid): Promise<Membership[]> {
    return rows(
      await supabase.from('memberships').select(MEMBER_COLS).eq('gym_id', gymId).is('deleted_at', null),
      toMembership,
    )
  }

  async function catalogue(gymId: Uuid): Promise<Exercise[]> {
    // The shared catalogue (`gym_id is null`) plus this gym's own additions, in one round-trip.
    return allRows(
      (from, to) =>
        supabase
          .from('exercises')
          .select(EXERCISE_COLS)
          .or(`gym_id.is.null,gym_id.eq.${gymId}`)
          .is('deleted_at', null)
          .order('id')
          .range(from, to),
      toExercise,
    )
  }

  async function exercisesByIds(ids: readonly Uuid[]): Promise<Exercise[]> {
    // No deleted filter, on purpose; RLS still limits it to the shared rows and this gym's.
    return rowsForIds(
      ids,
      (chunk, from, to) =>
        supabase.from('exercises').select(EXERCISE_COLS).in('id', chunk).order('id').range(from, to),
      toExercise,
    )
  }

  /**
   * The live catalogue plus every exercise these blocks name that it no longer holds. 011
   * retired the gym's old list by `deleted_at`; history keeps naming those rows, the way the
   * Streamlit app and the backup export already did.
   */
  async function catalogueFor(gymId: Uuid, blocks: readonly { exerciseId: Uuid }[]): Promise<Exercise[]> {
    const current = await catalogue(gymId)
    const known = new Set(current.map((e) => e.id))
    const missing = [...new Set(blocks.map((b) => b.exerciseId))].filter((id) => !known.has(id))
    return missing.length === 0 ? current : [...current, ...(await exercisesByIds(missing))]
  }

  async function taxonomy(gymId: Uuid): Promise<MuscleGroup[]> {
    // The shared taxonomy (`gym_id is null`) plus this gym's own groups, in one round-trip.
    return rows(
      await supabase
        .from('muscle_groups')
        .select(MUSCLE_GROUP_COLS)
        .or(`gym_id.is.null,gym_id.eq.${gymId}`)
        .is('deleted_at', null),
      toMuscleGroup,
    )
  }

  async function muscleLinks(gymId: Uuid): Promise<ExerciseMuscle[]> {
    // Same two scopes as `catalogue()`: a link between two shared rows carries no gym at all.
    return allRows(
      (from, to) =>
        supabase
          .from('exercise_muscles')
          .select(EXERCISE_MUSCLE_COLS)
          .or(`gym_id.is.null,gym_id.eq.${gymId}`)
          .is('deleted_at', null)
          .order('exercise_id')
          .order('muscle_group_id')
          .range(from, to),
      toExerciseMuscle,
    )
  }

  const repo: Repo & InviteRedeemer & AthleteSide & Stores = {
    kind: 'supabase',
    programs: createSupabasePrograms(),
    shares: createSupabaseShares(),

    // ---- reads ----

    async getGym(gymId) {
      return first(await supabase.from('gyms').select(GYM_COLS).eq('id', gymId).limit(1), toGym)
    },

    async listTeam(gymId) {
      const members = await team(gymId)
      return members
        .filter((m) => m.status !== 'removed')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    },

    async listInvites(gymId) {
      // `invites` has no SELECT policy — not even for the owner, because the row carries the
      // token hash. `list_invites()` is the read path and it cannot return that column.
      const { data, error } = await supabase.rpc('list_invites')
      if (error) throw new Error(error.message)
      return (
        ((data ?? []) as Row[])
          .map((row) => toInvite({ ...row, gym_id: gymId }))
          // The RPC is the audit view and returns spent invites too. The screen's list is a
          // list of things still to act on, and it carries a Revoke button next to every row:
          // offering to revoke an invite somebody already accepted is an offer to do nothing.
          .filter((invite) => invite.revokedAt === null && invite.acceptedAt === null)
      )
    },

    async listAthletes(gymId, search) {
      const found = rows(
        await supabase
          .from('athletes')
          .select(ATHLETE_COLS)
          .eq('gym_id', gymId)
          .is('deleted_at', null)
          .order('full_name', { ascending: true }),
        toAthlete,
      )
      // Filtered here rather than with `ilike`: Postgres' ilike is neither accent- nor
      // final-sigma-insensitive, so "παπ" would miss "Παπαδόπουλος" typed without accents.
      return search ? found.filter((a) => matches(a.fullName, search)) : found
    },

    async getAthlete(gymId, athleteId) {
      return first(
        await supabase
          .from('athletes')
          .select(ATHLETE_COLS)
          .eq('gym_id', gymId)
          .eq('id', athleteId)
          .is('deleted_at', null)
          .limit(1),
        toAthlete,
      )
    },

    async getBriefing(gymId, athleteId): Promise<Briefing | null> {
      const athlete = await repo.getAthlete(gymId, athleteId)
      if (!athlete) return null

      const [members, noteRows, sessions] = await Promise.all([
        team(gymId),
        rows(
          await supabase
            .from('notes')
            .select(NOTE_COLS)
            .eq('gym_id', gymId)
            .eq('athlete_id', athleteId)
            .is('dismissed_at', null)
            .is('deleted_at', null)
            .order('created_at', { ascending: false }),
          toNote,
        ),
        liveSessions(gymId, athleteId, 1),
      ])

      const nameOf = (id: Uuid | null): string | null =>
        id ? (members.find((m) => m.id === id)?.displayName ?? null) : null
      const withAuthor = (note: Note) => ({ ...note, authorName: nameOf(note.author) })

      const last = sessions[0] ?? null
      let lastSession: Briefing['lastSession'] = null
      if (last) {
        const blocks = await blocksFor(gymId, [last.id])
        const sets = await setsFor(gymId, blocks.map((b) => b.id))
        lastSession = {
          id: last.id,
          localDate: last.localDate,
          title: last.title,
          authorName: nameOf(last.creditedTo ?? last.loggedBy),
          topLines: briefingTopLines(blocks, sets, await catalogueFor(gymId, blocks)),
        }
      }

      return {
        athlete,
        coachName: nameOf(athlete.coachMembershipId),
        pinnedNotes: noteRows.filter((n) => n.pinned).map(withAuthor),
        latestNote: noteRows[0] ? withAuthor(noteRows[0]) : null,
        lastSession,
      }
    },

    async listAthleteSessions(gymId, athleteId) {
      return liveSessions(gymId, athleteId)
    },

    async listGymSessions(gymId, from) {
      const columns = await sessionCols()
      return allRows(
        (start, end) =>
          supabase
            .from('sessions')
            .select(columns)
            .eq('gym_id', gymId)
            .gte('local_date', from)
            .is('deleted_at', null)
            .order('local_date', { ascending: false })
            .order('started_at', { ascending: false })
            .order('id', { ascending: false })
            .range(start, end),
        toSession,
      )
    },

    async listNotes(gymId, athleteId) {
      const [members, noteRows] = await Promise.all([
        team(gymId),
        rows(
          await supabase
            .from('notes')
            .select(NOTE_COLS)
            .eq('gym_id', gymId)
            .eq('athlete_id', athleteId)
            .is('deleted_at', null)
            .order('created_at', { ascending: false }),
          toNote,
        ),
      ])
      return noteRows.map((note) => ({
        ...note,
        authorName: members.find((m) => m.id === note.author)?.displayName ?? null,
      }))
    },

    async getProgressData(gymId, athleteId): Promise<ProgressData> {
      const sessions = await liveSessions(gymId, athleteId)
      const blocks = await blocksFor(gymId, sessions.map((s) => s.id))
      const [sets, exercises, muscleGroups, exerciseMuscles] = await Promise.all([
        setsFor(gymId, blocks.map((b) => b.id)),
        catalogueFor(gymId, blocks),
        taxonomy(gymId),
        muscleLinks(gymId),
      ])
      return {
        sessions,
        blocks: blocks.map((b) => ({
          id: b.id,
          sessionId: b.sessionId,
          exerciseId: b.exerciseId,
          position: b.position,
          deletedAt: b.deletedAt,
          equipment: b.equipment,
          supersetId: b.supersetId ?? null,
          muscleGroupId: b.muscleGroupId ?? null,
          note: b.note,
        })),
        sets,
        exercises,
        // Shipped with the rest so the Progress screen draws the muscle axis from the payload
        // it already holds. `bodyPartShare` reads neither field.
        muscleGroups,
        exerciseMuscles,
      }
    },

    async getSessionTree(gymId, sessionId): Promise<SessionTree | null> {
      // Before the reads: an op that lands in between is then on both sides, which merges to the
      // same row; asked for afterwards it could be on neither.
      const unsent = await outboxFor(gymId).pending()
      const found = rows(
        await supabase
          .from('sessions')
          .select(await sessionCols())
          .eq('gym_id', gymId)
          .eq('id', sessionId)
          .is('deleted_at', null)
          .limit(1),
        (row) => row,
      )
      const own = unsent.filter((op) => op.entityId === sessionId)
      const row = withPending(found, own, 'sessions', (payload) => payload.athlete_id !== undefined)[0]
      if (!row) return null
      const session = toSession({
        ...row,
        gym_id: gymId,
        // Server-stamped, so a workout it has not seen yet has none; the phone's own day stands in.
        local_date: row.local_date ?? deviceDay(str(row.started_at)),
      })

      const blocks = withPending(
        found.length === 0 ? [] : await blockRows(gymId, [sessionId]),
        unsent,
        'blocks',
        (payload) => payload.session_id === sessionId,
      ).map((block) => toBlock({ ...block, gym_id: gymId }))
      const blockIds = new Set(blocks.map((b) => b.id))
      const sets = withPending(await setRows(gymId, [...blockIds]), unsent, 'sets', (payload) =>
        blockIds.has(str(payload.block_id)),
      ).map((set) => toSet({ ...set, gym_id: gymId }))
      const byPosition = (a: { position: number; id: Uuid }, b: { position: number; id: Uuid }) =>
        a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

      return {
        ...session,
        // Sorted client-side by `(position, id)`: two offline inserts can mint the same
        // position, and an `order('position')` alone would let the two devices disagree.
        blocks: [...blocks].sort(byPosition).map((block) => ({
          ...block,
          sets: sets.filter((s) => s.blockId === block.id).sort(byPosition),
        })),
      }
    },

    async listExercises(gymId) {
      return (await catalogue(gymId))
        .filter((e) => e.mergedIntoId === null)
        .sort((a, b) => (a.nameEn ?? a.nameEl ?? '').localeCompare(b.nameEn ?? b.nameEl ?? '', 'en'))
    },

    async getExercisesByIds(_gymId, ids) {
      return exercisesByIds(ids)
    },

    async listMuscleGroups(gymId) {
      // `(position, id)` and never position alone: two offline inserts can mint the same
      // position, and an `order('position')` would let two devices draw the picker differently.
      return (await taxonomy(gymId)).sort(
        (a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )
    },

    async listExerciseMuscles(gymId) {
      return muscleLinks(gymId)
    },

    async listRecentExercises(gymId, athleteId, limit = DEFAULT_RECENT_LIMIT) {
      const [sessions, exercises] = await Promise.all([
        liveSessions(gymId, athleteId, RECENT_SESSION_WINDOW),
        catalogue(gymId),
      ])
      const byId = new Map(exercises.map((e) => [e.id, e]))
      const blocks = await blocksFor(gymId, sessions.map((s) => s.id))
      const order = new Map(sessions.map((s, i) => [s.id, i]))

      const seen = new Map<Uuid, { lastUsed: string; sessions: Set<Uuid> }>()
      for (const block of [...blocks].sort(
        (a, b) => (order.get(a.sessionId) ?? 0) - (order.get(b.sessionId) ?? 0),
      )) {
        const session = sessions.find((s) => s.id === block.sessionId)
        if (!session) continue
        const entry = seen.get(block.exerciseId)
        if (entry) entry.sessions.add(session.id)
        else seen.set(block.exerciseId, { lastUsed: session.localDate, sessions: new Set([session.id]) })
      }

      const recent: RecentExercise[] = []
      for (const [exerciseId, entry] of seen) {
        const exercise = byId.get(exerciseId)
        if (!exercise) continue
        recent.push({ exercise, lastUsed: entry.lastUsed, timesUsed: entry.sessions.size })
        if (recent.length === limit) break
      }
      if (recent.length > 0) return recent

      // A brand-new athlete: the gym's own habits beat an empty list, and the first session
      // with a client is exactly when a coach has least attention to spare for a search box.
      const gymSessions = rows(
        await supabase
          .from('sessions')
          .select(await sessionCols())
          .eq('gym_id', gymId)
          .is('deleted_at', null)
          .order('local_date', { ascending: false })
          .limit(200),
        toSession,
      )
      const gymBlocks = await blocksFor(gymId, gymSessions.map((s) => s.id))
      const dateOf = new Map(gymSessions.map((s) => [s.id, s.localDate]))
      const tally = new Map<Uuid, { lastUsed: string; sessions: Set<Uuid> }>()
      for (const block of gymBlocks) {
        const date = dateOf.get(block.sessionId)
        if (!date) continue
        const entry = tally.get(block.exerciseId)
        if (!entry) {
          tally.set(block.exerciseId, { lastUsed: date, sessions: new Set([block.sessionId]) })
          continue
        }
        entry.sessions.add(block.sessionId)
        if (date > entry.lastUsed) entry.lastUsed = date
      }

      return Array.from(tally, ([exerciseId, entry]) => ({ exerciseId, entry }))
        .sort(
          (a, b) =>
            b.entry.sessions.size - a.entry.sessions.size ||
            b.entry.lastUsed.localeCompare(a.entry.lastUsed) ||
            (a.exerciseId < b.exerciseId ? -1 : 1),
        )
        .flatMap(({ exerciseId, entry }) => {
          const exercise = byId.get(exerciseId)
          if (!exercise) return []
          return [{ exercise, lastUsed: entry.lastUsed, timesUsed: entry.sessions.size }]
        })
        .slice(0, limit)
    },

    async getLastPerformance(gymId, athleteId, exerciseId, excludeSessionId, equipment): Promise<LastPerformance | null> {
      const [sessions, members, exercises] = await Promise.all([
        liveSessions(gymId, athleteId, RECENT_SESSION_WINDOW),
        team(gymId),
        catalogue(gymId),
      ])
      const blocks = (await blocksFor(gymId, sessions.map((s) => s.id))).filter(
        (b) => b.exerciseId === exerciseId,
      )
      const sets = await setsFor(gymId, blocks.map((b) => b.id))
      // The ordering, the exclusion of the current session, the "nearest earlier session"
      // rule and the same-implement rule all live in one tested pure function, so both
      // repositories cannot disagree.
      return lastPerformanceOf(
        { sessions, blocks, sets, exercises, memberships: members },
        athleteId,
        exerciseId,
        excludeSessionId ?? null,
        equipment ?? null,
      )
    },

    async listAppointments(gymId, from, to) {
      return rows(
        await supabase
          .from('appointments')
          .select(APPOINTMENT_COLS)
          .eq('gym_id', gymId)
          .gte('date', from)
          .lte('date', to)
          .is('deleted_at', null)
          .order('date', { ascending: true })
          .order('time', { ascending: true }),
        toAppointment,
      )
    },

    // ---- writes ----

    createSession(gymId, input: NewSessionInput) {
      return enqueue(gymId, 'sessions', input.id, {
        id: input.id,
        athlete_id: input.athleteId,
        title: input.title ?? null,
        status: 'active',
        started_at: input.startedAt ?? new Date().toISOString(),
        // No logged_by: sessions_stamp_author() sets it from auth.uid() and the guard trigger
        // refuses to let it change afterwards. No local_date either — it is derived from
        // started_at in the gym's timezone, which the client must not second-guess.
      })
    },

    updateSession(gymId, sessionId, patch) {
      return enqueue(
        gymId,
        'sessions',
        sessionId,
        defined({
          title: patch.title,
          notes: patch.notes,
          credited_to: patch.creditedTo,
          local_date: patch.localDate,
          started_at: patch.startedAt,
          finished_at: patch.finishedAt,
          athlete_program_id: patch.athleteProgramId,
          program_step: patch.programStep,
        }),
      )
    },

    finishSession(gymId, sessionId) {
      return enqueue(gymId, 'sessions', sessionId, {
        status: 'finished',
        finished_at: new Date().toISOString(),
      })
    },

    deleteSession: (gymId, sessionId) => enqueueDelete(gymId, 'sessions', sessionId),

    restoreSession: (gymId, sessionId) => enqueue(gymId, 'sessions', sessionId, { deleted_at: null }),

    addBlock(gymId, sessionId, blockId, exerciseId, position, extras) {
      return enqueue(
        gymId,
        'blocks',
        blockId,
        defined({
          id: blockId,
          session_id: sessionId,
          exercise_id: exerciseId,
          position,
          equipment: extras?.equipment,
          note: extras?.note,
          // Ignored by apply_op() until 012/013 exist: it builds its column list from the
          // live schema, so an early write loses the pairing and nothing else.
          superset_id: extras?.supersetId,
          muscle_group_id: extras?.muscleGroupId,
          program_item_id: extras?.programItemId,
        }),
      )
    },

    setBlockExercise: (gymId, blockId, exerciseId, equipment) =>
      enqueue(gymId, 'blocks', blockId, defined({ exercise_id: exerciseId, equipment })),

    updateBlock: (gymId, blockId, patch) =>
      enqueue(
        gymId,
        'blocks',
        blockId,
        defined({ equipment: patch.equipment, muscle_group_id: patch.muscleGroupId, superset_id: patch.supersetId }),
      ),

    capabilities: () => schemaCaps(),

    deleteBlock: (gymId, blockId) => enqueueDelete(gymId, 'blocks', blockId),

    addSet(gymId, input: NewSetInput) {
      const measured =
        input.loadKg != null || input.reps != null || input.seconds != null || input.meters != null
      return enqueue(gymId, 'sets', input.id, {
        id: input.id,
        block_id: input.blockId,
        position: input.position,
        kind: input.kind,
        load_kg: input.loadKg ?? null,
        reps: input.reps ?? null,
        seconds: input.seconds ?? null,
        meters: input.meters ?? null,
        rpe: input.rpe ?? null,
        // Sessions are logged after the fact, so a set that carries numbers already happened.
        // `sets_complete_for_kind` also refuses a done_at without the matching measurement.
        done_at: measured ? new Date().toISOString() : null,
      })
    },

    updateSet(gymId, setId, patch) {
      return enqueue(
        gymId,
        'sets',
        setId,
        defined({
          load_kg: patch.loadKg,
          reps: patch.reps,
          seconds: patch.seconds,
          meters: patch.meters,
          rpe: patch.rpe,
          note: patch.note,
          done_at: patch.doneAt,
        }),
      )
    },

    deleteSet: (gymId, setId) => enqueueDelete(gymId, 'sets', setId),

    // An upsert clearing the tombstone, not a re-insert: the set keeps its id, position and
    // author, and the op coalescer keeps it ordered after the delete it undoes.
    restoreSet: (gymId, setId) => enqueue(gymId, 'sets', setId, { deleted_at: null }),

    createAthlete: (gymId, athleteId, fullName) =>
      enqueue(gymId, 'athletes', athleteId, { id: athleteId, full_name: fullName.trim() }),

    updateAthlete(gymId, athleteId, patch) {
      return enqueue(
        gymId,
        'athletes',
        athleteId,
        defined({
          full_name: patch.fullName,
          coach_membership_id: patch.coachMembershipId,
          plan_phase: patch.planPhase,
          plan_focus: patch.planFocus,
          phone: patch.phone,
          email: patch.email,
          birth_date: patch.birthDate,
        }),
      )
    },

    archiveAthlete: (gymId, athleteId) => enqueueDelete(gymId, 'athletes', athleteId),

    async createExercise(gymId, input: NewExerciseInput) {
      const nameEl = input.nameEl?.trim() || null
      const nameEn = input.nameEn?.trim() || null
      if (!nameEl && !nameEn) return 'failed'
      // Checked here, against the catalogue the client already holds, because a queued write
      // cannot fail in front of the coach: `exercises_gym_el_uniq` (and its `_en_` twin) is
      // one name per gym among LIVE rows — archived and merged ones included, which the
      // picker no longer shows. Reporting 'queued' for a name the server will refuse means
      // the exercise dead-letters on sync, and every block and set logged under its id goes
      // with it. The catalogue read includes both scopes; only the gym's own rows can collide.
      let existing: Exercise[]
      try {
        existing = await catalogue(gymId)
      } catch {
        // No signal, so no way to know the name is free; see above for what a wrong guess costs.
        return 'failed'
      }
      const taken = existing.some(
        (e) => e.gymId === gymId && (sameName(e.nameEl, nameEl) || sameName(e.nameEn, nameEn)),
      )
      if (taken) return 'failed'
      const created = await enqueue(gymId, 'exercises', input.id, {
        id: input.id,
        name_el: nameEl,
        name_en: nameEn,
        category: input.category,
        equipment: input.equipment,
        // `equipment_options` is left to the column's NULL — "any implement, this one usual" —
        // because nothing on this form asks which implements the movement is limited to.
        default_set_kind: input.defaultSetKind ?? 'weight_reps',
      })
      if (created === 'failed' || input.muscles === undefined) return created
      // Enqueued second, so the queue's seq order puts the exercise on the server before the
      // links that reference it — the same parent-before-child rule blocks and sets follow.
      const filed = await repo.setExerciseMuscles(gymId, input.id, input.muscles)
      // The exercise reaching the server unclassified is a worse answer than "failed": the
      // coach would see it in the picker under no muscle group at all and believe it filed.
      return filed === 'failed' ? 'failed' : created
    },

    /**
     * The whole link set for one exercise, as ONE op.
     *
     * Not a row per link, for two reasons. `exercise_muscles` has no `id` — its key is
     * `(exercise_id, muscle_group_id)` — so the outbox, which coalesces on `(kind, entityId)`,
     * has nothing else to key on. And a replace-all op is the only shape that survives two
     * coaches reclassifying the same movement offline: the last one to sync wins whole,
     * rather than the two of them merging into a set neither of them chose.
     */
    setExerciseMuscles(gymId, exerciseId, links: readonly ExerciseMuscleInput[]) {
      return enqueue(gymId, 'exercise_muscles', exerciseId, {
        exercise_id: exerciseId,
        muscles: links.map((link) => ({
          muscle_group_id: link.muscleGroupId,
          role: link.role,
        })),
        // `gym_id` and `created_by` are NOT sent: the first is derived from the exercise by
        // the composite FK, the second is stamped from app.my_membership() by a trigger, and
        // a client-chosen author is an attribution forgery.
      })
    },

    createMuscleGroup(gymId, input: NewMuscleGroupInput) {
      const nameEl = input.nameEl.trim()
      return enqueue(
        gymId,
        'muscle_groups',
        input.id,
        defined({
          id: input.id,
          // The canonical form `normalizeText()` produces, because the slug is matched against
          // what a coach types, exactly like an exercise alias.
          slug: normalizeText(input.slug ?? nameEl),
          name_el: nameEl,
          name_en: input.nameEn ?? null,
          region: input.region,
          // Left out unless the caller chose one, so `apply_op()` appends the group after
          // every one this gym can see. Guessing a position from a cache that may be three
          // days stale would collide with a colleague's group.
          position: input.position,
        }),
      )
    },

    // Archived, never tombstoned: historical blocks reference this row, and `exercises` is
    // ON DELETE RESTRICT precisely so a library tidy-up cannot orphan three months of logs.
    archiveExercise: (gymId, exerciseId) =>
      enqueue(gymId, 'exercises', exerciseId, { is_archived: true }),

    unarchiveExercise: (gymId, exerciseId) =>
      enqueue(gymId, 'exercises', exerciseId, { is_archived: false }),

    addNote(gymId, noteId, athleteId, body, opts) {
      return enqueue(gymId, 'notes', noteId, {
        id: noteId,
        athlete_id: athleteId,
        session_id: opts?.sessionId ?? null,
        body: body.trim(),
        pinned: opts?.pinned ?? false,
        // `author` is NOT sent: stamp_created_by() and the notes INSERT policy both derive it
        // from app.my_membership(), and a client-chosen author is an attribution forgery.
      })
    },

    setNotePinned: (gymId, noteId, pinned) => enqueue(gymId, 'notes', noteId, { pinned }),

    dismissNote: (gymId, noteId) =>
      enqueue(gymId, 'notes', noteId, { dismissed_at: new Date().toISOString() }),

    createAppointment(gymId, input: NewAppointmentInput) {
      return enqueue(gymId, 'appointments', input.id, {
        id: input.id,
        athlete_id: input.athleteId,
        membership_id: input.membershipId,
        date: input.date,
        time: input.time,
        duration_min: input.durationMin ?? 60,
        type: input.type,
        notes: input.notes ?? null,
        status: 'scheduled',
      })
    },

    updateAppointment(gymId, appointmentId, patch) {
      return enqueue(
        gymId,
        'appointments',
        appointmentId,
        defined({
          date: patch.date,
          time: patch.time,
          duration_min: patch.durationMin,
          type: patch.type,
          notes: patch.notes,
          status: patch.status,
          membership_id: patch.membershipId,
          session_id: patch.sessionId,
        }),
      )
    },

    deleteAppointment: (gymId, appointmentId) =>
      enqueueDelete(gymId, 'appointments', appointmentId),

    // ---- online-only writes ----

    updateGym(gymId, patch) {
      return direct(async () =>
        supabase
          .from('gyms')
          .update(defined({ name: patch.name, timezone: patch.timezone, display_unit: patch.displayUnit }))
          .eq('id', gymId),
      )
    },

    async inviteTrainer(_gymId, email, role: MemberRole) {
      const address = email.trim().toLowerCase()
      const { data, error } = await supabase.rpc('create_invite', {
        p_email: address === '' ? null : address,
        p_role: role,
      })
      if (error) return { state: 'failed' }
      const secret = (data as { secret?: string } | null)?.secret
      // The secret is in this response and nowhere else, ever again. If the caller drops it,
      // the only remedy is to revoke the invite and mint another.
      return secret ? { state: 'saved', secret } : { state: 'saved' }
    },

    async revokeInvite(_gymId, inviteId) {
      const { error } = await supabase.rpc('revoke_invite', { p_invite: inviteId })
      return error ? 'failed' : 'saved'
    },

    /**
     * No gym id: the caller does not have one yet, and the server takes the identity from
     * `auth.uid()` and the gym from the invite. The RPC answers `invalid or expired invite`
     * for every failure mode there is, so there is nothing to inspect on the error — only
     * whether one arrived.
     */
    async redeemInvite(secret) {
      const { data, error } = await supabase.rpc('redeem_invite', { p_secret: secret.trim() })
      if (error) return { ok: false }
      const row = (data ?? null) as {
        membership_id?: string
        gym_id?: string
        role?: MemberRole
      } | null
      if (!row?.gym_id || !row.membership_id) return { ok: false }
      return {
        ok: true,
        invite: {
          gymId: row.gym_id,
          membershipId: row.membership_id,
          role: row.role ?? 'trainer',
          // The response is byte-identical whether this was the first redemption or a repeat
          // of one, on purpose. The Join screen compares against the membership it already
          // held instead of asking the server to tell it apart.
          alreadyMember: false,
        },
      }
    },

    // ---- athlete accounts (015) — all through functions; the tables have no policies ----

    async createAthleteInvite(_gymId, athleteId, email) {
      const address = (email ?? '').trim().toLowerCase()
      const { data, error } = await supabase.rpc('create_athlete_invite', {
        p_athlete: athleteId,
        p_email: address === '' ? null : address,
      })
      if (error) return { state: 'failed' }
      const secret = (data as { secret?: string } | null)?.secret
      return secret ? { state: 'saved', secret } : { state: 'failed' }
    },

    async getAthleteAccess(_gymId, athleteId) {
      const { data, error } = await supabase.rpc('athlete_access', { p_athlete: athleteId })
      if (error) throw new Error(isMissingFunction(error) ? ATHLETE_ACCOUNTS_MISSING : error.message)
      return toAthleteAccess((data ?? null) as Row | null)
    },

    async revokeAthleteAccess(_gymId, athleteId) {
      const { error } = await supabase.rpc('revoke_athlete_access', { p_athlete: athleteId })
      return error ? 'failed' : 'saved'
    },

    async getMyAthlete(): Promise<AthleteIdentity | null> {
      const { data, error } = await supabase.rpc('my_athlete')
      if (error) {
        // Before 015 there are no athlete accounts, so "nobody's athlete" is the true answer.
        if (isMissingFunction(error)) return null
        throw new Error(error.message)
      }
      const row = (data ?? null) as Row | null
      if (!row?.athlete_id) return null
      return {
        gymId: str(row.gym_id),
        gymName: str(row.gym_name),
        athleteId: str(row.athlete_id),
        fullName: str(row.full_name),
      }
    },

    async getAthletePortal() {
      const { data, error } = await supabase.rpc('my_athlete_portal')
      if (error) throw new Error(isMissingFunction(error) ? ATHLETE_ACCOUNTS_MISSING : error.message)
      return data ? toAthletePortal(data as Row) : null
    },

    async getMyProgram(): Promise<PortalProgram | null | 'unavailable'> {
      const { data, error } = await supabase.rpc('my_athlete_program')
      if (error) {
        if (isMissingFunction(error)) return 'unavailable'
        throw new Error(error.message)
      }
      const program = (data as Row | null)?.program as Row | null | undefined
      return program ? toPortalProgram(program) : null
    },

    async redeemAthleteInvite(secret): Promise<AthleteRedeemOutcome> {
      const { data, error } = await supabase.rpc('redeem_athlete_invite', { p_secret: secret.trim() })
      // One failure for every cause, as with trainer invites — except a staff account, which
      // is told so, because "invalid link" would send an owner who is testing the link to
      // mint a new one and spend that too.
      if (error) return { ok: false, staff: /staff accounts/i.test(error.message) }
      const row = (data ?? null) as Row | null
      if (!row?.athlete_id || !row.gym_id) return { ok: false }
      return { ok: true, gymId: str(row.gym_id), athleteId: str(row.athlete_id) }
    },

    async updateMember(gymId, membershipId, patch) {
      // Promotion to owner is `transfer_ownership()`, never a PATCH — and this is not a
      // convenience. `memberships_one_active_owner` allows at most one active owner, so an
      // UPDATE that promotes the successor is refused; `memberships_guard_privilege` refuses
      // an owner stepping down before a successor exists. The two halves only work as one
      // server-side transaction, which also means a client cannot die halfway and leave a
      // gym nobody can administer.
      if (patch.role === 'owner') {
        const { error } = await supabase.rpc('transfer_ownership', { p_to: membershipId })
        if (error) return 'failed'
      }
      const rest = defined({
        display_name: patch.displayName,
        status: patch.status,
        role: patch.role === 'owner' ? undefined : patch.role,
      })
      if (Object.keys(rest).length === 0) return 'saved'
      return direct(async () =>
        supabase.from('memberships').update(rest).eq('gym_id', gymId).eq('id', membershipId),
      )
    },

    async exportGym(gymId) {
      // Paged: a backup cut at the server's row limit looks exactly like a whole one.
      const every = <T>(table: string, columns: string, map: (row: Row) => T, order = ['id']) =>
        allRows((from, to) => {
          let query = supabase.from(table).select(columns).eq('gym_id', gymId)
          for (const column of order) query = query.order(column)
          return query.range(from, to)
        }, map)
      const [gym, members, athletes, exercises] = await Promise.all([
        repo.getGym(gymId),
        team(gymId),
        every('athletes', ATHLETE_COLS, toAthlete),
        every('exercises', EXERCISE_COLS, toExercise),
      ])
      // The gym's own rows only, exactly as with exercises: the shared taxonomy belongs to
      // every gym and to none, so it is not this owner's data to take away.
      const [muscleGroups, exerciseMuscles] = await Promise.all([
        every('muscle_groups', MUSCLE_GROUP_COLS, toMuscleGroup),
        every('exercise_muscles', EXERCISE_MUSCLE_COLS, toExerciseMuscle, ['exercise_id', 'muscle_group_id']),
      ])
      const [sessions, blocks, sets, notes, appointments] = await Promise.all([
        every('sessions', await sessionCols(), toSession),
        every('blocks', await blockCols(), toBlock),
        every('sets', SET_COLS, toSet),
        every('notes', NOTE_COLS, toNote),
        every('appointments', APPOINTMENT_COLS, toAppointment),
      ])
      return JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          gym,
          memberships: members,
          athletes,
          exercises,
          muscleGroups,
          exerciseMuscles,
          sessions,
          blocks,
          sets,
          notes,
          appointments,
        },
        null,
        2,
      )
    },

    resetDemoData() {
      // Present so the contract is total, and refusing so nobody wires a "reset" button to a
      // real gym's three months of history. The Settings screen gates on `kind` instead.
      return Promise.reject(new Error('resetDemoData is local-only; the server owns this data'))
    },
  }

  return repo
}

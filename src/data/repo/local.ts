/**
 * The local repository: the whole app, against IndexedDB, with no server anywhere.
 *
 * This is what makes TrainHub judgeable on day zero. It is a real implementation of the same
 * contract `supabaseRepo` satisfies — same soft deletes, same `(position, id)` ordering, same
 * attribution on every number — so a screen written against it needs no change when a gym
 * owner finally creates a Supabase project.
 *
 * Two rules it does not bend:
 *
 *  1. **Every IndexedDB touch is guarded.** In private mode and under a "block all cookies"
 *     policy the accessor itself throws, not just the read. A demo that white-screens because
 *     a trainer opened it in a private tab has failed at the one job it has, so a throwing
 *     store degrades to an in-memory one and the app keeps working for the length of the tab.
 *  2. **One serialized read-modify-write chain.** The whole gym lives under a single key, so
 *     two concurrent writes that both loaded before either saved would lose one of them —
 *     which on this screen means the set a coach just typed.
 */

import { lastPerformance as lastPerformanceOf } from '@/domain/analytics'
import { shiftLocalDate } from '@/domain/calendar'
import { formatSet } from '@/domain/format'
import { matches, normalizeText, sameName } from '@/domain/text'
import { newId } from '@/data/ids'
import { createIdbStorage, type OutboxStorage } from '@/data/outbox'
import { withGymCatalogue } from '@/data/repo/gymCatalogue'
import { buildSeed, localDateIn, SEED_IDS, type SeedData } from '@/data/repo/seed'
import type {
  AthleteIdentity,
  AthletePortal,
  AthleteProgram,
  PortalProgram,
  AthleteShare,
  Program,
  ProgramDay,
  ProgramItem,
  Block,
  Briefing,
  Exercise,
  Gym,
  Invite,
  LastPerformance,
  LocalDate,
  MemberRole,
  Membership,
  MuscleRole,
  Note,
  Session,
  SessionTree,
  Timestamp,
  Uuid,
  WorkoutSet,
} from '@/domain/types'
// A type-only import, so nothing at runtime points from the repository back up at the hooks
// layer. The capability lives there because `Repo` cannot carry it: every method on that
// interface takes the gym id a joiner does not have yet.
import type { InviteRedeemer, RedeemOutcome } from '@/data/hooks/useTeam'
import { ALL_CAPS } from '@/data/repo/types'
import type {
  ProgramStore,
  ProgramTree,
  SharedProgress,
  ShareStore,
  AthleteRedeemOutcome,
  AthleteSide,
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

/**
 * Bumped only when the stored shape changes; an older record is discarded and re-seeded.
 * v2 added `muscleGroups` and `exerciseMuscles`: a v1 record has no taxonomy at all, and
 * migrating it in place would leave the demo's 28 exercises unclassified — the exact failure
 * the feature exists to remove. v3 is the gym's own exercise list: kept, an older record would
 * go on showing the 28 shared ones.
 */
const DB_VERSION = 3
const DB_KEY = 'trainhub:local:v1'

/** The exercise picker's first screen holds eight rows before it needs a scroll. */
const DEFAULT_RECENT_LIMIT = 8
/** The briefing's last-session summary. Three lines is what fits above the fold. */
const BRIEFING_TOP_LINES = 3

interface LocalDb extends SeedData {
  v: number
  /**
   * `digest(secret) -> invite id`. The secret itself is never written down, exactly as on the
   * server: `create_invite` returns it once and stores only its sha256, so nothing — not the
   * owner, not a database dump — can hand it back a second time. Optional because a record
   * written before invites were redeemable here has none, and an absent map is an empty one.
   */
  inviteTokens?: Record<string, Uuid>
  /**
   * Athlete accounts in the demo, by athlete: who is connected and since when. There is no
   * auth user to point at, so the address is all a link records — the Team screen of a real
   * gym shows no more.
   */
  athleteLinks?: Record<Uuid, { linkedAt: Timestamp; email: string }>
  /** `digest(secret) -> pending athlete link`, with the same once-only property as above. */
  athleteInviteTokens?: Record<
    string,
    { athleteId: Uuid; email: string | null; expiresAt: Timestamp; revokedAt: Timestamp | null; acceptedAt: Timestamp | null }
  >
  /** Whose sheet "see it as the athlete" opens. The last athlete to redeem a link here. */
  portalAthleteId?: Uuid
  /** 013/014, kept flat like the server's tables. Absent on a record from before them. */
  programs?: Program[]
  programDays?: ProgramDay[]
  programItems?: ProgramItem[]
  athletePrograms?: AthleteProgram[]
  shares?: AthleteShare[]
}

/** The demo's athlete before anyone has redeemed a link: the one with the longest history. */
const DEFAULT_PORTAL_ATHLETE = SEED_IDS.athletes.nikos

export interface LocalRepoOptions {
  /** Injected by tests so no IndexedDB is needed. */
  storage?: OutboxStorage
  /** Fixed demo data, for a deterministic test. */
  seed?: SeedData
  /** Who the demo is signed in as. Everything written locally is attributed to them. */
  actingMembershipId?: Uuid
  now?: () => Date
}

// ---------------------------------------------------------------------------
// Row helpers
// ---------------------------------------------------------------------------

interface Deletable {
  deletedAt: Timestamp | null
}

function live<T extends Deletable>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.deletedAt === null)
}

/**
 * `(position, id)` — never `position` alone. Two offline inserts can mint the same position,
 * and the id is a UUIDv7 whose string order is creation order, so both devices agree.
 */
function byPosition(a: { position: number; id: Uuid }, b: { position: number; id: Uuid }): number {
  return a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** Total order over sessions: gym day, then instant, then id. */
function compareSessions(a: Session, b: Session): number {
  if (a.localDate !== b.localDate) return a.localDate < b.localDate ? -1 : 1
  if (a.startedAt !== b.startedAt) return a.startedAt < b.startedAt ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function exerciseName(exercise: Exercise | undefined): string | null {
  if (!exercise) return null
  return exercise.nameEn ?? exercise.nameEl ?? null
}

interface Measurable {
  loadKg?: number | null
  reps?: number | null
  seconds?: number | null
  meters?: number | null
}

/** Does this set carry a number yet? `doneAt` follows from it, never the other way round. */
function hasMeasurement(input: Measurable): boolean {
  return [input.loadKg, input.reps, input.seconds, input.meters].some(
    (value) => value !== null && value !== undefined,
  )
}

/**
 * A digest of an invite secret, so the local store keeps the one property that matters: the
 * secret is returned once and cannot be read back out of the database afterwards.
 *
 * Deliberately NOT sha256. `crypto.subtle` is asynchronous and missing outside a secure
 * context, and there is nothing here to defend anyway — this database sits in the same browser
 * as the person reading it, who could edit their own membership row directly. It exists so the
 * local path cannot quietly teach that invites are re-readable.
 */
function digest(secret: string): string {
  let low = 0x811c9dc5
  let high = 0x01000193
  for (let i = 0; i < secret.length; i++) {
    const code = secret.charCodeAt(i)
    low = Math.imul(low ^ code, 0x01000193)
    high = Math.imul(high + code, 0x85ebca6b) ^ (high >>> 13)
  }
  return (low >>> 0).toString(16).padStart(8, '0') + (high >>> 0).toString(16).padStart(8, '0')
}

/**
 * The joiner's name on the roster. The server uses the account's `full_name` and falls back to
 * the local part of the address; here there is no account at all, so the local part is all
 * there is — and it lands next to "Δημήτρης Κ." on the Team screen, which is why it is at
 * least capitalised.
 */
function nameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? email
  return local.charAt(0).toUpperCase() + local.slice(1)
}

/**
 * Any store, made unable to break the app.
 *
 * `createIdbStorage()` already guards idb-keyval, but this wraps whatever it is given — an
 * injected store in a test, a future one — because the rule is about the app's behaviour, not
 * about one library: in private mode and under a "block all cookies" policy the accessor
 * itself throws, and a demo that white-screens for that reason has failed at its only job.
 *
 * Once a write has failed, reads prefer memory. Otherwise a store that can be read but not
 * written would keep serving the version from before the coach's last four sets.
 */
function resilient(storage: OutboxStorage): OutboxStorage {
  const memory = new Map<string, unknown>()
  let degraded = false
  return {
    async get<T>(key: string): Promise<T | undefined> {
      if (!degraded) {
        try {
          const value = await storage.get<T>(key)
          if (value !== undefined) return value
        } catch {
          degraded = true
        }
      }
      return memory.get(key) as T | undefined
    },
    async set(key: string, value: unknown): Promise<void> {
      memory.set(key, value)
      try {
        await storage.set(key, value)
      } catch {
        degraded = true
      }
    },
    async del(key: string): Promise<void> {
      memory.delete(key)
      try {
        await storage.del(key)
      } catch {
        degraded = true
      }
    },
  }
}

// ---------------------------------------------------------------------------

export function createLocalRepo(
  options: LocalRepoOptions = {},
): Repo & InviteRedeemer & AthleteSide & { programs: ProgramStore; shares: ShareStore } {
  const storage = resilient(options.storage ?? createIdbStorage())
  const now = options.now ?? (() => new Date())
  const acting = options.actingMembershipId ?? SEED_IDS.owner
  // Cloned, never handed out by reference: the store mutates its rows in place, so returning
  // the same seed object twice would make resetDemoData() restore the copy it had already
  // edited. The seed is a plain JSON tree, so a round-trip is a complete deep copy.
  const makeSeed = (): SeedData =>
    JSON.parse(JSON.stringify(options.seed ?? withGymCatalogue(buildSeed()))) as SeedData

  // Every load/save pair runs on this chain. Without it, "add set" and "rename session"
  // fired half a millisecond apart both read the pre-edit gym and the second save wins.
  let chain: Promise<unknown> = Promise.resolve()

  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = chain.then(task, task)
    // Swallowed on the chain only — `run` still rejects for its caller. Otherwise one failed
    // write would poison every later one.
    chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async function load(): Promise<LocalDb> {
    const stored = await storage.get<LocalDb>(DB_KEY)
    if (stored && stored.v === DB_VERSION && stored.gym) return stored
    const fresh: LocalDb = { v: DB_VERSION, ...makeSeed() }
    await storage.set(DB_KEY, fresh)
    return fresh
  }

  async function save(db: LocalDb): Promise<void> {
    await storage.set(DB_KEY, db)
  }

  /** A read. Serialized too, so it never observes a half-applied write. */
  function read<T>(fn: (db: LocalDb) => T): Promise<T> {
    return serialize(async () => fn(await load()))
  }

  /**
   * A write. `fn` returns false when it found nothing to change — a delete of a row that is
   * already gone, say — which is reported as `failed` rather than a silent success the UI
   * would render as saved.
   */
  function write(gymId: Uuid, fn: (db: LocalDb, at: Timestamp) => boolean | void): Promise<WriteState> {
    return serialize(async () => {
      const db = await load()
      if (db.gym.id !== gymId) return 'failed'
      const at = now().toISOString()
      const result = fn(db, at)
      if (result === false) return 'failed'
      await save(db)
      return 'saved'
    })
  }

  function touch<T extends { updatedAt: Timestamp }>(row: T, at: Timestamp): T {
    row.updatedAt = at
    return row
  }

  function gymOf(db: LocalDb, gymId: Uuid): Gym | null {
    return db.gym.id === gymId && db.gym.deletedAt === null ? db.gym : null
  }

  function memberName(db: LocalDb, membershipId: Uuid | null): string | null {
    if (!membershipId) return null
    return db.memberships.find((m) => m.id === membershipId)?.displayName ?? null
  }

  function athleteSessionsDesc(db: LocalDb, athleteId: Uuid): Session[] {
    return live(db.sessions)
      .filter((s) => s.athleteId === athleteId)
      .sort((a, b) => compareSessions(b, a))
  }

  function blocksOf(db: LocalDb, sessionId: Uuid): Block[] {
    return live(db.blocks)
      .filter((b) => b.sessionId === sessionId)
      .sort(byPosition)
  }

  function setsOf(db: LocalDb, blockId: Uuid): WorkoutSet[] {
    return live(db.sets)
      .filter((s) => s.blockId === blockId)
      .sort(byPosition)
  }

  function localDateNow(db: LocalDb, at: Date = now()): LocalDate {
    return localDateIn(db.gym.timezone, at)
  }

  /**
   * What `my_athlete_portal()` returns, built from the local store with the same allow-list:
   * the staff's free text is nulled, other athletes are absent, and every exercise a block
   * names is included whether or not it is still in the catalogue.
   */
  function portalOf(db: LocalDb, athleteId: Uuid): AthletePortal | null {
    const athlete = live(db.athletes).find((a) => a.id === athleteId)
    if (!athlete) return null
    const sessions = athleteSessionsDesc(db, athleteId).map((s) => ({ ...s, notes: null }))
    const sessionIds = new Set(sessions.map((s) => s.id))
    const blocks = live(db.blocks)
      .filter((b) => sessionIds.has(b.sessionId))
      .map((b) => ({ ...b, note: null }))
    const blockIds = new Set(blocks.map((b) => b.id))
    const sets = live(db.sets)
      .filter((x) => blockIds.has(x.blockId))
      .map((x) => ({ ...x, note: null }))
    const exerciseIds = new Set(blocks.map((b) => b.exerciseId))
    const staffIds = new Set<Uuid>(
      [athlete.coachMembershipId, ...sessions.flatMap((s) => [s.loggedBy, s.creditedTo])].filter(
        (id): id is Uuid => Boolean(id),
      ),
    )
    return {
      gym: { id: db.gym.id, name: db.gym.name, timezone: db.gym.timezone, displayUnit: db.gym.displayUnit },
      athlete: {
        id: athlete.id,
        gymId: athlete.gymId,
        fullName: athlete.fullName,
        coachMembershipId: athlete.coachMembershipId,
        planPhase: athlete.planPhase,
        planFocus: athlete.planFocus,
      },
      staff: db.memberships
        .filter((m) => staffIds.has(m.id))
        .map((m) => ({ id: m.id, displayName: m.displayName })),
      sessions,
      blocks,
      sets,
      exercises: db.exercises.filter((e) => exerciseIds.has(e.id)),
    }
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // Programmes and links — the server's rules, minus the network
  // -------------------------------------------------------------------------

  function isOwner(db: LocalDb): boolean {
    return live(db.memberships).some((m) => m.id === acting && m.role === 'owner' && m.status === 'active')
  }

  function treeOf(db: LocalDb, gymId: Uuid): ProgramTree[] {
    const days = live(db.programDays ?? [])
    const items = live(db.programItems ?? [])
    return live(db.programs ?? [])
      .filter((p) => p.gymId === gymId)
      .map((p) => ({
        ...p,
        days: days
          .filter((d) => d.programId === p.id)
          .sort(byPosition)
          .map((d) => ({ ...d, items: items.filter((i) => i.dayId === d.id).sort(byPosition) })),
      }))
  }

  /** Owner-only, as 013's RESTRICTIVE policies are. */
  function ownerWrite(gymId: Uuid, fn: (db: LocalDb, at: Timestamp) => boolean | void): Promise<WriteState> {
    return write(gymId, (db, at) => (isOwner(db) ? fn(db, at) : false))
  }

  function assignmentOf(db: LocalDb, athleteId: Uuid): AthleteProgram | null {
    return live(db.athletePrograms ?? []).find((a) => a.athleteId === athleteId) ?? null
  }

  function assignIn(db: LocalDb, gymId: Uuid, athleteId: Uuid, programId: Uuid, sequence: number[], at: Timestamp): void {
    const current = assignmentOf(db, athleteId)
    if (current) current.deletedAt = at
    db.athletePrograms = [
      ...(db.athletePrograms ?? []),
      { id: newId(), gymId, athleteId, programId, sequence, createdAt: at, deletedAt: null, createdBy: acting },
    ]
  }

  const programs: ProgramStore = {
    list: (gymId) => read((db) => treeOf(db, gymId)),
    assignment: (_gymId, athleteId) => read((db) => assignmentOf(db, athleteId)),
    lastStep: (_gymId, athleteId, assignmentId) =>
      read((db) => {
        const latest = athleteSessionsDesc(db, athleteId).find((s) => s.athleteProgramId === assignmentId)
        return latest?.programStep ?? null
      }),
    createForAthlete: (gymId, athleteId, name, copyOf) =>
      serialize(async () => {
        const db = await load()
        if (db.gym.id !== gymId || !isOwner(db)) throw new Error('only the owner writes programmes')
        const at = now().toISOString()
        const programId = newId()
        db.programs = [
          ...(db.programs ?? []),
          { id: programId, gymId, name: name.trim().slice(0, 120), athleteId, notes: null, createdAt: at, updatedAt: at, deletedAt: null, createdBy: acting },
        ]
        const days = copyOf?.days.length ? copyOf.days : [{ position: 1, name: null, items: [] as ProgramItem[] }]
        for (const day of days) {
          const dayId = newId()
          db.programDays = [
            ...(db.programDays ?? []),
            { id: dayId, gymId, programId, position: day.position, name: day.name, createdAt: at, deletedAt: null, createdBy: acting },
          ]
          db.programItems = [
            ...(db.programItems ?? []),
            ...day.items.map((item) => ({ ...item, id: newId(), gymId, dayId, createdAt: at, deletedAt: null, createdBy: acting })),
          ]
        }
        if (athleteId && !assignmentOf(db, athleteId)) assignIn(db, gymId, athleteId, programId, days.map((d) => d.position), at)
        await save(db)
        return programId
      }),
    rename: (gymId, programId, name) =>
      ownerWrite(gymId, (db, at) => {
        const program = live(db.programs ?? []).find((p) => p.id === programId)
        if (!program) return false
        program.name = name.trim()
        touch(program, at)
      }),
    addDay: (gymId, program, name) =>
      ownerWrite(gymId, (db, at) => {
        const position = Math.max(0, ...program.days.map((d) => d.position)) + 1
        db.programDays = [
          ...(db.programDays ?? []),
          { id: newId(), gymId, programId: program.id, position, name: name?.trim() || null, createdAt: at, deletedAt: null, createdBy: acting },
        ]
        const plain = Array.from({ length: position - 1 }, (_, i) => i + 1)
        for (const row of live(db.athletePrograms ?? [])) {
          if (row.programId === program.id && row.sequence.join() === plain.join()) row.sequence = [...plain, position]
        }
      }),
    addItem: (gymId, day, input) =>
      ownerWrite(gymId, (db, at) => {
        const position = Math.max(-1, ...day.items.map((i) => i.position)) + 1
        db.programItems = [
          ...(db.programItems ?? []),
          {
            id: newId(),
            gymId,
            dayId: day.id,
            position,
            exerciseId: input.exerciseId,
            equipment: input.equipment ?? null,
            muscleGroupId: input.muscleGroupId ?? null,
            sets: input.sets,
            reps: input.reps ?? null,
            seconds: input.seconds ?? null,
            loadKg: input.loadKg ?? null,
            note: input.note ?? null,
            createdAt: at,
            deletedAt: null,
            createdBy: acting,
          },
        ]
      }),
    updateItem: (gymId, itemId, patch) =>
      ownerWrite(gymId, (db) => {
        const item = live(db.programItems ?? []).find((i) => i.id === itemId)
        if (!item) return false
        Object.assign(item, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)))
      }),
    remove: (gymId, table, id) =>
      ownerWrite(gymId, (db, at) => {
        const rows = table === 'programs' ? db.programs : table === 'program_days' ? db.programDays : db.programItems
        const row = (rows ?? []).find((r) => r.id === id)
        if (!row) return false
        row.deletedAt = at
      }),
    restore: (gymId, table, id) =>
      ownerWrite(gymId, (db) => {
        const rows = table === 'programs' ? db.programs : table === 'program_days' ? db.programDays : db.programItems
        const row = (rows ?? []).find((r) => r.id === id)
        if (!row) return false
        row.deletedAt = null
      }),
    assign: (gymId, athleteId, programId, sequence) =>
      ownerWrite(gymId, (db, at) => {
        if (sequence.length === 0) return false
        assignIn(db, gymId, athleteId, programId, sequence, at)
      }),
    unassign: (gymId, assignmentId) =>
      ownerWrite(gymId, (db, at) => {
        const row = live(db.athletePrograms ?? []).find((a) => a.id === assignmentId)
        if (!row) return false
        row.deletedAt = at
      }),
    itemsByIds: (_gymId, ids) => read((db) => (db.programItems ?? []).filter((i) => ids.includes(i.id))),
  }

  const shares: ShareStore = {
    active: (gymId, athleteId) =>
      read((db) =>
        (db.shares ?? [])
          .filter((s) => s.gymId === gymId && s.athleteId === athleteId && s.revokedAt === null)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null,
      ),
    create: (gymId, athleteId, period) =>
      serialize(async () => {
        const db = await load()
        if (db.gym.id !== gymId) return { state: 'failed' as const }
        const token = newId()
        db.shares = [
          ...(db.shares ?? []),
          {
            token,
            gymId,
            athleteId,
            createdAt: now().toISOString(),
            revokedAt: null,
            createdBy: acting,
            periodDays: period?.periodDays ?? null,
            fromDate: period?.fromDate ?? null,
            toDate: period?.toDate ?? null,
          },
        ]
        await save(db)
        return { state: 'saved' as const, token }
      }),
    setPeriod: (gymId, token, period) =>
      write(gymId, (db) => {
        const share = (db.shares ?? []).find((s) => s.token === token)
        if (!share) return false
        Object.assign(share, period)
      }),
    revoke: (gymId, token) =>
      write(gymId, (db, at) => {
        const share = (db.shares ?? []).find((s) => s.token === token && s.revokedAt === null)
        if (!share) return false
        share.revokedAt = at
      }),
    fetch: (token) =>
      read((db): SharedProgress | null => {
        const share = (db.shares ?? []).find((s) => s.token === token && s.revokedAt === null)
        const athlete = share ? live(db.athletes).find((a) => a.id === share.athleteId) : undefined
        if (!share || !athlete) return null
        const today = localDateNow(db)
        const from = share.fromDate ?? shiftLocalDate(today, -(share.periodDays ?? 400))
        const to = share.toDate ?? today
        const sessions = athleteSessionsDesc(db, athlete.id).filter((s) => s.localDate >= from && s.localDate <= to)
        const ids = new Set(sessions.map((s) => s.id))
        const blocks = live(db.blocks).filter((b) => ids.has(b.sessionId))
        const blockIds = new Set(blocks.map((b) => b.id))
        const exerciseIds = new Set(blocks.map((b) => b.exerciseId))
        return {
          athleteName: athlete.fullName,
          gymName: db.gym.name,
          period: { periodDays: share.periodDays ?? null, fromDate: from, toDate: to },
          // As shared_progress() does since 016: the staff's free text never leaves with a link.
          sessions: sessions.map((x) => ({ ...x, notes: null })),
          blocks: blocks.map((x) => ({ ...x, note: null })),
          sets: live(db.sets)
            .filter((x) => blockIds.has(x.blockId) && x.doneAt !== null)
            .map((x) => ({ ...x, note: null })),
          exercises: db.exercises.filter((e) => exerciseIds.has(e.id)),
          exerciseMuscles: live(db.exerciseMuscles)
            .filter((m) => exerciseIds.has(m.exerciseId))
            .map((m) => ({ exerciseId: m.exerciseId, muscleGroupId: m.muscleGroupId, role: m.role })),
          muscleGroups: live(db.muscleGroups).map((g) => ({ id: g.id, nameEl: g.nameEl, nameEn: g.nameEn })),
          members: db.memberships.map((m) => ({ id: m.id, displayName: m.displayName })),
        }
      }),
  }

  const repo: Repo & InviteRedeemer & AthleteSide & { programs: ProgramStore; shares: ShareStore } = {
    kind: 'local',
    programs,
    shares,

    getGym: (gymId) => read((db) => gymOf(db, gymId)),

    listTeam: (gymId) =>
      read((db) =>
        gymOf(db, gymId)
          ? live(db.memberships)
              .filter((m) => m.status !== 'removed')
              .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          : [],
      ),

    listInvites: (gymId) =>
      read((db) =>
        gymOf(db, gymId)
          ? db.invites
              .filter((i) => i.revokedAt === null && i.acceptedAt === null)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          : [],
      ),

    listAthletes: (gymId, search) =>
      read((db) => {
        if (!gymOf(db, gymId)) return []
        const rows = live(db.athletes)
        const found = search ? rows.filter((a) => matches(a.fullName, search)) : rows
        // Diacritic- and case-insensitive, so "παπ" finds "Παπαδόπουλος" on a phone keyboard.
        return found.sort((a, b) => a.fullName.localeCompare(b.fullName, 'el'))
      }),

    getAthlete: (gymId, athleteId) =>
      read((db) =>
        gymOf(db, gymId)
          ? (live(db.athletes).find((a) => a.id === athleteId) ?? null)
          : null,
      ),

    getBriefing: (gymId, athleteId) =>
      read((db) => {
        if (!gymOf(db, gymId)) return null
        const athlete = live(db.athletes).find((a) => a.id === athleteId)
        if (!athlete) return null

        const withAuthor = (note: Note): Note & { authorName: string | null } => ({
          ...note,
          authorName: memberName(db, note.author),
        })

        const notes = db.notes
          .filter((n) => n.athleteId === athleteId && n.dismissedAt === null)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))

        const last = athleteSessionsDesc(db, athleteId)[0] ?? null
        const lastSession: Briefing['lastSession'] = last
          ? {
              id: last.id,
              localDate: last.localDate,
              title: last.title,
              authorName: memberName(db, last.creditedTo ?? last.loggedBy),
              topLines: briefingTopLines(
                blocksOf(db, last.id),
                live(db.sets),
                db.exercises,
              ),
            }
          : null

        return {
          athlete,
          coachName: memberName(db, athlete.coachMembershipId),
          pinnedNotes: notes.filter((n) => n.pinned).map(withAuthor),
          // The latest note whether pinned or not: a pinned warning is standing context, and
          // "what happened last time" is usually the newest line on the sheet.
          latestNote: notes[0] ? withAuthor(notes[0]) : null,
          lastSession,
        }
      }),

    listAthleteSessions: (gymId, athleteId) =>
      read((db) => (gymOf(db, gymId) ? athleteSessionsDesc(db, athleteId) : [])),

    listGymSessions: (gymId, from) =>
      read((db) =>
        gymOf(db, gymId)
          ? live(db.sessions)
              .filter((s) => s.localDate >= from)
              .sort((a, b) => compareSessions(b, a))
          : [],
      ),

    listNotes: (gymId, athleteId) =>
      read((db) =>
        gymOf(db, gymId)
          ? db.notes
              // Dismissed notes stay in the list, faded rather than gone: they are the
              // attribution trail, and a note that vanishes is a note a colleague cannot
              // find out was ever written.
              .filter((n) => n.athleteId === athleteId)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .map((n) => ({ ...n, authorName: memberName(db, n.author) }))
          : [],
      ),

    getProgressData: (gymId, athleteId) =>
      read((db): ProgressData => {
        if (!gymOf(db, gymId))
          return { sessions: [], sets: [], blocks: [], exercises: [], muscleGroups: [], exerciseMuscles: [] }
        const sessions = live(db.sessions).filter((s) => s.athleteId === athleteId)
        const sessionIds = new Set(sessions.map((s) => s.id))
        const blocks = live(db.blocks).filter((b) => sessionIds.has(b.sessionId))
        const blockIds = new Set(blocks.map((b) => b.id))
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
          sets: live(db.sets).filter((s) => blockIds.has(s.blockId)),
          exercises: live(db.exercises),
          // Shipped with the rest so the Progress screen can draw the muscle axis from the
          // same payload it already has. `bodyPartShare` ignores both fields entirely.
          muscleGroups: live(db.muscleGroups).filter((g) => g.gymId === null || g.gymId === gymId),
          exerciseMuscles: live(db.exerciseMuscles),
        }
      }),

    getSessionTree: (gymId, sessionId) =>
      read((db): SessionTree | null => {
        if (!gymOf(db, gymId)) return null
        const session = live(db.sessions).find((s) => s.id === sessionId)
        if (!session) return null
        return {
          ...session,
          blocks: blocksOf(db, sessionId).map((block) => ({ ...block, sets: setsOf(db, block.id) })),
        }
      }),

    listExercises: (gymId) =>
      read((db) =>
        live(db.exercises)
          // The shared catalogue (`gymId === null`) plus this gym's own additions.
          .filter((e) => (e.gymId === null || e.gymId === gymId) && e.mergedIntoId === null)
          .sort((a, b) => (a.nameEn ?? a.nameEl ?? '').localeCompare(b.nameEn ?? b.nameEl ?? '', 'en')),
      ),

    listMuscleGroups: (gymId) =>
      read((db) =>
        live(db.muscleGroups)
          // The shared taxonomy (`gymId === null`) plus this gym's own groups.
          .filter((g) => g.gymId === null || g.gymId === gymId)
          // `(position, id)` and never position alone: a gym that adds two groups offline can
          // mint the same position twice, and the picker must not reshuffle between devices.
          .sort(byPosition),
      ),

    listExerciseMuscles: (gymId) =>
      read((db) =>
        // Both scopes, exactly as `listMuscleGroups` does: a link between two shared rows
        // carries no gym at all, and dropping those would leave the whole seeded catalogue
        // looking unclassified.
        live(db.exerciseMuscles).filter((m) => m.gymId === null || m.gymId === gymId),
      ),

    listRecentExercises: (gymId, athleteId, limit = DEFAULT_RECENT_LIMIT) =>
      read((db) => {
        if (!gymOf(db, gymId)) return []
        const byId = new Map(db.exercises.map((e) => [e.id, e]))
        const mine = recentFor(db, athleteId, limit, byId)
        // A brand-new athlete has no history, and the first session with a client is exactly
        // when a coach is most distracted. The gym's own habits are a better guess than an
        // empty list — and far better than making them search.
        return mine.length > 0 ? mine : mostLoggedInGym(db, limit, byId)
      }),

    getLastPerformance: (gymId, athleteId, exerciseId, excludeSessionId, equipment) =>
      read((db): LastPerformance | null => {
        if (!gymOf(db, gymId)) return null
        return lastPerformanceOf(
          {
            sessions: live(db.sessions),
            blocks: live(db.blocks),
            sets: live(db.sets),
            exercises: db.exercises,
            // Passed so the answer carries a name: "80×8 · 12 Αυγ · Μαρία". A coaching number
            // without its author is worse than none, because someone loads a bar with it.
            memberships: db.memberships,
          },
          athleteId,
          exerciseId,
          excludeSessionId ?? null,
          equipment ?? null,
        )
      }),

    listAppointments: (gymId, from, to) =>
      read((db) =>
        gymOf(db, gymId)
          ? live(db.appointments)
              .filter((a) => a.date >= from && a.date <= to)
              .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
          : [],
      ),

    // -----------------------------------------------------------------------
    // Writes
    // -----------------------------------------------------------------------

    createSession: (gymId, input: NewSessionInput) =>
      write(gymId, (db, at) => {
        if (!live(db.athletes).some((a) => a.id === input.athleteId)) return false
        const startedAt = input.startedAt ?? at
        db.sessions.push({
          id: input.id,
          gymId,
          athleteId: input.athleteId,
          // Server-stamped on Supabase; here the demo identity is the only writer there is.
          loggedBy: acting,
          creditedTo: null,
          appointmentId: null,
          title: input.title ?? null,
          notes: null,
          status: 'active',
          startedAt,
          finishedAt: null,
          // The gym's day, not a UTC slice: a 01:00 session in Athens is still that evening's.
          localDate: localDateNow(db, new Date(startedAt)),
          createdAt: at,
          updatedAt: at,
          deletedAt: null,
          createdBy: acting,
        })
      }),

    updateSession: (gymId, sessionId, patch) =>
      write(gymId, (db, at) => {
        const session = live(db.sessions).find((s) => s.id === sessionId)
        if (!session) return false
        Object.assign(session, patch)
        touch(session, at)
      }),

    finishSession: (gymId, sessionId) =>
      write(gymId, (db, at) => {
        const session = live(db.sessions).find((s) => s.id === sessionId)
        if (!session) return false
        session.status = 'finished'
        session.finishedAt = at
        touch(session, at)
      }),

    deleteSession: (gymId, sessionId) =>
      write(gymId, (db, at) => {
        const session = live(db.sessions).find((s) => s.id === sessionId)
        if (!session) return false
        // Only the session is tombstoned. Its blocks and sets are reached through it, so undo
        // is one field back — cascading the delete would make the undo a multi-row replay
        // that can half-fail.
        session.deletedAt = at
        touch(session, at)
      }),

    restoreSession: (gymId, sessionId) =>
      write(gymId, (db, at) => {
        const session = db.sessions.find((s) => s.id === sessionId)
        if (!session) return false
        session.deletedAt = null
        touch(session, at)
      }),

    addBlock: (gymId, sessionId, blockId, exerciseId, position, extras) =>
      write(gymId, (db, at) => {
        if (!live(db.sessions).some((s) => s.id === sessionId)) return false
        db.blocks.push({
          id: blockId,
          gymId,
          sessionId,
          exerciseId,
          position,
          note: extras?.note ?? null,
          equipment: extras?.equipment ?? null,
          supersetId: extras?.supersetId ?? null,
          muscleGroupId: extras?.muscleGroupId ?? null,
          programItemId: extras?.programItemId ?? null,
          createdAt: at,
          updatedAt: at,
          deletedAt: null,
          createdBy: acting,
        })
      }),

    setBlockExercise: (gymId, blockId, exerciseId, equipment) =>
      write(gymId, (db, at) => {
        const block = live(db.blocks).find((b) => b.id === blockId)
        if (!block) return false
        block.exerciseId = exerciseId
        if (equipment !== undefined) block.equipment = equipment
        touch(block, at)
      }),

    updateBlock: (gymId, blockId, patch) =>
      write(gymId, (db, at) => {
        const block = live(db.blocks).find((b) => b.id === blockId)
        if (!block) return false
        if (patch.equipment !== undefined) block.equipment = patch.equipment
        if (patch.muscleGroupId !== undefined) block.muscleGroupId = patch.muscleGroupId
        if (patch.supersetId !== undefined) block.supersetId = patch.supersetId
        touch(block, at)
      }),

    // The demo's store is shaped by this build, so it always holds what 012–014 add.
    capabilities: async () => ALL_CAPS,

    deleteBlock: (gymId, blockId) =>
      write(gymId, (db, at) => {
        const block = live(db.blocks).find((b) => b.id === blockId)
        if (!block) return false
        block.deletedAt = at
        touch(block, at)
      }),

    addSet: (gymId, input: NewSetInput) =>
      write(gymId, (db, at) => {
        if (!live(db.blocks).some((b) => b.id === input.blockId)) return false
        db.sets.push({
          id: input.id,
          gymId,
          blockId: input.blockId,
          position: input.position,
          kind: input.kind,
          targetKg: null,
          targetReps: null,
          loadKg: input.loadKg ?? null,
          reps: input.reps ?? null,
          seconds: input.seconds ?? null,
          meters: input.meters ?? null,
          rpe: input.rpe ?? null,
          note: null,
          // Sessions are logged AFTER the fact, so a set that already carries numbers was
          // performed. Leaving `doneAt` null would zero it out of every total.
          doneAt: hasMeasurement(input) ? at : null,
          createdAt: at,
          updatedAt: at,
          deletedAt: null,
          createdBy: acting,
        })
      }),

    updateSet: (gymId, setId, patch) =>
      write(gymId, (db, at) => {
        const row = live(db.sets).find((s) => s.id === setId)
        if (!row) return false
        Object.assign(row, patch)
        if (row.doneAt === null && hasMeasurement(row)) row.doneAt = at
        touch(row, at)
      }),

    deleteSet: (gymId, setId) =>
      write(gymId, (db, at) => {
        const row = live(db.sets).find((s) => s.id === setId)
        if (!row) return false
        row.deletedAt = at
        touch(row, at)
      }),

    restoreSet: (gymId, setId) =>
      write(gymId, (db, at) => {
        const row = db.sets.find((s) => s.id === setId)
        if (!row) return false
        // Undo, not a new row: the set keeps its id, its position and its author.
        row.deletedAt = null
        touch(row, at)
      }),

    createAthlete: (gymId, athleteId, fullName) =>
      write(gymId, (db, at) => {
        const name = fullName.trim()
        if (name === '') return false
        db.athletes.push({
          id: athleteId,
          gymId,
          fullName: name,
          coachMembershipId: acting,
          planPhase: null,
          planFocus: null,
          birthDate: null,
          phone: null,
          email: null,
          createdAt: at,
          updatedAt: at,
          deletedAt: null,
          createdBy: acting,
        })
      }),

    updateAthlete: (gymId, athleteId, patch) =>
      write(gymId, (db, at) => {
        const athlete = live(db.athletes).find((a) => a.id === athleteId)
        if (!athlete) return false
        Object.assign(athlete, patch)
        touch(athlete, at)
      }),

    archiveAthlete: (gymId, athleteId) =>
      write(gymId, (db, at) => {
        const athlete = live(db.athletes).find((a) => a.id === athleteId)
        if (!athlete) return false
        athlete.deletedAt = at
        touch(athlete, at)
      }),

    createExercise: (gymId, input: NewExerciseInput) =>
      write(gymId, (db, at) => {
        const nameEl = input.nameEl?.trim() || null
        const nameEn = input.nameEn?.trim() || null
        if (!nameEl && !nameEn) return false
        // The server's `exercises_gym_el_uniq` / `_en_uniq`: one name per gym among LIVE
        // rows, archived and merged ones included. Refused here for the same reason the
        // Supabase repository refuses it before queueing — an exercise that only fails once
        // it syncs takes every set logged under it down with it.
        const taken = live(db.exercises).some(
          (e) =>
            e.gymId === gymId &&
            (sameName(e.nameEl, nameEl) || sameName(e.nameEn, nameEn)),
        )
        if (taken) return false
        db.exercises.push({
          id: input.id,
          // Non-null: this is the gym's own addition, not an edit to the shared catalogue.
          gymId,
          nameEl,
          nameEn,
          category: input.category,
          equipment: input.equipment,
          // What the server stores for the same input: the form never asks for a constraint.
          equipmentOptions: null,
          defaultSetKind: input.defaultSetKind ?? 'weight_reps',
          defaultRestS: 90,
          mergedIntoId: null,
          isArchived: false,
          createdAt: at,
          updatedAt: at,
          deletedAt: null,
          createdBy: acting,
        })
        // One write, not two. The trainer is mid-session; a second step to classify the
        // movement is a second chance to never classify it at all.
        for (const link of input.muscles ?? []) {
          db.exerciseMuscles.push({
            exerciseId: input.id,
            muscleGroupId: link.muscleGroupId,
            gymId,
            role: link.role,
            createdAt: at,
            updatedAt: at,
            deletedAt: null,
            createdBy: acting,
          })
        }
      }),

    setExerciseMuscles: (gymId, exerciseId, links: readonly ExerciseMuscleInput[]) =>
      write(gymId, (db, at) => {
        const exercise = live(db.exercises).find((e) => e.id === exerciseId)
        // The shared catalogue ships classified and no gym may rewrite it — the same refusal
        // archiveExercise makes, and the same one the RLS policies make on the server.
        if (!exercise || exercise.gymId !== gymId) return false

        const visible = new Set(
          live(db.muscleGroups)
            .filter((g) => g.gymId === null || g.gymId === gymId)
            .map((g) => g.id),
        )
        const wanted = new Map<Uuid, MuscleRole>()
        for (const link of links) {
          // A link to a group this gym cannot see would be invisible in the picker and
          // uncountable in the share — refused whole rather than half-applied.
          if (!visible.has(link.muscleGroupId)) return false
          wanted.set(link.muscleGroupId, link.role)
        }

        for (const row of db.exerciseMuscles.filter((m) => m.exerciseId === exerciseId)) {
          const role = wanted.get(row.muscleGroupId)
          if (role === undefined) {
            // Soft delete, never a splice. A hard delete is invisible to sync and the row
            // comes back on the next read.
            if (row.deletedAt === null) {
              row.deletedAt = at
              touch(row, at)
            }
            continue
          }
          // Re-filing a group that was removed earlier is an undelete: the primary key is
          // `(exercise, group)`, so a second row for the same pairing cannot exist.
          row.role = role
          row.deletedAt = null
          touch(row, at)
          wanted.delete(row.muscleGroupId)
        }

        for (const [muscleGroupId, role] of wanted) {
          db.exerciseMuscles.push({
            exerciseId,
            muscleGroupId,
            gymId,
            role,
            createdAt: at,
            updatedAt: at,
            deletedAt: null,
            createdBy: acting,
          })
        }
      }),

    createMuscleGroup: (gymId, input: NewMuscleGroupInput) =>
      write(gymId, (db, at) => {
        const nameEl = input.nameEl.trim()
        if (nameEl === '') return false
        const slug = normalizeText(input.slug ?? nameEl)
        if (slug === '') return false

        const visible = live(db.muscleGroups).filter((g) => g.gymId === null || g.gymId === gymId)
        // Refused against BOTH scopes, although the database's partial unique index only
        // covers the gym's own: a second "Στήθος" sitting beside the shared one is invisible
        // to that constraint, unfixable from the picker, and splits an athlete's chest work
        // across two rows. The caller's right move is to offer the group that already exists.
        if (visible.some((g) => normalizeText(g.slug) === slug)) return false

        db.muscleGroups.push({
          id: input.id,
          // Non-null: the gym's own group, not an edit to the shared taxonomy.
          gymId,
          slug,
          nameEl,
          nameEn: input.nameEn ?? null,
          region: input.region,
          // Appended, so a new group never displaces Στήθος from the top of the picker.
          position: input.position ?? Math.max(0, ...visible.map((g) => g.position)) + 1,
          createdAt: at,
          updatedAt: at,
          deletedAt: null,
          createdBy: acting,
        })
      }),

    archiveExercise: (gymId, exerciseId) =>
      write(gymId, (db, at) => {
        const exercise = live(db.exercises).find((e) => e.id === exerciseId)
        // Archived, never deleted: historical blocks point at this row and a tombstone would
        // leave three months of sessions naming an exercise nobody can resolve.
        if (!exercise || exercise.gymId === null) return false
        exercise.isArchived = true
        touch(exercise, at)
      }),

    unarchiveExercise: (gymId, exerciseId) =>
      write(gymId, (db, at) => {
        // Deliberately not filtered by `live`: an archived row is exactly what we are looking
        // for here, and the archive flag is the only thing this undoes.
        const exercise = db.exercises.find((e) => e.id === exerciseId && e.deletedAt === null)
        if (!exercise || exercise.gymId === null) return false
        exercise.isArchived = false
        touch(exercise, at)
      }),

    addNote: (gymId, noteId, athleteId, body, opts) =>
      write(gymId, (db, at) => {
        const text = body.trim()
        if (text === '') return false
        db.notes.push({
          id: noteId,
          gymId,
          athleteId,
          sessionId: opts?.sessionId ?? null,
          body: text,
          pinned: opts?.pinned ?? false,
          author: acting,
          createdAt: at,
          dismissedAt: null,
          dismissedBy: null,
        })
      }),

    setNotePinned: (gymId, noteId, pinned) =>
      write(gymId, (db) => {
        const note = db.notes.find((n) => n.id === noteId)
        if (!note) return false
        // `pinned` is the one mutable field on a note. `body` is append-only — a correction
        // is a new note — which is what keeps notes safe under last-write-wins.
        note.pinned = pinned
      }),

    dismissNote: (gymId, noteId) =>
      write(gymId, (db, at) => {
        const note = db.notes.find((n) => n.id === noteId)
        if (!note) return false
        note.dismissedAt = at
        note.dismissedBy = acting
      }),

    createAppointment: (gymId, input: NewAppointmentInput) =>
      write(gymId, (db, at) => {
        if (!live(db.athletes).some((a) => a.id === input.athleteId)) return false
        db.appointments.push({
          id: input.id,
          gymId,
          athleteId: input.athleteId,
          membershipId: input.membershipId,
          date: input.date,
          time: input.time,
          durationMin: input.durationMin ?? 60,
          type: input.type,
          notes: input.notes ?? null,
          status: 'scheduled',
          sessionId: null,
          createdAt: at,
          updatedAt: at,
          deletedAt: null,
          createdBy: acting,
        })
      }),

    updateAppointment: (gymId, appointmentId, patch) =>
      write(gymId, (db, at) => {
        const appointment = live(db.appointments).find((a) => a.id === appointmentId)
        if (!appointment) return false
        Object.assign(appointment, patch)
        touch(appointment, at)
      }),

    deleteAppointment: (gymId, appointmentId) =>
      write(gymId, (db, at) => {
        const appointment = live(db.appointments).find((a) => a.id === appointmentId)
        if (!appointment) return false
        appointment.deletedAt = at
        touch(appointment, at)
      }),

    updateGym: (gymId, patch) =>
      write(gymId, (db, at) => {
        Object.assign(db.gym, patch)
        touch(db.gym, at)
      }),

    inviteTrainer: (gymId, email, role: MemberRole) =>
      serialize(async (): Promise<{ state: WriteState; secret?: string }> => {
        const db = await load()
        if (db.gym.id !== gymId) return { state: 'failed' }
        const address = email.trim().toLowerCase()
        if (address === '') return { state: 'failed' }
        const at = now().toISOString()
        // Mirrors create_invite(): the secret exists exactly once, in this response, and is
        // never stored — so nothing here can hand it back a second time either.
        const secret = newId().replace(/-/g, '')
        const invite: Invite = {
          id: newId(),
          gymId,
          email: address,
          role,
          expiresAt: new Date(now().getTime() + 14 * 24 * 60 * 60_000).toISOString(),
          maxUses: 1,
          uses: 0,
          revokedAt: null,
          acceptedAt: null,
          acceptedBy: null,
          createdAt: at,
        }
        db.invites.push(invite)
        // Only the digest. `redeemInvite` below looks the invite up by it, which is the whole
        // of what the server's `token_hash` column does.
        db.inviteTokens = { ...(db.inviteTokens ?? {}), [digest(secret)]: invite.id }
        await save(db)
        return { state: 'saved', secret }
      }),

    /**
     * The joining half of the flow, with no server anywhere: it really does add a membership
     * to the seeded gym, so the whole invite loop is demonstrable on a phone in a gym with no
     * signal and no Supabase project.
     *
     * The order of the checks is `redeem_invite()`'s order, and it is load-bearing — see the
     * idempotency note below.
     */
    redeemInvite: (secret) =>
      serialize(async (): Promise<RedeemOutcome> => {
        const db = await load()
        const trimmed = secret.trim()
        if (trimmed === '') return { ok: false }

        const at = now().toISOString()
        const invite = db.invites.find((row) => row.id === db.inviteTokens?.[digest(trimmed)])
        // One answer for every failure: unknown secret, revoked, expired. Distinct ones would
        // make this an oracle that confirms which invite codes exist.
        //
        // Parsed rather than compared as strings: two ISO instants only sort lexicographically
        // while both are in UTC, and a stored row is not this module's to guarantee that about.
        if (
          !invite ||
          invite.revokedAt !== null ||
          Date.parse(invite.expiresAt) <= now().getTime()
        ) {
          return { ok: false }
        }
        // An open invite has no address to attach a membership to, and nothing here mints one.
        const email = (invite.email ?? '').trim().toLowerCase()
        if (email === '') return { ok: false }

        const existing = db.memberships.find((m) => m.email.toLowerCase() === email)

        // BEFORE the uses check, exactly as in SQL. The invite is single-use, so a second tap
        // — or a retry after a lost response — would otherwise be told that a redemption that
        // actually worked was invalid, leaving someone sitting on an account they believe
        // they do not have.
        if (
          existing &&
          existing.status === 'active' &&
          existing.userId !== null &&
          existing.deletedAt === null
        ) {
          return {
            ok: true,
            invite: {
              gymId: existing.gymId,
              membershipId: existing.id,
              role: existing.role,
              alreadyMember: true,
            },
          }
        }

        if (invite.uses >= invite.maxUses) return { ok: false }

        let member: Membership
        if (existing) {
          // Re-linking the row the owner created when they invited this address keeps every
          // session already credited to it attributed to the same person.
          existing.role = existing.status === 'invited' ? invite.role : existing.role
          existing.userId = existing.userId ?? newId()
          existing.status = 'active'
          existing.deletedAt = null
          member = touch(existing, at)
        } else {
          member = {
            id: newId(),
            gymId: db.gym.id,
            userId: newId(),
            displayName: nameFromEmail(email),
            email,
            role: invite.role,
            status: 'active',
            createdAt: at,
            updatedAt: at,
            deletedAt: null,
            createdBy: null,
          }
          db.memberships.push(member)
        }

        invite.uses += 1
        invite.acceptedAt = invite.acceptedAt ?? at
        invite.acceptedBy = invite.acceptedBy ?? member.id
        await save(db)
        return {
          ok: true,
          invite: {
            gymId: member.gymId,
            membershipId: member.id,
            role: member.role,
            alreadyMember: false,
          },
        }
      }),

    revokeInvite: (gymId, inviteId) =>
      write(gymId, (db, at) => {
        const invite = db.invites.find((i) => i.id === inviteId)
        if (!invite) return false
        invite.revokedAt = at
      }),

    // ---- athlete accounts — the same rules as 015, so the demo teaches the real flow ----

    createAthleteInvite: (gymId, athleteId, email) =>
      serialize(async (): Promise<{ state: WriteState; secret?: string }> => {
        const db = await load()
        if (db.gym.id !== gymId) return { state: 'failed' }
        const self = live(db.memberships).find((m) => m.id === acting)
        if (!self || self.role !== 'owner') return { state: 'failed' }
        if (!live(db.athletes).some((a) => a.id === athleteId)) return { state: 'failed' }
        const at = now().toISOString()
        const tokens = { ...(db.athleteInviteTokens ?? {}) }
        // One live link per athlete: a new one is how a link sent to the wrong chat is fixed.
        for (const pending of Object.values(tokens)) {
          if (pending.athleteId === athleteId && pending.acceptedAt === null) pending.revokedAt ??= at
        }
        const secret = newId().replace(/-/g, '')
        tokens[digest(secret)] = {
          athleteId,
          email: email?.trim().toLowerCase() || null,
          expiresAt: new Date(now().getTime() + 14 * 24 * 60 * 60_000).toISOString(),
          revokedAt: null,
          acceptedAt: null,
        }
        db.athleteInviteTokens = tokens
        await save(db)
        return { state: 'saved', secret }
      }),

    getExercisesByIds: (gymId, ids) =>
      read((db) => (gymOf(db, gymId) ? db.exercises.filter((e) => ids.includes(e.id)) : [])),

    getAthleteAccess: (gymId, athleteId) =>
      read((db) => {
        const link = gymOf(db, gymId) ? db.athleteLinks?.[athleteId] : undefined
        const pending = Object.values(db.athleteInviteTokens ?? {})
          .filter(
            (t) =>
              t.athleteId === athleteId &&
              t.revokedAt === null &&
              t.acceptedAt === null &&
              Date.parse(t.expiresAt) > now().getTime(),
          )
          .map((t) => t.expiresAt)
          .sort()
        return {
          linked: Boolean(link),
          linkedAt: link?.linkedAt ?? null,
          email: link?.email ?? null,
          pendingExpires: pending[pending.length - 1] ?? null,
        }
      }),

    revokeAthleteAccess: (gymId, athleteId) =>
      write(gymId, (db, at) => {
        const self = live(db.memberships).find((m) => m.id === acting)
        if (!self || self.role !== 'owner') return false
        const links = { ...(db.athleteLinks ?? {}) }
        delete links[athleteId]
        db.athleteLinks = links
        for (const pending of Object.values(db.athleteInviteTokens ?? {})) {
          if (pending.athleteId === athleteId && pending.acceptedAt === null) pending.revokedAt ??= at
        }
      }),

    getMyAthlete: () =>
      read((db): AthleteIdentity | null => {
        const athlete = live(db.athletes).find((a) => a.id === (db.portalAthleteId ?? DEFAULT_PORTAL_ATHLETE))
        return athlete
          ? { gymId: db.gym.id, gymName: db.gym.name, athleteId: athlete.id, fullName: athlete.fullName }
          : null
      }),

    getAthletePortal: () =>
      read((db): AthletePortal | null => portalOf(db, db.portalAthleteId ?? DEFAULT_PORTAL_ATHLETE)),

    // As my_athlete_program() (016): names and targets, never the owner's remarks.
    getMyProgram: () =>
      read((db): PortalProgram | null => {
        const athleteId = db.portalAthleteId ?? DEFAULT_PORTAL_ATHLETE
        const assignment = assignmentOf(db, athleteId)
        const program = assignment ? live(db.programs ?? []).find((p) => p.id === assignment.programId) : undefined
        if (!assignment || !program) return null
        const exercises = new Map(db.exercises.map((e) => [e.id, e]))
        const last = athleteSessionsDesc(db, athleteId).find(
          (s) => s.athleteProgramId === assignment.id && s.programStep !== null && s.programStep !== undefined,
        )
        return {
          id: program.id,
          name: program.name,
          sequence: [...assignment.sequence],
          lastStep: last?.programStep ?? null,
          days: live(db.programDays ?? [])
            .filter((d) => d.programId === program.id)
            .sort(byPosition)
            .map((d) => ({
              id: d.id,
              position: d.position,
              name: d.name,
              items: live(db.programItems ?? [])
                .filter((i) => i.dayId === d.id)
                .sort(byPosition)
                .map((i) => ({
                  id: i.id,
                  position: i.position,
                  exerciseId: i.exerciseId,
                  nameEn: exercises.get(i.exerciseId)?.nameEn ?? null,
                  nameEl: exercises.get(i.exerciseId)?.nameEl ?? null,
                  equipment: i.equipment,
                  sets: i.sets,
                  reps: i.reps,
                  loadKg: i.loadKg,
                  seconds: i.seconds,
                })),
            })),
        }
      }),

    redeemAthleteInvite: (secret) =>
      serialize(async (): Promise<AthleteRedeemOutcome> => {
        const db = await load()
        const pending = db.athleteInviteTokens?.[digest(secret.trim())]
        if (
          !pending ||
          pending.revokedAt !== null ||
          pending.acceptedAt !== null ||
          Date.parse(pending.expiresAt) <= now().getTime() ||
          !live(db.athletes).some((a) => a.id === pending.athleteId)
        ) {
          return { ok: false }
        }
        const at = now().toISOString()
        pending.acceptedAt = at
        db.athleteLinks = {
          ...(db.athleteLinks ?? {}),
          [pending.athleteId]: { linkedAt: at, email: pending.email ?? 'demo@athlete.local' },
        }
        db.portalAthleteId = pending.athleteId
        await save(db)
        return { ok: true, gymId: db.gym.id, athleteId: pending.athleteId }
      }),

    updateMember: (gymId, membershipId, patch) =>
      write(gymId, (db, at) => {
        const member = live(db.memberships).find((m) => m.id === membershipId)
        if (!member) return false

        // Promoting someone to owner IS the transfer, and it cannot be two client calls.
        // The schema allows AT MOST one active owner, so promoting the successor first is
        // refused, and stepping down first is refused as leaving the gym ownerless — which
        // is why the server does both halves inside `transfer_ownership()`. Mirrored here:
        // a client that died between two calls would leave a gym nobody can administer.
        if (patch.role === 'owner' && member.role !== 'owner') {
          const self = live(db.memberships).find((m) => m.id === acting)
          if (!self || self.role !== 'owner' || self.status !== 'active') return false
          // A membership with no linked account cannot sign in, so handing it the gym is the
          // same as having no owner at all.
          if (member.status !== 'active' || member.userId === null) return false
          self.role = 'trainer'
          touch(self, at)
          Object.assign(member, patch)
          touch(member, at)
          return
        }

        // A gym with no owner cannot be administered by anyone, ever again.
        const owners = live(db.memberships).filter((m) => m.role === 'owner' && m.status === 'active')
        const losingLastOwner =
          member.role === 'owner' &&
          owners.length === 1 &&
          (patch.role === 'trainer' || (patch.status !== undefined && patch.status !== 'active'))
        if (losingLastOwner) return false
        Object.assign(member, patch)
        touch(member, at)
      }),

    exportGym: (gymId) =>
      read((db) =>
        JSON.stringify(
          db.gym.id === gymId
            ? {
                exportedAt: now().toISOString(),
                gym: db.gym,
                memberships: db.memberships,
                athletes: db.athletes,
                // The gym's own exercises only: the shared catalogue is not this gym's data.
                exercises: db.exercises.filter((e) => e.gymId === gymId),
                muscleGroups: db.muscleGroups.filter((g) => g.gymId === gymId),
                exerciseMuscles: db.exerciseMuscles.filter((m) => m.gymId === gymId),
                sessions: db.sessions,
                blocks: db.blocks,
                sets: db.sets,
                notes: db.notes,
                appointments: db.appointments,
              }
            : {},
          null,
          2,
        ),
      ),

    resetDemoData: () =>
      serialize(async () => {
        await save({ v: DB_VERSION, ...makeSeed() })
      }),
  }

  return repo
}

// ---------------------------------------------------------------------------
// Recent exercises
// ---------------------------------------------------------------------------

function recentFor(
  db: LocalDb,
  athleteId: Uuid,
  limit: number,
  byId: Map<Uuid, Exercise>,
): RecentExercise[] {
  const seen = new Map<Uuid, { lastUsed: LocalDate; sessions: Set<Uuid> }>()
  const liveBlocks = live(db.blocks)

  // Newest session first, so insertion order IS recency order and no second sort can
  // disagree with it.
  for (const session of live(db.sessions)
    .filter((s) => s.athleteId === athleteId)
    .sort((a, b) => compareSessions(b, a))) {
    for (const block of liveBlocks.filter((b) => b.sessionId === session.id)) {
      const entry = seen.get(block.exerciseId)
      if (entry) entry.sessions.add(session.id)
      // One block per session counted once: a superset that repeats an exercise twice in one
      // session is not twice the habit.
      else seen.set(block.exerciseId, { lastUsed: session.localDate, sessions: new Set([session.id]) })
    }
  }

  const rows: RecentExercise[] = []
  for (const [exerciseId, entry] of seen) {
    const exercise = byId.get(exerciseId)
    if (!exercise || exercise.deletedAt !== null) continue
    rows.push({ exercise, lastUsed: entry.lastUsed, timesUsed: entry.sessions.size })
    if (rows.length === limit) break
  }
  return rows
}

function mostLoggedInGym(db: LocalDb, limit: number, byId: Map<Uuid, Exercise>): RecentExercise[] {
  const tally = new Map<Uuid, { lastUsed: LocalDate; sessions: Set<Uuid> }>()
  const sessionById = new Map(live(db.sessions).map((s) => [s.id, s]))

  for (const block of live(db.blocks)) {
    const session = sessionById.get(block.sessionId)
    if (!session) continue
    const entry = tally.get(block.exerciseId)
    if (!entry) {
      tally.set(block.exerciseId, { lastUsed: session.localDate, sessions: new Set([session.id]) })
      continue
    }
    entry.sessions.add(session.id)
    if (session.localDate > entry.lastUsed) entry.lastUsed = session.localDate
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
      if (!exercise || exercise.deletedAt !== null) return []
      return [{ exercise, lastUsed: entry.lastUsed, timesUsed: entry.sessions.size }]
    })
    .slice(0, limit)
}

// ---------------------------------------------------------------------------
// The briefing's last-session summary
// ---------------------------------------------------------------------------

/**
 * "Πιέσεις Στήθους · 72,5×5" — the top set of each of a session's first few blocks.
 *
 * Rendered in Greek because Greek is the default locale, and assembled here rather than in a
 * screen so both repositories produce the identical briefing. It is never shown without the
 * session's date and author: the Briefing Card puts "12 Αυγ · Μαρία" on the same card, which
 * is the whole contract around a coaching number.
 *
 * Exported because `supabaseRepo` builds the same three lines from its own rows.
 */
export function briefingTopLines(
  blocks: readonly Block[],
  sets: readonly WorkoutSet[],
  exercises: readonly Exercise[],
  limit: number = BRIEFING_TOP_LINES,
): string[] {
  const byId = new Map(exercises.map((e) => [e.id, e]))
  const lines: string[] = []

  for (const block of [...blocks].sort(byPosition)) {
    const performed = sets.filter((s) => s.blockId === block.id)
    if (performed.length === 0) continue
    const name = exerciseName(byId.get(block.exerciseId))
    if (!name) continue

    const kind = performed[0].kind
    let top = performed[0]
    for (const candidate of performed) if (scoreOf(candidate) > scoreOf(top)) top = candidate
    lines.push(`${name} · ${formatSet(top, kind, 'el')}`)
    if (lines.length === limit) break
  }

  return lines
}

/** A single comparable magnitude per set, so "the top one" means something for every kind. */
function scoreOf(set: WorkoutSet): number {
  return set.loadKg ?? set.meters ?? set.seconds ?? set.reps ?? 0
}

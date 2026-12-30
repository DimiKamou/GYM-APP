/**
 * The Log screen's data, and the only mutations in the app that are typed one digit at a time.
 *
 * Two properties matter here and nowhere else:
 *
 *  - **Optimistic, always.** A coach adds a set between two working sets, standing at the
 *    rack. If the row does not appear until a round-trip finishes, they add it twice. The
 *    cached `SessionTree` is patched first and rolled back only if the write actually fails.
 *  - **Narrow invalidation.** Adding a set invalidates that session's tree and the "last time"
 *    hint for that one exercise. It does not touch the roster, the athlete's note list or the
 *    progress data — refetching those on every keypad press is how a phone on gym wifi ends
 *    up slower than the paper sheet it replaced.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'

import { useAuth, useGymId } from '@/auth/useAuth'
import { keys } from '@/data/keys'
import { useRepo } from '@/data/repo/useRepo'
import type { BlockExtras, NewSessionInput, NewSetInput, ProgressData, WriteState } from '@/data/repo/types'
import type { Block, Equipment, LastPerformance, Session, SessionTree, Uuid, WorkoutSet } from '@/domain/types'

const NONE = 'none'

/** `(position, id)` — two offline inserts can mint the same position. */
function byPosition(a: { position: number; id: Uuid }, b: { position: number; id: Uuid }): number {
  return a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** Applies an optimistic edit to the cached tree and hands back the rollback. */
async function patchTree(
  client: QueryClient,
  gymId: Uuid,
  sessionId: Uuid,
  edit: (tree: SessionTree) => SessionTree,
): Promise<{ key: readonly unknown[]; previous: SessionTree | null | undefined }> {
  const key = keys.sessionTree(gymId, sessionId)
  // Cancelled first: an in-flight refetch that resolves after our patch would overwrite it
  // with the pre-edit server state and the set would visibly vanish.
  await client.cancelQueries({ queryKey: key })
  const previous = client.getQueryData<SessionTree | null>(key)
  if (previous) client.setQueryData<SessionTree>(key, edit(previous))
  return { key, previous }
}

const TREE_WRITE = ['session-tree-write'] as const

/**
 * Refetch the tree once the LAST of its writes has settled. A refetch started while another is
 * still on its way answers without it, and the row the coach just typed blinks off the screen.
 */
function invalidateTree(client: QueryClient, gymId: Uuid, sessionId: Uuid): void {
  const writing = client.isMutating({
    mutationKey: TREE_WRITE,
    predicate: (m) => (m.state.variables as { sessionId?: Uuid } | undefined)?.sessionId === sessionId,
  })
  // The one settling right now is still counted.
  if (writing <= 1) void client.invalidateQueries({ queryKey: keys.sessionTree(gymId, sessionId) })
}

interface TreeContext {
  key: readonly unknown[]
  previous: SessionTree | null | undefined
}

function rollback(client: QueryClient, context: TreeContext | undefined): void {
  if (context?.previous !== undefined) client.setQueryData(context.key, context.previous)
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export function useSessionTree(sessionId: Uuid | undefined): UseQueryResult<SessionTree | null> {
  const gymId = useGymId()
  const repo = useRepo()
  return useQuery({
    queryKey: keys.sessionTree(gymId, sessionId ?? NONE),
    queryFn: () => repo.getSessionTree(gymId, sessionId as Uuid),
    enabled: sessionId !== undefined,
  })
}

export function useAthleteSessions(athleteId: Uuid | undefined): UseQueryResult<Session[]> {
  const gymId = useGymId()
  const repo = useRepo()
  return useQuery({
    queryKey: keys.athleteSessions(gymId, athleteId ?? NONE),
    queryFn: () => repo.listAthleteSessions(gymId, athleteId as Uuid),
    enabled: athleteId !== undefined,
  })
}

export function useProgressData(athleteId: Uuid | undefined): UseQueryResult<ProgressData> {
  const gymId = useGymId()
  const repo = useRepo()
  return useQuery({
    queryKey: keys.athleteProgress(gymId, athleteId ?? NONE),
    queryFn: () => repo.getProgressData(gymId, athleteId as Uuid),
    enabled: athleteId !== undefined,
  })
}

/**
 * "80×8 · 12 Αυγ · Μαρία" — never rendered without the date and the author it comes with.
 *
 * The key is per athlete AND exercise, as the factory defines it; `excludeSessionId` is not
 * part of it because exactly one session is open at a time, and adding it would mint a second
 * cache entry for the same question every time the coach reopened the log. The block's own
 * implement IS part of it: a barbell block and a dumbbell block of the same movement in one
 * session are two different questions with two different answers.
 */
export function useLastPerformance(
  athleteId: Uuid | undefined,
  exerciseId: Uuid | undefined,
  excludeSessionId?: Uuid,
  equipment: Equipment | null = null,
): UseQueryResult<LastPerformance | null> {
  const gymId = useGymId()
  const repo = useRepo()
  return useQuery({
    queryKey: keys.lastPerformance(gymId, athleteId ?? NONE, exerciseId ?? NONE, equipment),
    queryFn: () =>
      repo.getLastPerformance(gymId, athleteId as Uuid, exerciseId as Uuid, excludeSessionId, equipment),
    enabled: athleteId !== undefined && exerciseId !== undefined,
  })
}

// ---------------------------------------------------------------------------
// Session-level writes
// ---------------------------------------------------------------------------

export type CreateSessionVars = NewSessionInput

export function useCreateSession(): UseMutationResult<WriteState, Error, CreateSessionVars> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  const { membership } = useAuth()
  return useMutation({
    mutationFn: (vars: CreateSessionVars) => repo.createSession(gymId, vars),
    onSuccess(state, vars) {
      // No signal: the server cannot be asked for the workout it has not heard of, and the log
      // would open on a spinner until the phone finds a network.
      if (state === 'queued') {
        client.setQueryData<SessionTree>(
          keys.sessionTree(gymId, vars.id),
          draftSession(gymId, membership?.id ?? '', vars),
        )
        void client.invalidateQueries({ queryKey: keys.sessionTree(gymId, vars.id) })
      }
      void client.invalidateQueries({ queryKey: keys.athleteSessions(gymId, vars.athleteId) })
      void client.invalidateQueries({ queryKey: keys.briefing(gymId, vars.athleteId) })
      void client.invalidateQueries({ queryKey: keys.athleteProgress(gymId, vars.athleteId) })
    },
  })
}

function draftSession(gymId: Uuid, author: Uuid, vars: CreateSessionVars): SessionTree {
  const now = new Date()
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0'))
  const at = now.toISOString()
  return {
    id: vars.id,
    gymId,
    athleteId: vars.athleteId,
    loggedBy: author,
    creditedTo: null,
    appointmentId: null,
    title: vars.title ?? null,
    notes: null,
    status: 'active',
    startedAt: vars.startedAt ?? at,
    finishedAt: null,
    localDate: day.join('-'),
    createdAt: at,
    updatedAt: at,
    deletedAt: null,
    createdBy: author,
    blocks: [],
  }
}

export interface UpdateSessionVars {
  sessionId: Uuid
  athleteId: Uuid
  patch: Partial<Pick<Session, 'title' | 'notes' | 'creditedTo' | 'localDate' | 'startedAt' | 'finishedAt' | 'athleteProgramId' | 'programStep'>>
}

export function useUpdateSession(): UseMutationResult<WriteState, Error, UpdateSessionVars> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: UpdateSessionVars) => repo.updateSession(gymId, vars.sessionId, vars.patch),
    onMutate: (vars) =>
      patchTree(client, gymId, vars.sessionId, (tree) => ({ ...tree, ...vars.patch })),
    onError: (_error, _vars, context) => rollback(client, context),
    onSettled(_state, _error, vars) {
      invalidateTree(client, gymId, vars.sessionId)
      // Re-crediting a session changes whose name is on it, which is the briefing's whole job.
      void client.invalidateQueries({ queryKey: keys.athleteSessions(gymId, vars.athleteId) })
      void client.invalidateQueries({ queryKey: keys.briefing(gymId, vars.athleteId) })
      // The past workouts and their calendar are drawn from this payload: day, title and name.
      void client.invalidateQueries({ queryKey: keys.athleteProgress(gymId, vars.athleteId) })
    },
  })
}

export interface SessionRef {
  sessionId: Uuid
  athleteId: Uuid
}

export function useFinishSession(): UseMutationResult<WriteState, Error, SessionRef> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: SessionRef) => repo.finishSession(gymId, vars.sessionId),
    onMutate: (vars) =>
      patchTree(client, gymId, vars.sessionId, (tree) => ({
        ...tree,
        status: 'finished',
        finishedAt: new Date().toISOString(),
      })),
    onError: (_error, _vars, context) => rollback(client, context),
    onSettled(_state, _error, vars) {
      invalidateTree(client, gymId, vars.sessionId)
      void client.invalidateQueries({ queryKey: keys.athleteSessions(gymId, vars.athleteId) })
      void client.invalidateQueries({ queryKey: keys.briefing(gymId, vars.athleteId) })
    },
  })
}

/** Taken out of the lists by the delete, so the undo can put it back before any round trip. */
const removedSessions = new Map<Uuid, Session>()

/** The workout leaves, or returns to, every list on this phone at once — offline included. */
async function patchSessionLists(
  client: QueryClient,
  gymId: Uuid,
  athleteId: Uuid,
  edit: (sessions: Session[]) => Session[],
): Promise<void> {
  const list = keys.athleteSessions(gymId, athleteId)
  const progress = keys.athleteProgress(gymId, athleteId)
  await Promise.all([client.cancelQueries({ queryKey: list }), client.cancelQueries({ queryKey: progress })])
  client.setQueryData<Session[]>(list, (sessions) => sessions && edit(sessions))
  client.setQueryData<ProgressData>(progress, (data) => data && { ...data, sessions: edit(data.sessions) })
}

function invalidateAfterSessionRemoval(client: QueryClient, gymId: Uuid, { sessionId, athleteId }: SessionRef): void {
  invalidateTree(client, gymId, sessionId)
  // Everything read about this athlete: the lists, the briefing, «Τελευταία φορά» on every exercise.
  void client.invalidateQueries({ queryKey: keys.athlete(gymId, athleteId) })
  // The programme's next day is the step after the last workout still standing.
  void client.invalidateQueries({ queryKey: keys.assignment(gymId, athleteId) })
}

function useSessionRemoval(
  write: (repo: ReturnType<typeof useRepo>, gymId: Uuid, sessionId: Uuid) => Promise<WriteState>,
  edit: (sessionId: Uuid, sessions: Session[]) => Session[],
): UseMutationResult<WriteState, Error, SessionRef> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: SessionRef) => write(repo, gymId, vars.sessionId),
    onMutate: (vars) => patchSessionLists(client, gymId, vars.athleteId, (sessions) => edit(vars.sessionId, sessions)),
    // A refused write is undone by the refetch: the server still has the workout as it was.
    onSettled: (_state, _error, vars) => invalidateAfterSessionRemoval(client, gymId, vars),
  })
}

export function useDeleteSession(): UseMutationResult<WriteState, Error, SessionRef> {
  return useSessionRemoval(
    (repo, gymId, sessionId) => repo.deleteSession(gymId, sessionId),
    (sessionId, sessions) => {
      const gone = sessions.find((s) => s.id === sessionId)
      if (gone) removedSessions.set(sessionId, gone)
      return sessions.filter((s) => s.id !== sessionId)
    },
  )
}

export function useRestoreSession(): UseMutationResult<WriteState, Error, SessionRef> {
  return useSessionRemoval(
    (repo, gymId, sessionId) => repo.restoreSession(gymId, sessionId),
    (sessionId, sessions) => {
      const back = removedSessions.get(sessionId)
      return back && !sessions.some((s) => s.id === sessionId) ? [back, ...sessions] : sessions
    },
  )
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export interface AddBlockVars extends BlockExtras {
  sessionId: Uuid
  blockId: Uuid
  exerciseId: Uuid
  position: number
}

export function useAddBlock(): UseMutationResult<WriteState, Error, AddBlockVars> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: AddBlockVars) =>
      repo.addBlock(gymId, vars.sessionId, vars.blockId, vars.exerciseId, vars.position, {
        equipment: vars.equipment,
        note: vars.note,
        supersetId: vars.supersetId,
        muscleGroupId: vars.muscleGroupId,
        programItemId: vars.programItemId,
      }),
    onMutate: (vars) =>
      patchTree(client, gymId, vars.sessionId, (tree) => ({
        ...tree,
        blocks: [...tree.blocks, draftBlock(gymId, vars)].sort(byPosition),
      })),
    onError: (_error, _vars, context) => rollback(client, context),
    onSettled(_state, _error, vars) {
      invalidateTree(client, gymId, vars.sessionId)
    },
  })
}

function draftBlock(gymId: Uuid, vars: AddBlockVars): SessionTree['blocks'][number] {
  const at = new Date().toISOString()
  return {
    id: vars.blockId,
    gymId,
    sessionId: vars.sessionId,
    exerciseId: vars.exerciseId,
    position: vars.position,
    note: vars.note ?? null,
    equipment: vars.equipment ?? null,
    supersetId: vars.supersetId ?? null,
    muscleGroupId: vars.muscleGroupId ?? null,
    programItemId: vars.programItemId ?? null,
    createdAt: at,
    updatedAt: at,
    deletedAt: null,
    createdBy: null,
    sets: [],
  }
}

/** One block of the cached tree, changed in place. */
function patchBlock(client: QueryClient, gymId: Uuid, vars: BlockRef, patch: Partial<Block>): Promise<TreeContext> {
  return patchTree(client, gymId, vars.sessionId, (tree) => ({
    ...tree,
    blocks: tree.blocks.map((block) => (block.id === vars.blockId ? { ...block, ...patch } : block)),
  }))
}

export interface BlockRef {
  sessionId: Uuid
  blockId: Uuid
}

/** The tool or the muscle group of a block, changed in place (012). */
export function useUpdateBlock(): UseMutationResult<
  WriteState,
  Error,
  BlockRef & { patch: Partial<Pick<Block, 'equipment' | 'muscleGroupId' | 'supersetId'>> }
> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: BlockRef & { patch: Partial<Pick<Block, 'equipment' | 'muscleGroupId' | 'supersetId'>> }) =>
      repo.updateBlock(gymId, vars.blockId, vars.patch),
    onMutate: (vars) => patchBlock(client, gymId, vars, vars.patch),
    onError: (_error, _vars, context) => rollback(client, context),
    onSettled(_state, _error, vars) {
      invalidateTree(client, gymId, vars.sessionId)
    },
  })
}

export function useSetBlockExercise(): UseMutationResult<
  WriteState,
  Error,
  BlockRef & { exerciseId: Uuid; equipment?: Equipment | null }
> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: BlockRef & { exerciseId: Uuid; equipment?: Equipment | null }) =>
      repo.setBlockExercise(gymId, vars.blockId, vars.exerciseId, vars.equipment),
    onMutate: (vars) =>
      patchBlock(client, gymId, vars, {
        exerciseId: vars.exerciseId,
        ...(vars.equipment === undefined ? {} : { equipment: vars.equipment }),
      }),
    onError: (_error, _vars, context) => rollback(client, context),
    onSettled(_state, _error, vars) {
      invalidateTree(client, gymId, vars.sessionId)
    },
  })
}

export function useDeleteBlock(): UseMutationResult<WriteState, Error, BlockRef> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: BlockRef) => repo.deleteBlock(gymId, vars.blockId),
    onMutate: (vars) =>
      patchTree(client, gymId, vars.sessionId, (tree) => ({
        ...tree,
        blocks: tree.blocks.filter((block) => block.id !== vars.blockId),
      })),
    onError: (_error, _vars, context) => rollback(client, context),
    onSettled(_state, _error, vars) {
      invalidateTree(client, gymId, vars.sessionId)
    },
  })
}

// ---------------------------------------------------------------------------
// Sets — the hot path
// ---------------------------------------------------------------------------

/**
 * A set write always names its session, athlete and exercise.
 *
 * Not because the repository needs them — it does not — but because the invalidation does:
 * without the exercise id the "last time" hint for that movement would either go stale or
 * force every hint on screen to refetch.
 */
export interface SetContext {
  sessionId: Uuid
  athleteId: Uuid
  exerciseId: Uuid
}

export type AddSetVars = NewSetInput & SetContext

function invalidateAfterSetWrite(client: QueryClient, gymId: Uuid, vars: SetContext): void {
  invalidateTree(client, gymId, vars.sessionId)
  void client.invalidateQueries({
    queryKey: keys.lastPerformance(gymId, vars.athleteId, vars.exerciseId),
  })
  // The athlete screen's set and volume totals are computed from the progress payload, so a
  // set written here left them stale — and the persisted cache carried that across a reload.
  // Invalidating only marks it stale: nothing refetches while the log screen is what is open.
  void client.invalidateQueries({ queryKey: keys.athleteProgress(gymId, vars.athleteId) })
  // Deliberately NOT the roster or the note list: a rep count does not change either.
}

export function useAddSet(): UseMutationResult<WriteState, Error, AddSetVars> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()

  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: AddSetVars) =>
      repo.addSet(gymId, {
        id: vars.id,
        blockId: vars.blockId,
        kind: vars.kind,
        position: vars.position,
        loadKg: vars.loadKg,
        reps: vars.reps,
        seconds: vars.seconds,
        meters: vars.meters,
        rpe: vars.rpe,
      }),
    onMutate: (vars) =>
      patchTree(client, gymId, vars.sessionId, (tree) => ({
        ...tree,
        blocks: tree.blocks.map((block) =>
          block.id === vars.blockId
            ? { ...block, sets: [...block.sets, draftSet(gymId, vars)].sort(byPosition) }
            : block,
        ),
      })),
    onError: (_error, _vars, context) => rollback(client, context),
    onSettled: (_state, _error, vars) => invalidateAfterSetWrite(client, gymId, vars),
  })
}

/**
 * The row the coach sees before the write lands. Its id is the real one — minted by the
 * caller, UUIDv7 — so the refetch that replaces it does not make the row jump.
 */
function draftSet(gymId: Uuid, vars: AddSetVars): WorkoutSet {
  const at = new Date().toISOString()
  return {
    id: vars.id,
    gymId,
    blockId: vars.blockId,
    position: vars.position,
    kind: vars.kind,
    targetKg: null,
    targetReps: null,
    loadKg: vars.loadKg ?? null,
    reps: vars.reps ?? null,
    seconds: vars.seconds ?? null,
    meters: vars.meters ?? null,
    rpe: vars.rpe ?? null,
    note: null,
    doneAt: at,
    createdAt: at,
    updatedAt: at,
    deletedAt: null,
    createdBy: null,
  }
}

export type SetPatch = Partial<
  Pick<WorkoutSet, 'loadKg' | 'reps' | 'seconds' | 'meters' | 'rpe' | 'note' | 'doneAt'>
>

export type UpdateSetVars = SetContext & { setId: Uuid; patch: SetPatch }

export function useUpdateSet(): UseMutationResult<WriteState, Error, UpdateSetVars> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: UpdateSetVars) => repo.updateSet(gymId, vars.setId, vars.patch),
    onMutate: (vars) =>
      patchTree(client, gymId, vars.sessionId, (tree) => ({
        ...tree,
        blocks: tree.blocks.map((block) => ({
          ...block,
          sets: block.sets.map((set) => (set.id === vars.setId ? { ...set, ...vars.patch } : set)),
        })),
      })),
    onError: (_error, _vars, context) => rollback(client, context),
    onSettled: (_state, _error, vars) => invalidateAfterSetWrite(client, gymId, vars),
  })
}

export type SetRef = SetContext & { setId: Uuid }

/** Sets deleted in this tab, so the undo can redraw one without a network to ask. */
const removedSets = new Map<Uuid, WorkoutSet>()

export function useDeleteSet(): UseMutationResult<WriteState, Error, SetRef> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: SetRef) => repo.deleteSet(gymId, vars.setId),
    onMutate: (vars) =>
      patchTree(client, gymId, vars.sessionId, (tree) => {
        const gone = tree.blocks.flatMap((block) => block.sets).find((set) => set.id === vars.setId)
        if (gone) removedSets.set(gone.id, gone)
        return {
          ...tree,
          blocks: tree.blocks.map((block) => ({
            ...block,
            sets: block.sets.filter((set) => set.id !== vars.setId),
          })),
        }
      }),
    onError: (_error, _vars, context) => rollback(client, context),
    onSettled: (_state, _error, vars) => invalidateAfterSetWrite(client, gymId, vars),
  })
}

/** The other half of the undo toast. Restores the row in place, id and author intact. */
export function useRestoreSet(): UseMutationResult<WriteState, Error, SetRef> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationKey: TREE_WRITE,
    mutationFn: (vars: SetRef) => repo.restoreSet(gymId, vars.setId),
    onMutate: (vars) =>
      patchTree(client, gymId, vars.sessionId, (tree) => {
        const back = removedSets.get(vars.setId)
        if (!back) return tree
        return {
          ...tree,
          blocks: tree.blocks.map((block) =>
            block.id === back.blockId && !block.sets.some((set) => set.id === back.id)
              ? { ...block, sets: [...block.sets, back].sort(byPosition) }
              : block,
          ),
        }
      }),
    onError: (_error, _vars, context) => rollback(client, context),
    onSettled: (_state, _error, vars) => invalidateAfterSetWrite(client, gymId, vars),
  })
}

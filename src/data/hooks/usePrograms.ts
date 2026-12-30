/**
 * Programmes (013) and share links (013/014). Online-only writes, like the team's: a programme
 * handed to an athlete is an owner's decision made with a signal, not an op replayed later.
 *
 * Everything here waits on `useCapabilities()`: until the owner has pasted 013 the tables do
 * not exist, and the screens offer nothing rather than an error.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'

import { useGymId } from '@/auth/useAuth'
import { keys } from '@/data/keys'
import { useRepo } from '@/data/repo/useRepo'
import {
  programStoreOf,
  shareStoreOf,
  type NewProgramItemInput,
  type ProgramDayTree,
  type ProgramTree,
  type SchemaCaps,
  type SharedProgress,
  type SharePeriod,
  type WriteState,
} from '@/data/repo/types'
import { newId } from '@/data/ids'
import { itemsFromWorkout, nextProgramStep, programDayChoices, programsFor, stepForDay, type ProgramDayChoice } from '@/domain/recap'
import type { AthleteProgram, AthleteShare, Block, LocalDate, ProgramItem, Uuid, WorkoutSet } from '@/domain/types'

const NONE: SchemaCaps = { blockGroups: false, programs: false, sharePeriods: false }

export function useCapabilities(): SchemaCaps {
  const gymId = useGymId()
  const repo = useRepo()
  const query = useQuery({
    queryKey: keys.capabilities(gymId),
    queryFn: () => repo.capabilities(gymId),
    staleTime: 60_000,
  })
  return query.data ?? NONE
}

export function usePrograms(): UseQueryResult<ProgramTree[]> {
  const gymId = useGymId()
  const repo = useRepo()
  const caps = useCapabilities()
  const store = programStoreOf(repo)
  return useQuery({
    queryKey: keys.programs(gymId),
    queryFn: () => (store ? store.list(gymId) : Promise.resolve([])),
    enabled: caps.programs && store !== null,
  })
}

export interface NextDay {
  assignment: AthleteProgram
  program: ProgramTree
  /** Index into `assignment.sequence`. */
  step: number
  day: ProgramDayTree
}

export function useAssignment(athleteId: Uuid | undefined): UseQueryResult<AthleteProgram | null> {
  const gymId = useGymId()
  const repo = useRepo()
  const caps = useCapabilities()
  const store = programStoreOf(repo)
  return useQuery({
    queryKey: keys.assignment(gymId, athleteId ?? 'none'),
    queryFn: () => (store && athleteId ? store.assignment(gymId, athleteId) : Promise.resolve(null)),
    enabled: caps.programs && store !== null && athleteId !== undefined,
  })
}

/** The day a new workout for this athlete would offer, or null when they follow nothing. */
export function useNextProgramDay(athleteId: Uuid | undefined): NextDay | null {
  const gymId = useGymId()
  const repo = useRepo()
  const store = programStoreOf(repo)
  const programs = usePrograms()
  const assignment = useAssignment(athleteId)
  const last = useQuery({
    queryKey: [...keys.assignment(gymId, athleteId ?? 'none'), 'last-step', assignment.data?.id ?? 'none'] as const,
    queryFn: () =>
      store && athleteId && assignment.data ? store.lastStep(gymId, athleteId, assignment.data.id) : Promise.resolve(null),
    enabled: Boolean(store && athleteId && assignment.data),
  })
  const row = assignment.data
  const program = row ? programs.data?.find((p) => p.id === row.programId) : undefined
  if (!row || !program || last.isPending) return null
  const step = nextProgramStep(row.sequence, last.data ?? null)
  const day = program.days.find((d) => d.position === row.sequence[step])
  return day ? { assignment: row, program, step, day } : null
}

/** Every programme day an empty workout for this athlete can start from, the next one marked. */
export function useProgramChoices(athleteId: Uuid | undefined): ProgramDayChoice<ProgramTree>[] {
  const programs = usePrograms()
  const assignment = useAssignment(athleteId)
  const next = useNextProgramDay(athleteId)
  if (!athleteId || !programs.data || assignment.isPending) return []
  return programDayChoices(programsFor(programs.data, athleteId), assignment.data ?? null, next?.step ?? -1)
}

export function useProgramItems(ids: readonly Uuid[]): UseQueryResult<ProgramItem[]> {
  const gymId = useGymId()
  const repo = useRepo()
  const store = programStoreOf(repo)
  const sorted = [...ids].sort()
  return useQuery({
    queryKey: keys.programItems(gymId, sorted.join(',')),
    queryFn: () => (store ? store.itemsByIds(gymId, sorted) : Promise.resolve([])),
    enabled: store !== null && sorted.length > 0,
    staleTime: 5 * 60_000,
  })
}

type ProgramAction =
  | { kind: 'create'; athleteId: Uuid | null; name: string; copyOf?: ProgramTree | null }
  | { kind: 'rename'; programId: Uuid; name: string }
  | { kind: 'addDay'; program: ProgramTree; name?: string }
  | { kind: 'addItem'; day: ProgramDayTree; input: NewProgramItemInput }
  | { kind: 'updateItem'; itemId: Uuid; patch: Partial<NewProgramItemInput> }
  | { kind: 'remove' | 'restore'; table: 'programs' | 'program_days' | 'program_items'; id: Uuid }
  | { kind: 'assign'; athleteId: Uuid; programId: Uuid; sequence: number[] }
  | { kind: 'unassign'; assignmentId: Uuid }

/** One mutation for every programme write: they all invalidate the same two trees. */
export function useProgramWrite(): UseMutationResult<WriteState, Error, ProgramAction> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (action: ProgramAction): Promise<WriteState> => {
      const store = programStoreOf(repo)
      if (!store) return 'failed'
      try {
        switch (action.kind) {
          case 'create':
            await store.createForAthlete(gymId, action.athleteId, action.name, action.copyOf)
            return 'saved'
          case 'rename':
            return store.rename(gymId, action.programId, action.name)
          case 'addDay':
            return store.addDay(gymId, action.program, action.name)
          case 'addItem':
            return store.addItem(gymId, action.day, action.input)
          case 'updateItem':
            return store.updateItem(gymId, action.itemId, action.patch)
          case 'remove':
            return store.remove(gymId, action.table, action.id)
          case 'restore':
            return store.restore(gymId, action.table, action.id)
          case 'assign':
            return store.assign(gymId, action.athleteId, action.programId, action.sequence)
          case 'unassign':
            return store.unassign(gymId, action.assignmentId)
        }
      } catch {
        return 'failed'
      }
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: keys.programs(gymId) })
    },
  })
}

// ---- a programme day straight into a workout, and a workout back into a programme ----

export interface StartDayVars {
  /** A general programme is passed with the athlete it is started for. */
  program: ProgramTree
  day: ProgramDayTree
  /** The gym's today, for "today's open workout". */
  today: LocalDate
  /** «Ημέρα 2 · Πόδια», for a workout that has no title yet. */
  title: string
}

/**
 * A programme day into its athlete's workout, without the trip through the athlete's sheet.
 *
 * Today's open workout of that athlete is filled rather than a second one started: two workouts
 * of one day split the day's sets in two. When this is the programme the athlete follows, the
 * workout counts as that day's step of the order, so the next one offers the day after.
 * Resolves to the workout's id. `_start_from_day` in streamlit/views/programs.py is the
 * same rule.
 */
export function useStartProgramDay(): UseMutationResult<Uuid, Error, StartDayVars> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ program, day, today, title }: StartDayVars): Promise<Uuid> => {
      const athleteId = program.athleteId
      if (!athleteId) throw new Error('no athlete')
      const store = programStoreOf(repo)
      const sessions = await repo.listAthleteSessions(gymId, athleteId)
      const open = sessions
        .filter((s) => s.deletedAt === null && s.status === 'active' && s.localDate === today)
        .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0]
      let sessionId = open?.id
      if (!sessionId) {
        sessionId = newId()
        const made = await repo.createSession(gymId, { id: sessionId, athleteId, title: null })
        if (made === 'failed') throw new Error('workout not started')
      }
      const tree = await repo.getSessionTree(gymId, sessionId)
      const start = Math.max(-1, ...(tree?.blocks ?? []).map((b) => b.position)) + 1
      // Together, not one by one: each waits for the server's answer, and the outbox sends them
      // in this order as one batch.
      const into = sessionId
      const written = await Promise.all(
        day.items.map((item, offset) =>
          repo.addBlock(gymId, into, newId(), item.exerciseId, start + offset, {
            equipment: item.equipment,
            muscleGroupId: item.muscleGroupId,
            programItemId: item.id,
          }),
        ),
      )
      if (written.includes('failed')) throw new Error('exercises not written')
      const assignment = store ? await store.assignment(gymId, athleteId) : null
      let step: number | null = null
      if (store && assignment && assignment.programId === program.id) {
        const last = await store.lastStep(gymId, athleteId, assignment.id)
        step = stepForDay(assignment.sequence, nextProgramStep(assignment.sequence, last), day.position)
      }
      await repo.updateSession(gymId, sessionId, {
        ...(tree?.title ? {} : { title }),
        ...(assignment && step !== null ? { athleteProgramId: assignment.id, programStep: step } : {}),
      })
      return sessionId
    },
    onSettled(id, _error, vars) {
      const athleteId = vars.program.athleteId ?? 'none'
      void client.invalidateQueries({ queryKey: keys.athleteSessions(gymId, athleteId) })
      void client.invalidateQueries({ queryKey: keys.briefing(gymId, athleteId) })
      void client.invalidateQueries({ queryKey: keys.assignment(gymId, athleteId) })
      // The workout may already be cached, open in a tab, without these exercises.
      if (id) void client.invalidateQueries({ queryKey: keys.sessionTree(gymId, id) })
    },
  })
}

export interface SaveWorkoutVars {
  athleteId: Uuid
  /** The workout's exercises with their sets: the open one's tree, or a past one's. */
  blocks: ReadonlyArray<Block & { sets: readonly WorkoutSet[] }>
  /** null: a new programme with this name. */
  programId: Uuid | null
  name: string
}

/**
 * «Ως πρόγραμμα», and «Ξεκίνα από» a past workout: it becomes a new day — of a new programme for
 * the athlete (put in use when they follow none), or the next day of one of theirs. Resolves to
 * the programme and the new day's position.
 */
export function useSaveWorkoutAsProgram(): UseMutationResult<{ programId: Uuid; position: number }, Error, SaveWorkoutVars> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ athleteId, blocks, programId, name }: SaveWorkoutVars) => {
      const store = programStoreOf(repo)
      if (!store) throw new Error('no programmes')
      let id = programId
      if (id === null) {
        // Created with an empty Ημέρα 1 — that is the day this workout fills.
        id = await store.createForAthlete(gymId, athleteId, name.trim())
      } else {
        const program = (await store.list(gymId)).find((p) => p.id === id)
        if (!program) throw new Error('no programme')
        if ((await store.addDay(gymId, program)) === 'failed') throw new Error('day not written')
      }
      const program = (await store.list(gymId)).find((p) => p.id === id)
      const day = program?.days.reduce<ProgramDayTree | null>((a, d) => (a === null || d.position > a.position ? d : a), null)
      if (!program || !day) throw new Error('no day')
      for (const item of itemsFromWorkout(blocks)) {
        if ((await store.addItem(gymId, day, item)) === 'failed') throw new Error('item not written')
      }
      return { programId: id, position: day.position }
    },
    onSettled(_result, _error, vars) {
      void client.invalidateQueries({ queryKey: keys.programs(gymId) })
      void client.invalidateQueries({ queryKey: keys.assignment(gymId, vars.athleteId) })
    },
  })
}

// ---- share links ----

export function useShare(athleteId: Uuid | undefined): UseQueryResult<AthleteShare | null> {
  const gymId = useGymId()
  const repo = useRepo()
  const caps = useCapabilities()
  const store = shareStoreOf(repo)
  return useQuery({
    queryKey: keys.share(gymId, athleteId ?? 'none'),
    queryFn: () => (store && athleteId ? store.active(gymId, athleteId) : Promise.resolve(null)),
    enabled: caps.programs && store !== null && athleteId !== undefined,
    staleTime: 0,
  })
}

type ShareAction =
  | { kind: 'create'; athleteId: Uuid; period: SharePeriod | null }
  | { kind: 'period'; athleteId: Uuid; token: Uuid; period: SharePeriod }
  | { kind: 'revoke'; athleteId: Uuid; token: Uuid }

export function useShareWrite(): UseMutationResult<WriteState, Error, ShareAction> {
  const gymId = useGymId()
  const repo = useRepo()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (action: ShareAction): Promise<WriteState> => {
      const store = shareStoreOf(repo)
      if (!store) return 'failed'
      if (action.kind === 'create') return (await store.create(gymId, action.athleteId, action.period)).state
      if (action.kind === 'period') return store.setPeriod(gymId, action.token, action.period)
      return store.revoke(gymId, action.token)
    },
    onSettled: (_state, _error, action) => {
      void client.invalidateQueries({ queryKey: keys.share(gymId, action.athleteId) })
    },
  })
}

/** The public page's one read. No gym: the token is the tenant. */
export function useSharedProgress(token: Uuid | null): UseQueryResult<SharedProgress | null> {
  const repo = useRepo()
  const store = shareStoreOf(repo)
  return useQuery({
    queryKey: keys.shared(token ?? 'none'),
    queryFn: () => (store && token ? store.fetch(token) : Promise.resolve(null)),
    enabled: store !== null && token !== null,
    retry: false,
  })
}

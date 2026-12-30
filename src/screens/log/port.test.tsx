import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { AuthContext, type AuthContextValue } from '@/auth/AuthProvider'
import type { OutboxStorage } from '@/data/outbox'
import { createLocalRepo } from '@/data/repo/local'
import { buildSeed, demoIdentity, SEED_IDS } from '@/data/repo/seed'
import { programStoreOf, shareStoreOf, type Repo } from '@/data/repo/types'
import { RepoProvider } from '@/data/repo/useRepo'
import { newId } from '@/data/ids'
import type { Uuid } from '@/domain/types'
import { i18n } from '@/i18n'
import { LogScreen } from '@/screens/LogScreen'
import { ProgramsScreen } from '@/screens/ProgramsScreen'
import { ToastProvider } from '@/ui'
import { ProgramCard } from '@/screens/athlete/ProgramCard'
import type { Athlete } from '@/domain/types'

/**
 * The Streamlit features ported to the React log (#26–#34), against the local repository:
 * a superset logged as one round, an old day loaded onto a new workout, a programme's next day
 * filling an empty one, and the rules the owner set for programmes and share links.
 */

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const TODAY = '2026-08-30'
const GYM = SEED_IDS.gym
const NIKOS = SEED_IDS.athletes.nikos

function memoryStorage(): OutboxStorage {
  const map = new Map<string, unknown>()
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return map.get(key) as T | undefined
    },
    async set(key: string, value: unknown): Promise<void> {
      map.set(key, value)
    },
    async del(key: string): Promise<void> {
      map.delete(key)
    },
  }
}

const identity = demoIdentity()
const auth: AuthContextValue = {
  status: 'ready',
  user: { id: identity.userId, email: identity.membership.email },
  membership: identity.membership,
  gym: identity.gym,
  athlete: null,
  missingEnv: [],
  resolvedOffline: false,
  isDemo: true,
  oauthProviders: [],
  error: null,
  signInWithOtp: async () => {},
  verifyOtp: async () => {},
  signInWithPassword: async () => {},
  signUpWithPassword: async () => ({ needsCode: false }),
  signInWithProvider: async () => {},
  completeOAuth: async () => {},
  changePassword: async () => {},
  deleteAccount: async () => {},
  demoPersona: 'staff',
  setDemoPersona: () => {},
  signOut: async () => {},
  reload: async () => {},
}

let repo: Repo
let root: Root | null = null
let container: HTMLDivElement | null = null

beforeEach(() => {
  window.sessionStorage.clear()
  repo = createLocalRepo({ storage: memoryStorage(), seed: buildSeed({ today: TODAY }) })
})

afterEach(() => {
  const current = root
  if (current) act(() => current.unmount())
  container?.remove()
  root = null
  container = null
})

function renderLog(sessionId: Uuid): HTMLDivElement {
  return renderAt(`/log/${sessionId}`)
}

let cardAthlete: Athlete | null = null

function renderAt(path: string): HTMLDivElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const created = createRoot(host)
  act(() => {
    created.render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <AuthContext.Provider value={auth}>
            <RepoProvider repo={repo}>
              <ToastProvider>
              <MemoryRouter initialEntries={[path]}>
                <Routes>
                  <Route path="/log/:sessionId" element={<LogScreen />} />
                  <Route path="/programs" element={<ProgramsScreen />} />
                  <Route path="/athlete" element={cardAthlete ? <ProgramCard athlete={cardAthlete} /> : null} />
                </Routes>
              </MemoryRouter>
              </ToastProvider>
            </RepoProvider>
          </AuthContext.Provider>
        </QueryClientProvider>
      </I18nextProvider>,
    )
  })
  root = created
  container = host
  return host
}

async function settle(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

const textOf = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

function buttonWithText(scope: ParentNode, text: string): HTMLElement {
  const found = Array.from(scope.querySelectorAll<HTMLElement>('button')).find((b) => textOf(b).includes(text))
  if (!found) throw new Error(`no button "${text}"`)
  return found
}

async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error('click() on nothing')
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await settle()
}

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function newSession(): Promise<Uuid> {
  const id = newId()
  await repo.createSession(GYM, { id, athleteId: NIKOS })
  return id
}

async function pickFirstExercise(): Promise<string> {
  const sheet = document.querySelector('.th-sheet')
  const rows = Array.from(sheet?.querySelectorAll<HTMLElement>('.th-tap') ?? []).filter((b) => textOf(b).length > 3)
  const row = rows[0]
  const name = textOf(row)
  await click(row)
  return name
}

async function typeOnPad(host: HTMLElement, digits: string): Promise<void> {
  for (const d of digits) await click(host.querySelector(`[aria-label="${i18n.t('ui.digit', { digit: d })}"]`))
  await click(host.querySelector('.th-key--commit'))
}

describe('a superset', () => {
  it('is two blocks sharing one pairing, and a round writes a set on each', async () => {
    const sessionId = await newSession()
    const host = renderLog(sessionId)
    await settle()

    await click(buttonWithText(host, i18n.t('log.addSuperset')))
    await pickFirstExercise()
    // The picker comes straight back for the second half.
    expect(document.querySelector('.th-sheet')).not.toBeNull()
    await pickFirstExercise()

    const tree = await repo.getSessionTree(GYM, sessionId)
    expect(tree?.blocks).toHaveLength(2)
    const [a, b] = tree?.blocks ?? []
    expect(a.supersetId).toBeTruthy()
    expect(b.supersetId).toBe(a.supersetId)
    expect(textOf(host)).toContain(i18n.t('log.superset'))

    // One round: kilos and reps for the first, then the pad moves to the second by itself.
    await click(buttonWithText(host, i18n.t('log.round')))
    await typeOnPad(host, '60')
    await typeOnPad(host, '10')
    expect(host.querySelector('.th-keypad')).not.toBeNull()
    await typeOnPad(host, '20')
    await typeOnPad(host, '12')

    const after = await repo.getSessionTree(GYM, sessionId)
    expect(after?.blocks.map((block) => block.sets.length)).toEqual([1, 1])
  })
})

describe('starting from somewhere', () => {
  it('loads an old day on the same tools and groups, with no set marked done', async () => {
    const sessionId = await newSession()
    const host = renderLog(sessionId)
    await settle()

    await click(buttonWithText(host, i18n.t('log.loadOldDay')))
    await click(buttonWithText(document.body, i18n.t('log.loadThis')))
    await settle()

    const tree = await repo.getSessionTree(GYM, sessionId)
    expect(tree?.blocks.length).toBeGreaterThan(0)
    expect(tree?.blocks.every((block) => block.sets.length === 0)).toBe(true)
    // Each card says which day it came from, with its date and coach.
    expect(textOf(host)).toContain(i18n.t('log.fromOld', { day: '' }).trim())
  })

  it('lets a loaded exercise change its tool in place, and stops priming it with the old day', async () => {
    const sessionId = await newSession()
    const host = renderLog(sessionId)
    await settle()
    await click(buttonWithText(host, i18n.t('log.loadOldDay')))
    await click(buttonWithText(document.body, i18n.t('log.loadThis')))
    await settle()

    const before = await repo.getSessionTree(GYM, sessionId)
    const fromOldLabel = i18n.t('log.fromOld', { day: '' }).trim()
    const count = (text: string) => text.split(fromOldLabel).length - 1
    const loadedCards = count(textOf(host))
    const select = host.querySelector<HTMLSelectElement>('select')
    if (!select) throw new Error('no tool list on a loaded exercise')
    const first = before?.blocks[0]
    const other = Array.from(select.options).map((o) => o.value).find((v) => v !== select.value) ?? 'dumbbell'
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
      setter?.call(select, other)
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settle()

    const after = await repo.getSessionTree(GYM, sessionId)
    expect(after?.blocks).toHaveLength(before?.blocks.length ?? 0)
    expect(after?.blocks.find((b) => b.id === first?.id)?.equipment).toBe(other)
    // That card no longer offers the old day's numbers; the others still do.
    expect(count(textOf(host))).toBe(loadedCards - 1)
  })

  it('offers the programme’s next day and fills the workout with its targets', async () => {
    const store = programStoreOf(repo)
    if (!store) throw new Error('local repo has no programmes')
    const exerciseId = (await repo.listExercises(GYM))[0].id
    await store.createForAthlete(GYM, NIKOS, 'Πρόγραμμα Α')
    const [program] = await store.list(GYM)
    await store.addItem(GYM, program.days[0], { exerciseId, sets: 3, reps: 12, loadKg: 60 })

    const sessionId = await newSession()
    const host = renderLog(sessionId)
    await settle()

    expect(textOf(host)).toContain('Πρόγραμμα Α')
    await click(buttonWithText(host, i18n.t('log.startDay')))
    await settle()

    const tree = await repo.getSessionTree(GYM, sessionId)
    expect(tree?.blocks).toHaveLength(1)
    expect(tree?.blocks[0].programItemId).toBeTruthy()
    expect(tree?.programStep).toBe(0)
    expect(textOf(host)).toMatch(/3×12 · 60\skg/)
  })
})

describe('correcting a workout', () => {
  const byLabel = (host: ParentNode, key: 'log.editWorkout' | 'log.cancelWorkout') => host.querySelector(`[aria-label="${i18n.t(key)}"]`) as HTMLElement

  it('is moved to another day, renamed and re-credited behind the pencil', async () => {
    const sessionId = await newSession()
    const host = renderLog(sessionId)
    await settle()
    await click(byLabel(host, 'log.editWorkout'))
    const sheet = document.querySelector('.th-sheet') as HTMLElement
    const before = await repo.getSessionTree(GYM, sessionId)
    typeInto(sheet.querySelector('input:not([type="date"])') as HTMLInputElement, 'Πόδια')
    typeInto(sheet.querySelector('input[type="date"]') as HTMLInputElement, '2026-08-20')
    await click(buttonWithText(sheet, i18n.t('common.save')))
    await settle()
    const after = await repo.getSessionTree(GYM, sessionId)
    expect([after?.title, after?.localDate, after?.startedAt.slice(0, 10)]).toEqual(['Πόδια', '2026-08-20', '2026-08-20'])
    expect(after?.loggedBy).toBe(before?.loggedBy)
  })

  it('«Άκυρο» writes nothing', async () => {
    const sessionId = await newSession()
    const host = renderLog(sessionId)
    await settle()
    await click(byLabel(host, 'log.editWorkout'))
    const sheet = document.querySelector('.th-sheet') as HTMLElement
    typeInto(sheet.querySelector('input:not([type="date"])') as HTMLInputElement, 'Πόδια')
    await click(buttonWithText(sheet, i18n.t('common.cancel')))
    await settle()
    expect((await repo.getSessionTree(GYM, sessionId))?.title ?? null).toBeNull()
  })

  it('is cancelled behind the bin, and comes back with undo', async () => {
    const sessionId = await newSession()
    const host = renderLog(sessionId)
    await settle()
    await click(byLabel(host, 'log.cancelWorkout'))
    await settle()
    expect(await repo.getSessionTree(GYM, sessionId)).toBeNull()
    expect((await repo.listAthleteSessions(GYM, NIKOS)).some((s) => s.id === sessionId)).toBe(false)
    expect(textOf(host)).not.toContain(i18n.t('log.finish'))

    await click(buttonWithText(document.body, i18n.t('common.undo')))
    await settle()
    expect((await repo.getSessionTree(GYM, sessionId))?.id).toBe(sessionId)
    expect(textOf(host)).toContain(i18n.t('log.finish'))
  })

  it('a past one is deleted from its own window', async () => {
    const past = (await repo.listAthleteSessions(GYM, NIKOS))[0]
    const host = renderLog(await newSession())
    await settle()
    const card = host.querySelector(`section[aria-label="${i18n.t('history.lastThree')}"] button`) as HTMLElement
    await click(card)
    await settle()
    await click(buttonWithText(document.querySelector('.th-sheet') as HTMLElement, i18n.t('common.delete')))
    await settle()
    expect(await repo.getSessionTree(GYM, past.id)).toBeNull()
  })
})

describe('the last three workouts', () => {
  it('are cards with the kilos on them, each opening the whole workout', async () => {
    const bench = (await repo.listExercises(GYM)).find((e) => e.nameEn === 'Bench Press')
    if (!bench) throw new Error('no bench in the seed')
    const id = newId()
    await repo.createSession(GYM, { id, athleteId: NIKOS, startedAt: `${TODAY}T06:00:00Z` })
    for (let i = 0; i < 6; i++) {
      const blockId = newId()
      await repo.addBlock(GYM, id, blockId, bench.id, i)
      await repo.addSet(GYM, { id: newId(), blockId, kind: 'weight_reps', position: 0, loadKg: 70 + i, reps: 6 })
    }
    await repo.finishSession(GYM, id)

    const host = renderLog(await newSession())
    await settle()
    const row = host.querySelector(`section[aria-label="${i18n.t('history.lastThree')}"]`)
    const cards = Array.from(row?.querySelectorAll<HTMLElement>('button') ?? [])
    expect(cards).toHaveLength(3)
    expect(textOf(cards[0])).toMatch(/^30 ΑυγΔημήτρης/)
    expect(textOf(cards[0])).toContain('Bench Press')
    expect(textOf(cards[0])).toContain('74×6')
    expect(textOf(cards[0])).not.toContain('75×6')
    expect(textOf(cards[0])).toContain('+1 ακόμα')

    await click(cards[0])
    expect(textOf(document.querySelector('.th-sheet'))).toContain('75×6')
  })
})

describe('last time', () => {
  it('says how many workouts in a row stayed at the same kilos', async () => {
    const bench = (await repo.listExercises(GYM)).find((e) => e.nameEn === 'Bench Press')
    if (!bench) throw new Error('no bench in the seed')
    // The seed's last bench is 72.5; two more at 72.5 make three in a row.
    for (const hour of ['06', '07']) {
      const id = newId()
      const blockId = newId()
      await repo.createSession(GYM, { id, athleteId: NIKOS, startedAt: `${TODAY}T${hour}:00:00Z` })
      await repo.addBlock(GYM, id, blockId, bench.id, 0)
      await repo.addSet(GYM, { id: newId(), blockId, kind: 'weight_reps', position: 0, loadKg: 72.5, reps: 6 })
      await repo.finishSession(GYM, id)
    }
    const sessionId = await newSession()
    await repo.addBlock(GYM, sessionId, newId(), bench.id, 0)
    const host = renderLog(sessionId)
    await settle()
    const stall = host.querySelector('[data-testid="same-load"]')
    expect(textOf(stall)).toBe('⚠ (3 προπονήσεις στα 72,5 kg)')
    expect(stall?.getAttribute('data-stall')).toBe('true')
    // The two workouts before the last one, each with its day and coach.
    const previous = host.querySelectorAll('[data-testid="previous"]')
    expect(previous).toHaveLength(2)
    expect(textOf(previous[0])).toMatch(/^Πριν72,5×6 · /)
  })
})

describe('programmes and workouts, both ways', () => {
  it('starts a programme day as the athlete’s workout from Προγράμματα', async () => {
    const store = programStoreOf(repo)
    if (!store) throw new Error('local repo has no programmes')
    const [first, second] = await repo.listExercises(GYM)
    const before = new Set((await repo.listAthleteSessions(GYM, NIKOS)).map((x) => x.id))
    await store.createForAthlete(GYM, NIKOS, 'Πρόγραμμα Α')
    let program = (await store.list(GYM)).find((p) => p.name === 'Πρόγραμμα Α')
    if (!program) throw new Error('no programme')
    await store.addItem(GYM, program.days[0], { exerciseId: first.id, sets: 3, reps: 12, loadKg: 60 })
    await store.addDay(GYM, program, 'Πλάτη')
    program = (await store.list(GYM)).find((p) => p.name === 'Πρόγραμμα Α')
    if (!program) throw new Error('no programme')
    await store.addItem(GYM, program.days[1], { exerciseId: second.id, sets: 4, reps: 8 })

    const host = renderAt('/programs')
    await settle()
    await click(buttonWithText(host, 'Προπόνηση: Ημέρα 2 · Πλάτη'))
    await settle()

    const made = (await repo.listAthleteSessions(GYM, NIKOS)).filter((x) => !before.has(x.id))
    expect(made).toHaveLength(1)
    const tree = await repo.getSessionTree(GYM, made[0].id)
    expect(tree?.blocks.map((b) => b.exerciseId)).toEqual([second.id])
    expect(tree?.blocks[0].programItemId).toBeTruthy()
    expect(tree?.title).toBe('Ημέρα 2 · Πλάτη')
    // Day 2 of a 1-2 order: step 1, so the next workout offers day 1.
    expect(tree?.programStep).toBe(1)
    // And it opened on the log.
    expect(textOf(host)).toContain(i18n.t('log.finish'))
  })

  it('keeps the athlete’s programmes on their sheet, each day one tap from a workout', async () => {
    const store = programStoreOf(repo)
    if (!store) throw new Error('local repo has no programmes')
    const [first] = await repo.listExercises(GYM)
    await store.createForAthlete(GYM, NIKOS, 'Όγκος')
    const program = (await store.list(GYM)).find((p) => p.name === 'Όγκος')
    if (!program) throw new Error('no programme')
    await store.addItem(GYM, program.days[0], { exerciseId: first.id, sets: 3, reps: 12, loadKg: 60 })
    cardAthlete = await repo.getAthlete(GYM, NIKOS)
    const before = new Set((await repo.listAthleteSessions(GYM, NIKOS)).map((x) => x.id))

    const host = renderAt('/athlete')
    await settle()
    const card = Array.from(host.querySelectorAll('[data-testid="athlete-program"]')).find((c) => textOf(c).includes('Όγκος'))
    expect(textOf(card)).toContain('σε χρήση')
    expect(textOf(card)).toMatch(/Ημέρα 1 — η επόμενη/)
    expect(textOf(card)).toMatch(/3×12 · 60\skg/)
    // The owner corrects a target right here, and it reads back on the same card.
    await click(buttonWithText(card as HTMLElement, '3×12'))
    const sheet = document.querySelector('[role="dialog"]') as HTMLElement
    const kilos = Array.from(sheet.querySelectorAll('input')).find((i) => i.value === '60') as HTMLInputElement
    typeInto(kilos, '62,5')
    await click(buttonWithText(sheet, i18n.t('common.save')))
    await settle()
    expect(textOf(card)).toMatch(/3×12 · 62,5\skg/)
    await click(buttonWithText(card as HTMLElement, 'Προπόνηση: Ημέρα 1'))
    await settle()
    const made = (await repo.listAthleteSessions(GYM, NIKOS)).filter((x) => !before.has(x.id))
    expect(made).toHaveLength(1)
    expect((await repo.getSessionTree(GYM, made[0].id))?.blocks).toHaveLength(1)
  })

  it('starts an empty workout from any of their programmes or a general one, never another athlete’s', async () => {
    const store = programStoreOf(repo)
    if (!store) throw new Error('local repo has no programmes')
    const [first] = await repo.listExercises(GYM)
    const other = (await repo.listAthletes(GYM)).find((a) => a.id !== NIKOS)
    if (!other) throw new Error('one athlete in the seed')
    for (const [who, name] of [[NIKOS, 'Δικό του'], [null, 'Για όλους'], [other.id, 'Αλλουνού']] as const) {
      const id = await store.createForAthlete(GYM, who, name)
      const made = (await store.list(GYM)).find((p) => p.id === id)
      if (made) await store.addItem(GYM, made.days[0], { exerciseId: first.id, sets: 3, reps: 12 })
    }
    expect((await store.assignment(GYM, NIKOS))?.programId).toBeTruthy()

    const sessionId = await newSession()
    const host = renderLog(sessionId)
    await settle()
    const list = Array.from(host.querySelectorAll('select')).find((s) => textOf(s).includes('Δικό του')) as HTMLSelectElement
    const options = Array.from(list.options).map((o) => o.text)
    expect(options).toEqual(['Δικό του · Ημέρα 1 (η επόμενη)', 'Για όλους · Ημέρα 1 (γενικό)'])
    await act(async () => {
      list.value = '1'
      list.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await click(buttonWithText(host, i18n.t('log.startDay')))
    await settle()
    const tree = await repo.getSessionTree(GYM, sessionId)
    expect(tree?.blocks).toHaveLength(1)
    // It fills the workout and moves no order: their own next day is still next.
    expect(tree?.programStep ?? null).toBeNull()
  })

  it('starts a new programme from one of the athlete’s past workouts', async () => {
    const store = programStoreOf(repo)
    if (!store) throw new Error('local repo has no programmes')
    const host = renderAt(`/programs?athlete=${NIKOS}`)
    await settle()
    await click(host.querySelector(`[aria-label="${i18n.t('programs.new')}"]`) as HTMLElement)
    await settle()
    const sheet = document.querySelector('.th-sheet') as HTMLElement
    const source = sheet.querySelectorAll('select')[1]
    const sessionId = source.querySelector('optgroup option')?.getAttribute('value') as Uuid
    const tree = await repo.getSessionTree(GYM, sessionId)
    expect(tree?.athleteId).toBe(NIKOS)
    await act(async () => {
      source.value = sessionId
      source.dispatchEvent(new Event('change', { bubbles: true }))
    })
    // Seen before it is made: every exercise of that day, with what was lifted.
    expect(sheet.querySelectorAll('[data-testid="source-preview"] p')).toHaveLength(tree?.blocks.length ?? 0)
    typeInto(sheet.querySelector('input') as HTMLInputElement, '1η Προπόνηση')
    await click(buttonWithText(sheet, i18n.t('programs.create')))
    await settle()

    const made = (await store.list(GYM)).find((p) => p.name === '1η Προπόνηση')
    expect(made?.athleteId).toBe(NIKOS)
    expect(made?.days).toHaveLength(1)
    expect(made?.days[0].items.map((i) => [i.exerciseId, i.sets])).toEqual(
      tree?.blocks.map((b) => [b.exerciseId, b.sets.length]),
    )
    expect((await store.assignment(GYM, NIKOS))?.programId).toBe(made?.id)
  })

  it('saves the workout in front of the owner as the athlete’s programme', async () => {
    const store = programStoreOf(repo)
    if (!store) throw new Error('local repo has no programmes')
    const bench = (await repo.listExercises(GYM)).find((e) => e.nameEn === 'Bench Press')
    if (!bench) throw new Error('no bench in the seed')
    const sessionId = await newSession()
    const blockId = newId()
    await repo.addBlock(GYM, sessionId, blockId, bench.id, 0)
    for (const [position, [kg, reps]] of [[70, 10], [80, 8], [80, 8]].entries()) {
      await repo.addSet(GYM, { id: newId(), blockId, kind: 'weight_reps', position, loadKg: kg, reps })
    }
    const count = (await store.list(GYM)).length

    const host = renderLog(sessionId)
    await settle()
    await click(buttonWithText(host, 'Ως πρόγραμμα'))
    const sheet = document.querySelector('.th-sheet') as HTMLElement
    typeInto(sheet.querySelector('input') as HTMLInputElement, 'Όγκος')
    await click(buttonWithText(sheet, 'Ως πρόγραμμα'))
    await settle()

    const all = await store.list(GYM)
    expect(all).toHaveLength(count + 1)
    const made = all.find((p) => p.name === 'Όγκος')
    expect(made?.athleteId).toBe(NIKOS)
    expect(made?.days).toHaveLength(1)
    const [item] = made?.days[0].items ?? []
    expect([item?.exerciseId, item?.sets, item?.reps, item?.loadKg]).toEqual([bench.id, 3, 8, 80])
  })
})

describe('programmes and links follow the server’s rules', () => {
  it('lets only the owner write a programme, and puts the first one in use at once', async () => {
    const trainer = createLocalRepo({ storage: memoryStorage(), seed: buildSeed({ today: TODAY }), actingMembershipId: SEED_IDS.trainer })
    await expect(programStoreOf(trainer)?.createForAthlete(GYM, NIKOS, 'X')).rejects.toThrow()

    const store = programStoreOf(repo)
    await store?.createForAthlete(GYM, NIKOS, 'Α')
    const assignment = await store?.assignment(GYM, NIKOS)
    expect(assignment?.sequence).toEqual([1])
  })

  it('shows a shared period and nothing after the link is revoked', async () => {
    const shares = shareStoreOf(repo)
    const made = await shares?.create(GYM, NIKOS, { periodDays: 30, fromDate: null, toDate: null })
    const token = made?.token as Uuid
    const page = await shares?.fetch(token)
    expect(page?.athleteName).toBeTruthy()
    expect(page?.sessions.every((s) => s.athleteId === NIKOS)).toBe(true)
    // The staff's free text stays with the staff (016).
    expect(page?.sessions.some((s) => s.notes)).toBe(false)
    expect(page?.blocks.some((b) => b.note)).toBe(false)
    expect(page?.sets.some((x) => x.note)).toBe(false)
    await shares?.revoke(GYM, token)
    expect(await shares?.fetch(token)).toBeNull()
  })
})

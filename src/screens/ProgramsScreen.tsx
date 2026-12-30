import { useMemo, useState, type CSSProperties } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useAuth } from '@/auth/useAuth'
import { useAthletes, useCapabilities, useExercises, usePrograms, useProgramWrite, useSaveWorkoutAsProgram, useStartProgramDay } from '@/data/hooks'
import type { ProgramDayTree, ProgramTree } from '@/data/repo/types'
import { programsFor, targetText, workoutGroups, workoutLines } from '@/domain/recap'
import type { Uuid } from '@/domain/types'
import { currentLocale } from '@/i18n'
import { Button, Card, EmptyState, Field, Icon, Input, Screen, Sheet, Spinner, ToastProvider, useToast } from '@/ui'
import { ExercisePicker, exerciseName } from '@/screens/log/ExercisePicker'
import { dayLabel } from '@/screens/log/StartFrom'
import { workoutHeading } from '@/screens/history/HistoryViews'
import { blocksWithSets, useHistory, type Workout } from '@/screens/history/workouts'
import { ItemSheet, type ItemDraft } from '@/screens/programs/ItemSheet'
import { LibraryTabs } from '@/screens/library/LibraryTabs'
import { todayIn } from '@/screens/calendar/WeekStrip'

/**
 * Προγράμματα (013): the owner writes a programme for one athlete (#31), or a general one for
 * everyone (no athlete) — numbered days, each a
 * list of exercises with sets, reps or seconds, and kilos — and the athlete's next workout
 * offers the next day of their order. The general ones first, then under each athlete's name.
 *
 * Owner-only writes (RESTRICTIVE policies in 013); a trainer reads every programme here.
 * Removing is undo, not confirm, like everywhere else in the app.
 */

const muted: CSSProperties = { margin: 0, fontSize: 'var(--th-text-sm)', color: 'var(--th-muted)', lineHeight: 1.45 }

const heading: CSSProperties = {
  margin: 0,
  fontSize: 'var(--th-text-xs)',
  letterSpacing: 'var(--th-label-tracking)',
  textTransform: 'uppercase',
  color: 'var(--th-muted)',
}

export function ProgramsScreen() {
  return (
    <ToastProvider>
      <ProgramsBody />
    </ToastProvider>
  )
}

function ProgramsBody() {
  const { t } = useTranslation()
  const locale = currentLocale()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const focus = params.get('athlete')
  const toast = useToast()
  const { membership, gym } = useAuth()
  const isOwner = membership?.role === 'owner'
  const startDay = useStartProgramDay()

  // Any member may log for any athlete: the button is everyone's, the forms the owner's.
  async function start(program: ProgramTree, day: ProgramDayTree): Promise<void> {
    try {
      const sessionId = await startDay.mutateAsync({
        program,
        day,
        today: todayIn(gym?.timezone ?? ''),
        title: dayLabel(t('programs.day'), day.position, day.name),
      })
      navigate(`/log/${sessionId}`)
    } catch {
      toast.show({ message: t('programs.startFailed'), tone: 'danger' })
    }
  }
  // A general programme has nobody to start for, unless the screen is open for one athlete.
  const startFor = (program: ProgramTree) => program.athleteId ?? focus
  const caps = useCapabilities()
  const programs = usePrograms()
  const athletes = useAthletes()
  const exercises = useExercises()
  const write = useProgramWrite()
  const saveWorkout = useSaveWorkoutAsProgram()

  const [creating, setCreating] = useState(false)
  const [picking, setPicking] = useState<ProgramDayTree | null>(null)
  const [draft, setDraft] = useState<ItemDraft | null>(null)

  const exerciseById = useMemo(() => new Map((exercises.data ?? []).map((e) => [e.id, e])), [exercises.data])
  const athleteName = useMemo(() => new Map((athletes.data ?? []).map((a) => [a.id, a.fullName])), [athletes.data])

  const groups = useMemo(() => {
    const byAthlete = new Map<string, ProgramTree[]>()
    const all = programs.data ?? []
    for (const p of focus ? programsFor(all, focus) : all) {
      const key = p.athleteId ?? ''
      byAthlete.set(key, [...(byAthlete.get(key) ?? []), p])
    }
    return [...byAthlete.entries()].sort((a, b) => Number(a[0] !== '') - Number(b[0] !== '') || (athleteName.get(a[0]) ?? '').localeCompare(athleteName.get(b[0]) ?? '', 'el'))
  }, [programs.data, focus, athleteName])

  async function remove(table: 'programs' | 'program_days' | 'program_items', id: Uuid, message: string) {
    const state = await write.mutateAsync({ kind: 'remove', table, id })
    if (state === 'failed') return toast.show({ message: t('programs.writeFailed') })
    toast.show({ message, action: { label: t('common.undo'), onAction: () => void write.mutateAsync({ kind: 'restore', table, id }) } })
  }

  const header = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <h1 className="display" style={{ margin: 0, fontSize: 'var(--th-text-2xl)' }}>
        {t('programs.title')}
      </h1>
      {isOwner && caps.programs ? (
        <Button variant="primary" icon="plus" aria-label={t('programs.new')} onClick={() => setCreating(true)} />
      ) : null}
    </div>
  )

  if (!caps.programs) {
    return (
      <Screen label={t('programs.title')} header={header}>
        <LibraryTabs />
        <EmptyState icon="note" title={t('programs.notInstalled')} description={t('programs.notInstalledHint')} />
      </Screen>
    )
  }

  if (programs.isPending) {
    return (
      <Screen label={t('programs.title')} header={header}>
        <LibraryTabs />
        <Spinner label={t('common.loading')} />
      </Screen>
    )
  }

  return (
    <Screen label={t('programs.title')} header={header}>
      <LibraryTabs />
      {focus ? (
        <Button variant="ghost" icon="back" onClick={() => navigate('/programs')}>
          {t('programs.allAthletes')}
        </Button>
      ) : null}
      {!isOwner ? <p style={muted}>{t('programs.ownerOnly')}</p> : null}
      {groups.length === 0 ? <EmptyState icon="note" title={t('programs.empty')} description={t('programs.emptyHint')} /> : null}

      {groups.map(([athleteId, list]) => (
        <section key={athleteId} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={heading}>{athleteName.get(athleteId) ?? (athleteId === '' ? t('programs.generalTitle') : '—')}</h2>
          {list.map((program) => (
            <Card key={program.id}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong style={{ flex: '1 1 auto', fontSize: 'var(--th-text-md)' }}>{program.name}</strong>
                  {isOwner ? (
                    <Button
                      variant="dangerQuiet"
                      size="sm"
                      icon="trash"
                      aria-label={`${t('common.delete')} — ${program.name}`}
                      onClick={() => void remove('programs', program.id, t('programs.removed'))}
                    />
                  ) : null}
                </div>
                {program.days.map((day) => (
                  <div key={day.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong style={{ flex: '1 1 auto', fontSize: 'var(--th-text-sm)' }}>
                        {dayLabel(t('programs.day'), day.position, day.name)}
                      </strong>
                      {isOwner ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="trash"
                          aria-label={`${t('common.delete')} — ${dayLabel(t('programs.day'), day.position, day.name)}`}
                          onClick={() => void remove('program_days', day.id, t('programs.dayRemoved'))}
                        />
                      ) : null}
                    </div>
                    {day.items.length === 0 ? <p style={muted}>{t('programs.noItems')}</p> : null}
                    {startFor(program) && day.items.length > 0 ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="dumbbell"
                        loading={startDay.isPending && startDay.variables?.day.id === day.id}
                        disabled={startDay.isPending}
                        onClick={() => void start({ ...program, athleteId: startFor(program) }, day)}
                      >
                        {t('programs.startWorkout', { day: dayLabel(t('programs.day'), day.position, day.name) })}
                      </Button>
                    ) : null}
                    {day.items.map((item) => {
                      const exercise = exerciseById.get(item.exerciseId)
                      const text = [
                        exerciseName(exercise, locale),
                        item.equipment ? t(`equipmentTypes.${item.equipment}`) : null,
                        targetText(item, locale),
                      ]
                        .filter(Boolean)
                        .join(' · ')
                      return isOwner ? (
                        <button
                          key={item.id}
                          type="button"
                          className="th-tap num"
                          onClick={() => setDraft({ day, item, exerciseId: item.exerciseId })}
                          style={{ ...muted, color: 'var(--th-ink)', textAlign: 'left', minHeight: 44, display: 'flex', alignItems: 'center', gap: 6 }}
                        >
                          <Icon name="edit" size={16} />
                          {text}
                        </button>
                      ) : (
                        <p key={item.id} className="num" style={{ ...muted, color: 'var(--th-ink)' }}>
                          {text}
                        </p>
                      )
                    })}
                    {isOwner ? (
                      <Button variant="quiet" size="sm" icon="plus" onClick={() => setPicking(day)}>
                        {t('programs.addExercise')}
                      </Button>
                    ) : null}
                  </div>
                ))}
                {isOwner ? (
                  <Button variant="secondary" icon="plus" onClick={() => void write.mutateAsync({ kind: 'addDay', program })}>
                    {t('programs.addDay')}
                  </Button>
                ) : null}
              </div>
            </Card>
          ))}
        </section>
      ))}

      <ExercisePicker
        open={picking !== null}
        onClose={() => setPicking(null)}
        athleteId={focus ?? ''}
        locale={locale}
        onSelect={(exerciseId) => {
          if (picking) setDraft({ day: picking, exerciseId })
          setPicking(null)
        }}
      />

      <ItemSheet
        draft={draft}
        exerciseLabel={draft ? exerciseName(exerciseById.get(draft.exerciseId), locale) : ''}
        tools={draft ? (exerciseById.get(draft.exerciseId)?.equipmentOptions ?? []) : []}
        busy={write.isPending}
        onClose={() => setDraft(null)}
        onSave={async (input) => {
          if (!draft) return
          const state = draft.item
            ? await write.mutateAsync({ kind: 'updateItem', itemId: draft.item.id, patch: input })
            : await write.mutateAsync({ kind: 'addItem', day: draft.day, input: { exerciseId: draft.exerciseId, ...input } })
          if (state === 'failed') toast.show({ message: t('programs.writeFailed') })
          else setDraft(null)
        }}
        onRemove={
          draft?.item
            ? () => {
                const id = draft.item?.id
                setDraft(null)
                if (id) void remove('program_items', id, t('programs.itemRemoved'))
              }
            : undefined
        }
      />

      <CreateSheet
        open={creating}
        onClose={() => setCreating(false)}
        athletes={(athletes.data ?? []).map((a) => ({ id: a.id, name: a.fullName }))}
        programs={programs.data ?? []}
        athleteName={athleteName}
        initialAthlete={focus}
        busy={write.isPending || saveWorkout.isPending}
        onCreate={async (athleteId, name, from) => {
          const state =
            // A past workout is only ever offered under its own athlete.
            athleteId && from && 'session' in from
              ? await saveWorkout.mutateAsync({ athleteId, blocks: blocksWithSets(from), programId: null, name }).then(
                  () => 'saved' as const,
                  () => 'failed' as const,
                )
              : await write.mutateAsync({ kind: 'create', athleteId, name, copyOf: from && 'session' in from ? null : from })
          if (state === 'failed') toast.show({ message: t('programs.writeFailed') })
          else setCreating(false)
        }}
      />
    </Screen>
  )
}

/** As many as the log's own list of old days goes back for, before it is a scroll and not a choice. */
const PAST_WORKOUTS = 40

/** «Για ποιον»: nobody in particular. Not an id, so it cannot be mistaken for one. */
const GENERAL = 'general'

function CreateSheet({
  open,
  onClose,
  athletes,
  programs,
  athleteName,
  initialAthlete,
  busy,
  onCreate,
}: {
  open: boolean
  onClose: () => void
  athletes: Array<{ id: Uuid; name: string }>
  programs: ProgramTree[]
  athleteName: ReadonlyMap<string, string>
  initialAthlete: string | null
  busy: boolean
  /** `athleteId` null: a general programme. */
  onCreate: (athleteId: Uuid | null, name: string, from: ProgramTree | Workout | null) => Promise<void>
}) {
  const { t } = useTranslation()
  const [athleteId, setAthleteId] = useState<string>(initialAthlete ?? '')
  const [name, setName] = useState('')
  const [copyId, setCopyId] = useState('')
  const general = athleteId === GENERAL
  const { history } = useHistory(general || !athleteId ? undefined : athleteId)
  // One athlete's programme is not offered to another; a general one may start from anybody's.
  const sources = general ? programs : programsFor(programs, athleteId)
  const past = (history?.workouts ?? []).slice(0, PAST_WORKOUTS)
  const [error, setError] = useState<string | null>(null)

  const pastLabel = (w: Workout): string => {
    const groups = history && !w.session.title?.trim() ? workoutGroups(w.blocks, w.sets, history.ctx) : null
    return [history ? workoutHeading(w, history.names, history.ctx.locale) : null, groups].filter(Boolean).join(' · ')
  }
  const picked = past.find((w) => w.session.id === copyId)
  const copied = sources.find((p) => p.id === copyId)
  const preview =
    picked && history
      ? { heading: pastLabel(picked), lines: workoutLines(picked.blocks, picked.sets, history.ctx) }
      : copied
        ? {
            heading: copied.name,
            lines: copied.days.map(
              (d) => `${dayLabel(t('programs.day'), d.position, d.name)} · ${t('counts.exercise', { count: d.items.length })}`,
            ),
          }
        : null

  async function create() {
    if (!athleteId) return setError(t('programs.forWhom'))
    if (name.trim() === '') return setError(t('programs.nameRequired'))
    setError(null)
    await onCreate(general ? null : athleteId, name, picked ?? copied ?? null)
    setName('')
    setCopyId('')
  }

  const selectStyle: CSSProperties = {
    minHeight: 44,
    width: '100%',
    borderRadius: 'var(--th-r-sm)',
    border: '1px solid var(--th-line)',
    background: 'var(--th-surface)',
    color: 'var(--th-ink)',
    padding: '0 10px',
    fontSize: 'var(--th-text-md)',
  }

  return (
    <Sheet open={open} onClose={onClose} title={t('programs.new')}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Field label={t('programs.forWhom')} required>
          {({ id }) => (
            <select id={id} value={athleteId} onChange={(event) => { setAthleteId(event.target.value); setCopyId('') }} style={selectStyle}>
              <option value="">—</option>
              <option value={GENERAL}>{t('programs.generalOption')}</option>
              {athletes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('programs.name')} required>
          <Input value={name} maxLength={120} placeholder={t('programs.namePlaceholder')} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label={t('programs.copyFrom')} hint={t('programs.copyFromHint')}>
          {({ id }) => (
            <select id={id} value={copyId} onChange={(event) => setCopyId(event.target.value)} style={selectStyle}>
              <option value="">{t('programs.startEmpty')}</option>
              {history && past.length > 0 ? (
                <optgroup label={t('programs.pastWorkouts')}>
                  {past.map((w) => (
                    <option key={w.session.id} value={w.session.id}>
                      {pastLabel(w)}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {sources.length > 0 ? (
                <optgroup label={t('programs.title')}>
                  {sources.map((p) => (
                    <option key={p.id} value={p.id}>
                      {`${p.name} — ${athleteName.get(p.athleteId ?? '') ?? t('programs.general')}`}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          )}
        </Field>
        {preview ? (
          <Card>
            <div data-testid="source-preview" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <strong style={{ fontSize: 'var(--th-text-sm)' }}>{preview.heading}</strong>
              {preview.lines.map((text, i) => (
                <p key={i} className="num" style={muted}>
                  {text}
                </p>
              ))}
            </div>
          </Card>
        ) : null}
        {error ? <p role="status" style={{ ...muted, color: 'var(--th-danger)' }}>{error}</p> : null}
        <Button variant="primary" loading={busy} disabled={busy} onClick={() => void create()}>
          {t('programs.create')}
        </Button>
      </div>
    </Sheet>
  )
}

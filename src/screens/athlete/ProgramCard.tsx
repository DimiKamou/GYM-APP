import { useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useAuth } from '@/auth/useAuth'
import {
  useAssignment,
  useCapabilities,
  useExercises,
  useNextProgramDay,
  usePrograms,
  useProgramWrite,
  useStartProgramDay,
} from '@/data/hooks'
import type { ProgramDayTree, ProgramTree } from '@/data/repo/types'
import { parseSequence, programsFor, targetText } from '@/domain/recap'
import type { Athlete } from '@/domain/types'
import { currentLocale } from '@/i18n'
import { Button, Card, Chip, Field, Icon, Input } from '@/ui'
import { exerciseName } from '@/screens/log/ExercisePicker'
import { ItemSheet, type ItemDraft } from '@/screens/programs/ItemSheet'
import { todayIn } from '@/screens/calendar/WeekStrip'
import { dayLabel } from '@/screens/log/StartFrom'

/**
 * The athlete's programme on their sheet (013): which one they follow, in which order of days,
 * and the day their next workout will offer. Only theirs and the general ones are offered here,
 * never another athlete's (#31). The owner corrects an exercise's targets in place; days and new
 * exercises are written on the Προγράμματα screen.
 *
 * Owner-only writes, as 013's RESTRICTIVE policies say; a trainer reads the same card.
 */

const muted: CSSProperties = { margin: 0, fontSize: 'var(--th-text-sm)', color: 'var(--th-muted)', lineHeight: 1.45 }

export function ProgramCard({ athlete }: { athlete: Athlete }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { membership, gym } = useAuth()
  const locale = currentLocale()
  const exercises = useExercises()
  const startDay = useStartProgramDay()
  const caps = useCapabilities()
  const programs = usePrograms()
  const assignment = useAssignment(caps.programs ? athlete.id : undefined)
  const next = useNextProgramDay(caps.programs ? athlete.id : undefined)
  const write = useProgramWrite()
  const [order, setOrder] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The athlete screen has no toast layer; a start that failed says so where it was tapped.
  const [draft, setDraft] = useState<ItemDraft | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const [startFailed, setStartFailed] = useState<string | null>(null)

  if (!caps.programs) return null
  const isOwner = membership?.role === 'owner'
  const exerciseOf = (id: string) => exercises.data?.find((e) => e.id === id)
  const own = programsFor(programs.data ?? [], athlete.id)
  const current = assignment.data ? own.find((p) => p.id === assignment.data?.programId) : undefined

  // Any coach may start a day: logging is everyone's, the forms are the owner's.
  async function start(program: ProgramTree, day: ProgramDayTree) {
    setStartFailed(null)
    try {
      const sessionId = await startDay.mutateAsync({
        program: { ...program, athleteId: athlete.id },
        day,
        today: todayIn(gym?.timezone ?? ''),
        title: dayLabel(t('programs.day'), day.position, day.name),
      })
      navigate(`/log/${sessionId}`)
    } catch {
      setStartFailed(day.id)
    }
  }

  async function saveOrder(programId: string, text: string) {
    const program = own.find((p) => p.id === programId)
    if (!program) return
    try {
      const sequence = parseSequence(text, program.days.map((d) => d.position))
      const state = await write.mutateAsync({ kind: 'assign', athleteId: athlete.id, programId, sequence })
      if (state === 'failed') setError(t('programs.writeFailed'))
      else {
        setOrder(null)
        setError(null)
      }
    } catch (caught) {
      const reason = caught instanceof Error ? caught.message : ''
      setError(reason.startsWith('no-day:') ? t('programs.noSuchDay', { day: reason.slice(7) }) : t('programs.badOrder'))
    }
  }

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-label={t('programs.title')}>
      <h2 style={{ ...muted, fontSize: 'var(--th-text-xs)', letterSpacing: 'var(--th-label-tracking)', textTransform: 'uppercase' }}>
        {t('programs.title')}
      </h2>
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {current && assignment.data ? (
            <>
              <strong>{current.name}</strong>
              <p className="num" style={muted}>
                {t('programs.order')}: {assignment.data.sequence.join('-')}
              </p>
              {next ? (
                <p style={{ ...muted, color: 'var(--th-signal)' }}>
                  {t('programs.nextDay', { day: dayLabel(t('programs.day'), next.day.position, next.day.name) })}
                </p>
              ) : null}
            </>
          ) : (
            <p style={muted}>{t('programs.noneAssigned')}</p>
          )}

          {isOwner && own.length > 0 ? (
            <div role="group" aria-label={t('programs.choose')} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {own.map((p) => (
                <Chip
                  key={p.id}
                  selected={p.id === current?.id}
                  onClick={() =>
                    void write.mutateAsync({
                      kind: 'assign',
                      athleteId: athlete.id,
                      programId: p.id,
                      sequence: p.days.map((d) => d.position),
                    })
                  }
                >
                  {p.athleteId === null ? `${p.name} · ${t('programs.general')}` : p.name}
                </Chip>
              ))}
            </div>
          ) : null}

          {isOwner && current ? (
            order === null ? (
              <Button variant="quiet" onClick={() => setOrder(assignment.data?.sequence.join('-') ?? '')}>
                {t('programs.changeOrder')}
              </Button>
            ) : (
              <>
                <Field label={t('programs.order')} hint={t('programs.orderHint')} error={error ?? undefined}>
                  <Input value={order} inputMode="numeric" onChange={(event) => setOrder(event.target.value)} />
                </Field>
                <Button variant="primary" loading={write.isPending} onClick={() => void saveOrder(current.id, order)}>
                  {t('common.save')}
                </Button>
              </>
            )
          ) : null}

          <Button variant="secondary" onClick={() => navigate(`/programs?athlete=${athlete.id}`)}>
            {isOwner ? t('programs.manage') : t('programs.view')}
          </Button>
          {!isOwner ? <p style={muted}>{t('programs.ownerOnly')}</p> : null}
        </div>
      </Card>

      {/* Every programme of this athlete, kept on their sheet — the owner's and the workouts
          saved «Ως πρόγραμμα» — day by day, each one tap from a workout. */}
      {own.map((program) => (
        <Card key={program.id}>
          <div data-testid="athlete-program" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <strong>
              {program.name}
              {program.athleteId === null ? ` · ${t('programs.general')}` : ''}
              {program.id === current?.id ? <span style={{ color: 'var(--th-signal)' }}> · {t('programs.inUse')}</span> : null}
            </strong>
            {program.days.map((day) => {
              const label = dayLabel(t('programs.day'), day.position, day.name)
              const isNext = program.id === current?.id && next?.day.id === day.id
              return (
                <div key={day.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontWeight: 700, fontSize: 'var(--th-text-sm)' }}>
                    {label}
                    {isNext ? <span style={{ color: 'var(--th-signal)' }}> — {t('programs.next')}</span> : null}
                  </span>
                  {day.items.length === 0 ? <p style={muted}>{t('programs.noItems')}</p> : null}
                  {day.items.map((item) => {
                    const text = [
                      exerciseName(exerciseOf(item.exerciseId), locale),
                      item.equipment ? t(`equipmentTypes.${item.equipment}`) : null,
                      targetText(item, locale),
                    ]
                      .filter(Boolean)
                      .join(' · ')
                    // A general one is changed in Προγράμματα: from here it would look like
                    // changing this athlete's alone.
                    return isOwner && program.athleteId !== null ? (
                      <button
                        key={item.id}
                        type="button"
                        className="th-tap num"
                        onClick={() => {
                          setSaveFailed(false)
                          setDraft({ day, item, exerciseId: item.exerciseId })
                        }}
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
                  {day.items.length > 0 ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="dumbbell"
                      loading={startDay.isPending && startDay.variables?.day.id === day.id}
                      disabled={startDay.isPending}
                      onClick={() => void start(program, day)}
                    >
                      {t('programs.startWorkout', { day: label })}
                    </Button>
                  ) : null}
                  {startFailed === day.id ? (
                    <p role="alert" style={{ ...muted, color: 'var(--th-danger)' }}>
                      {t('programs.startFailed')}
                    </p>
                  ) : null}
                </div>
              )
            })}
          </div>
        </Card>
      ))}

      <ItemSheet
        draft={draft}
        exerciseLabel={draft ? exerciseName(exerciseOf(draft.exerciseId), locale) : ''}
        tools={draft ? (exerciseOf(draft.exerciseId)?.equipmentOptions ?? []) : []}
        busy={write.isPending}
        failed={saveFailed}
        onClose={() => setDraft(null)}
        onSave={async (input) => {
          if (!draft?.item) return
          const state = await write.mutateAsync({ kind: 'updateItem', itemId: draft.item.id, patch: input })
          setSaveFailed(state === 'failed')
          if (state !== 'failed') setDraft(null)
        }}
      />
    </section>
  )
}

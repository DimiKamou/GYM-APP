import { useMemo, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import type { ProgramTree } from '@/data/repo/types'
import { shiftLocalDate } from '@/domain/calendar'
import { targetText, workoutLines, type ProgramDayChoice, type RecapContext } from '@/domain/recap'
import type { LocalDate, Uuid } from '@/domain/types'
import { Button, Card, Field, Sheet } from '@/ui'
import { workoutHeading } from '@/screens/history/HistoryViews'
import type { Workout } from '@/screens/history/workouts'

/**
 * The two ways an empty workout can start already filled, both offers and never fences:
 *
 *  - **a programme day** (013): the step after the athlete's last programme workout is selected,
 *    and the list has every other day of their programmes and of the general ones;
 *  - **an old day**: any workout of the last year, its exercises on the same tools, groups and
 *    supersets, nothing marked as done. Each set then starts on that day's set of the same
 *    number — a suggestion chip, never a prefilled value (see the Keypad).
 */

const line: CSSProperties = { margin: 0, fontSize: 'var(--th-text-sm)', color: 'var(--th-muted)', lineHeight: 1.45 }

const select: CSSProperties = {
  minHeight: 44,
  width: '100%',
  borderRadius: 'var(--th-r-sm)',
  border: '1px solid var(--th-line)',
  background: 'var(--th-surface-2)',
  color: 'var(--th-ink)',
  padding: '0 10px',
  fontSize: 'var(--th-text-md)',
}

export function ProgramDayOffer({
  choices,
  exerciseName,
  busy,
  onStart,
}: {
  choices: readonly ProgramDayChoice<ProgramTree>[]
  exerciseName: (id: Uuid) => string
  busy: boolean
  onStart: (choice: ProgramDayChoice<ProgramTree>) => void
}) {
  const { t } = useTranslation()
  // Null until touched, so the next day stays selected while the lists are still arriving.
  const [picked, setPicked] = useState<number | null>(null)
  const index = picked ?? choices.findIndex((c) => c.next)
  const choice = choices[index]
  const label = (c: ProgramDayChoice<ProgramTree>): string => {
    const text = `${c.program.name} · ${dayLabel(t('programs.day'), c.day.position, c.day.name)}`
    if (c.next) return `${text} (${t('programs.next')})`
    return c.program.athleteId === null ? `${text} (${t('programs.general')})` : text
  }
  return (
    <Card>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Field label={t('log.fromProgram')}>
          {({ id }) => (
            <select
              id={id}
              value={index < 0 ? '' : String(index)}
              onChange={(event) => setPicked(event.target.value === '' ? -1 : Number(event.target.value))}
              style={select}
            >
              {index < 0 ? <option value="">{t('log.pickProgramDay')}</option> : null}
              {choices.map((c, i) => (
                <option key={`${c.day.id}-${c.step ?? 'x'}`} value={i}>
                  {label(c)}
                </option>
              ))}
            </select>
          )}
        </Field>
        {choice?.day.items.map((item) => (
          <p key={item.id} className="num" style={line}>
            {exerciseName(item.exerciseId)} · {targetText(item)}
          </p>
        ))}
        {choice ? (
          <Button
            variant="primary"
            icon="plus"
            loading={busy}
            disabled={busy || choice.day.items.length === 0}
            onClick={() => onStart(choice)}
          >
            {t('log.startDay')}
          </Button>
        ) : null}
      </div>
    </Card>
  )
}

export function dayLabel(word: string, position: number, name: string | null): string {
  return `${word} ${position}${name?.trim() ? ` · ${name.trim()}` : ''}`
}

export function LoadOldDaySheet({
  open,
  onClose,
  workouts,
  ctx,
  names,
  today,
  busy,
  onLoad,
}: {
  open: boolean
  onClose: () => void
  workouts: readonly Workout[]
  ctx: RecapContext
  names: ReadonlyMap<Uuid, string>
  today: LocalDate
  busy: boolean
  onLoad: (workout: Workout) => void
}) {
  const { t } = useTranslation()
  const [shown, setShown] = useState(10)
  const yearAgo = shiftLocalDate(today, -365)
  const recent = useMemo(() => workouts.filter((w) => w.session.localDate >= yearAgo), [workouts, yearAgo])
  return (
    <Sheet open={open} onClose={onClose} title={t('log.loadOldDay')}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p style={line}>{t('log.loadOldDayHint')}</p>
        {recent.length === 0 ? <p style={line}>{t('log.noOldDays')}</p> : null}
        {recent.slice(0, shown).map((w) => (
          <Card key={w.session.id}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <strong style={{ fontSize: 'var(--th-text-sm)' }}>{workoutHeading(w, names, ctx.locale)}</strong>
              {workoutLines(w.blocks, w.sets, ctx).map((text, i) => (
                <p key={i} className="num" style={line}>
                  {text}
                </p>
              ))}
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => onLoad(w)}>
                {t('log.loadThis')}
              </Button>
            </div>
          </Card>
        ))}
        {recent.length > shown ? (
          <Button variant="ghost" onClick={() => setShown(shown + 10)}>
            {t('common.more')}
          </Button>
        ) : null}
      </div>
    </Sheet>
  )
}

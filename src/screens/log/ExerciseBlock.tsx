import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { useLastPerformance } from '@/data/hooks'
import { blockEquipment, STALL_WORKOUTS } from '@/domain/analytics'
import { formatLastPerformance, formatWeight, type Locale } from '@/domain/format'
import { setsSummary } from '@/domain/recap'
import type { Block, Equipment, Exercise, SetKind, Uuid, WorkoutSet } from '@/domain/types'
import { Button, Card, CategoryPill, Chip, Icon, Segmented } from '@/ui'
import { exerciseName } from '@/screens/log/ExercisePicker'
import { SetRow, type SetField } from '@/screens/log/SetRow'
import { offeredTools, withSmallBar } from '@/domain/equipment'

/**
 * One exercise inside the session: its name, what this athlete did last time, its sets.
 *
 * The last-time line is the reason this component exists rather than a bare list of rows. It
 * renders through `formatLastPerformance`, which is "80×8 · 12 Αυγ · Μαρία" — the number, the
 * date and the coach who wrote it, always all three. A bare "80×8" is worse than showing
 * nothing, because the coach reads it and loads a bar with it without being able to ask anyone
 * whether it was a warm-up, a top set or someone else's athlete.
 *
 * The implement rides on the same line, and the question is asked WITH this block's own: the
 * last time the athlete did this movement with dumbbells is not the number to load a barbell
 * with, and "40×8 · Αλτήρες" says so where "40×8" would not.
 */

export interface ExerciseBlockProps {
  block: Block & { sets: WorkoutSet[] }
  /** Undefined only while the catalogue is still loading. */
  exercise: Exercise | undefined
  athleteId: Uuid
  sessionId: Uuid
  locale: Locale
  onPickExercise: () => void
  onAddSet: () => void
  onRepeatLast: () => void
  onEditSet: (set: WorkoutSet, field: SetField) => void
  onDeleteSet: (set: WorkoutSet) => void
  onRemove: () => void
  /** The groups this exercise trains, primary first; chips appear when there is a choice (012). */
  groups?: ReadonlyArray<{ id: Uuid; name: string }>
  onSetGroup?: (groupId: Uuid | null) => void
  onSetTool?: (equipment: Equipment) => void
  /** 013 has run: «Μικρή μπάρα» is offered beside «Μπάρα», as in the picker and in Streamlit. */
  smallBar?: boolean
  /** The whole day's sets the last time, «60×12, 65×10, 70×8», on this exercise and tool. */
  lastDay?: string | null
  /** What the programme prescribes for this block (013): «3×12 · 60 kg». */
  target?: string | null
  /** «Από Πέμ 27 Αυγ: 60×12, 65×10» — the old day this block was loaded from. */
  fromOld?: string | null
  /** For an empty block: what its first set measures. */
  measure?: 'reps' | 'time'
  onMeasure?: (measure: 'reps' | 'time') => void
  folded?: boolean
  onToggleFold?: () => void
}

const head: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8 }

const nameButton: CSSProperties = {
  flex: '1 1 auto',
  minHeight: 44,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  padding: '0 6px',
  marginLeft: -6,
  borderRadius: 'var(--th-r-xs)',
  background: 'transparent',
  color: 'var(--th-ink)',
  fontSize: 'var(--th-text-md)',
  fontWeight: 700,
  textAlign: 'left',
}

const stallStyle: CSSProperties = {
  color: 'var(--th-danger)',
  background: 'var(--th-danger-soft)',
  borderRadius: 'var(--th-r-xs)',
  padding: '0 4px',
  fontWeight: 700,
}

const lastLine: CSSProperties = {
  margin: 0,
  fontSize: 'var(--th-text-sm)',
  color: 'var(--th-muted)',
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minHeight: 20,
}

const implementTag: CSSProperties = {
  flex: '0 0 auto',
  fontSize: 'var(--th-text-sm)',
  fontWeight: 500,
  color: 'var(--th-muted)',
}

const blockNote: CSSProperties = {
  margin: 0,
  fontSize: 'var(--th-text-sm)',
  color: 'var(--th-muted)',
  whiteSpace: 'pre-wrap',
}

const setList: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12 }

const actions: CSSProperties = { display: 'flex', gap: 8 }

/** The kind a new set takes: whatever this block is already logging, else the movement's own. */
export function blockSetKind(block: { sets: WorkoutSet[] }, exercise: Exercise | undefined): SetKind {
  const last = block.sets[block.sets.length - 1]
  return last?.kind ?? exercise?.defaultSetKind ?? 'weight_reps'
}

export function ExerciseBlock({
  block,
  exercise,
  athleteId,
  sessionId,
  locale,
  onPickExercise,
  onAddSet,
  onRepeatLast,
  onEditSet,
  onDeleteSet,
  onRemove,
  groups = [],
  onSetGroup,
  onSetTool,
  smallBar = false,
  lastDay,
  target,
  fromOld,
  measure,
  onMeasure,
  folded = false,
  onToggleFold,
}: ExerciseBlockProps) {
  const { t } = useTranslation()
  // Excluding this session is what stops "last time" from showing the set the coach just
  // logged two rows below, which reads as progress that has not happened.
  const last = useLastPerformance(athleteId, exercise?.id, sessionId, block.equipment)
  const name = exerciseName(exercise, locale)
  const hasSets = block.sets.length > 0
  // The implement of the NUMBERS on the "last time" line, which is the one they were matched
  // on. The PWA records no pick, so on a movement with a choice of implements this block's
  // history lookup runs on the fallback — and a barbell 80×8 printed with no implement beside
  // it is exactly the bare number a coach loads the wrong bar from.
  const implement = blockEquipment(block, exercise)
  // A choice of tools is asked, never guessed: nothing is preselected for «Bench Press», and
  // 40 kg of dumbbells must never read as 40 kg on the bar (CLAUDE.md).
  const tools = withSmallBar(
    exercise?.equipmentOptions && exercise.equipmentOptions.length >= 2 ? exercise.equipmentOptions : [],
    smallBar,
  )
  // An exercise from before 011 never said what it is done with, so any tool may be the right
  // correction — as in Streamlit. A list, not sixteen chips: it is a fix, not a choice made every set.
  const anyTool = exercise && !exercise.equipmentOptions ? withSmallBar(offeredTools(exercise), smallBar) : []
  const groupChoice = groups.length >= 2 && onSetGroup
  const chosenGroup = block.muscleGroupId ?? groups[0]?.id ?? null

  if (folded) {
    return (
      <Card onClick={onToggleFold} ariaLabel={`${name} — ${t('log.unfold')}`}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon name="check" size={18} />
          <strong style={{ flex: '1 1 auto' }}>{name}</strong>
          <span className="num" style={{ color: 'var(--th-muted)', fontSize: 'var(--th-text-sm)' }}>
            {setsSummary(block.sets, locale)}
          </span>
        </span>
      </Card>
    )
  }

  return (
    <Card>
      <div style={head}>
        {exercise ? <CategoryPill category={exercise.category} dotOnly /> : null}

        <button type="button" className="th-tap" style={nameButton} onClick={onPickExercise}>
          <span>{name || t('log.exercise')}</span>
          <Icon name="chevron" size={16} strokeWidth={2} />
        </button>

        {/* Shown only when this block departs from the exercise's own implement: that is the
            one case where the name alone would let 40 kg of dumbbells read as barbell work. */}
        {block.equipment ? <span style={implementTag}>{t(`equipmentTypes.${block.equipment}`)}</span> : null}

        {/* Removal is offered only for an EMPTY block. There is no `restoreBlock` in the
            repository, so removing a block with sets would be the one unrecoverable action on
            this screen — and the repair a coach actually needs (the sets are right, the
            exercise is wrong) is retargeting the block through the name button above, which
            keeps every set and its author.
            That is also what makes it safe to sit a thumb's width from the name button: while
            there is anything to lose, this control is disabled. */}
        <Button
          variant="dangerQuiet"
          size="sm"
          icon="trash"
          onClick={onRemove}
          disabled={hasSets}
          aria-label={hasSets ? t('log.removeBlocked') : `${t('log.removeExercise')} — ${name}`}
        />
      </div>

      <p style={lastLine}>
        {last.data ? (
          <>
            <span style={{ fontWeight: 700, color: 'var(--th-faint)' }}>{t('log.lastTime')}</span>
            <span className="num" style={{ color: 'var(--th-ink)', fontWeight: 600 }}>
              {formatLastPerformance(last.data, locale)}
              {implement ? ` · ${t(`equipmentTypes.${implement}`)}` : ''}
              {last.data.sameLoad && last.data.sameLoad.workouts >= 2 ? (
                <span
                  data-testid="same-load"
                  data-stall={last.data.sameLoad.workouts >= STALL_WORKOUTS ? 'true' : undefined}
                  style={
                    // Long enough on the same bar to be a decision: red, seen before the bar is loaded.
                    last.data.sameLoad.workouts >= STALL_WORKOUTS
                      ? { ...stallStyle }
                      : { color: 'var(--th-brand)', fontWeight: 700 }
                  }
                >
                  {' '}
                  {last.data.sameLoad.workouts >= STALL_WORKOUTS ? '⚠ ' : ''}
                  {t('log.sameLoad', {
                    count: last.data.sameLoad.workouts,
                    kg: formatWeight(last.data.sameLoad.kg, locale, { unit: true }),
                  })}
                </span>
              ) : null}
            </span>
          </>
        ) : (
          <span>{t('log.firstTime')}</span>
        )}
      </p>
      {(last.data?.previous ?? []).map((before, i) => (
        <p key={`${before.date}-${i}`} data-testid="previous" style={lastLine}>
          <span style={{ fontWeight: 700, color: 'var(--th-faint)' }}>{t('log.before')}</span>
          <span className="num" style={{ color: 'var(--th-ink)' }}>{formatLastPerformance(before, locale)}</span>
        </p>
      ))}

      {lastDay ? (
        <p className="num" style={{ ...lastLine, color: 'var(--th-ink)', fontWeight: 700 }}>
          {lastDay}
        </p>
      ) : null}

      {target ? (
        <p className="num" style={{ ...lastLine, color: 'var(--th-brand)', fontWeight: 600 }}>
          {t('log.target')}: {target}
        </p>
      ) : null}

      {fromOld ? <p className="num" style={lastLine}>{fromOld}</p> : null}

      {tools.length > 0 && onSetTool ? (
        <div role="group" aria-label={t('log.tool')} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {tools.map((tool) => (
            <Chip key={tool} selected={block.equipment === tool} onClick={() => onSetTool(tool)}>
              {t(`equipmentTypes.${tool}`)}
            </Chip>
          ))}
        </div>
      ) : null}

      {anyTool.length > 0 && onSetTool ? (
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 'var(--th-text-sm)', color: 'var(--th-muted)' }}>
          <span>{t('log.tool')}</span>
          <select
            value={block.equipment ?? exercise?.equipment ?? ''}
            onChange={(event) => onSetTool(event.target.value as Equipment)}
            style={{
              minHeight: 44,
              flex: '1 1 auto',
              borderRadius: 'var(--th-r-sm)',
              border: '1px solid var(--th-line)',
              background: 'var(--th-surface)',
              color: 'var(--th-ink)',
              padding: '0 10px',
              fontSize: 'var(--th-text-base)',
            }}
          >
            {anyTool.map((tool) => (
              <option key={tool} value={tool}>
                {t(`equipmentTypes.${tool}`)}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {groupChoice ? (
        <div role="group" aria-label={t('log.forGroup')} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {groups.map((group, i) => (
            <Chip
              key={group.id}
              selected={chosenGroup === group.id}
              onClick={() => onSetGroup?.(i === 0 ? null : group.id)}
            >
              {group.name}
            </Chip>
          ))}
        </div>
      ) : null}

      {!hasSets && onMeasure ? (
        <Segmented
          label={t('log.measure')}
          value={measure ?? 'reps'}
          options={[
            { value: 'reps', label: t('log.measureReps') },
            { value: 'time', label: t('log.measureTime') },
          ]}
          onChange={onMeasure}
        />
      ) : null}

      {/* Written by whoever logged the workout, about this workout — the pilot client lets a
          coach write it; here it is read, because a covering coach must not miss "πονάει ο
          ώμος, πήγαμε ελαφρύ" just because they hold a different phone. */}
      {block.note ? <p style={blockNote}>{block.note}</p> : null}

      {hasSets ? (
        <div style={setList}>
          {block.sets.map((set, index) => (
            <SetRow
              key={set.id}
              set={set}
              index={index + 1}
              exerciseName={name}
              locale={locale}
              onEdit={(field) => onEditSet(set, field)}
              onDelete={() => onDeleteSet(set)}
            />
          ))}
        </div>
      ) : (
        <p style={{ margin: 0, fontSize: 'var(--th-text-sm)', color: 'var(--th-faint)' }}>
          {t('log.noSets')}
        </p>
      )}

      <div style={actions}>
        <Button variant="secondary" icon="plus" onClick={onAddSet} disabled={!exercise}>
          {t('log.addSet')}
        </Button>
        {/* One tap for the commonest set in personal training: the same thing again. It clones
            the previous row outright rather than opening the pad on it. */}
        <Button variant="quiet" icon="copy" onClick={onRepeatLast} disabled={!hasSets}>
          {t('log.sameAsPrevious')}
        </Button>
      </div>

      {/* Folds the card to one line; moving on to the next exercise folds it by itself. */}
      {hasSets && onToggleFold ? (
        <Button variant="ghost" icon="check" onClick={onToggleFold}>
          {t('log.doneExercise')}
        </Button>
      ) : null}
    </Card>
  )
}

import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import type { ProgramDayTree } from '@/data/repo/types'
import { parseDecimal } from '@/domain/parseDecimal'
import type { Equipment, ProgramItem, Uuid } from '@/domain/types'
import { Button, Chip, Field, Input, Segmented, Sheet } from '@/ui'

/**
 * One exercise of a programme day, added or corrected. Shared by Προγράμματα and the athlete's
 * own sheet: a target is corrected with the athlete in front of you, not two screens away.
 */

const muted: CSSProperties = { margin: 0, fontSize: 'var(--th-text-sm)', color: 'var(--th-muted)', lineHeight: 1.45 }

export type ItemDraft = { day: ProgramDayTree; item?: ProgramItem; exerciseId: Uuid }

export type ItemInput = { equipment: Equipment | null; sets: number; reps: number | null; seconds: number | null; loadKg: number | null; note: string | null }

export function ItemSheet({
  draft,
  exerciseLabel,
  tools,
  busy,
  failed,
  onClose,
  onSave,
  onRemove,
}: {
  draft: ItemDraft | null
  exerciseLabel: string
  tools: readonly Equipment[]
  busy: boolean
  /** The last save was refused; said here where the caller has no toast layer. */
  failed?: boolean
  onClose: () => void
  onSave: (input: ItemInput) => Promise<void>
  onRemove?: () => void
}) {
  const item = draft?.item
  const key = draft ? `${draft.day.id}-${item?.id ?? draft.exerciseId}` : 'none'
  return (
    <Sheet open={draft !== null} onClose={onClose} title={exerciseLabel}>
      {draft ? <ItemForm key={key} item={item} tools={tools} busy={busy} failed={failed} onSave={onSave} onRemove={onRemove} /> : null}
    </Sheet>
  )
}

function ItemForm({
  item,
  tools,
  busy,
  failed,
  onSave,
  onRemove,
}: {
  item?: ProgramItem
  tools: readonly Equipment[]
  busy: boolean
  failed?: boolean
  onSave: (input: ItemInput) => Promise<void>
  onRemove?: () => void
}) {
  const { t } = useTranslation()
  const [measure, setMeasure] = useState<'reps' | 'time'>(item?.seconds ? 'time' : 'reps')
  const [sets, setSets] = useState(String(item?.sets ?? 3))
  const [count, setCount] = useState(String(item?.seconds ?? item?.reps ?? ''))
  const [kilos, setKilos] = useState(item?.loadKg != null ? String(item.loadKg).replace('.', ',') : '')
  const [tool, setTool] = useState<Equipment | null>(item?.equipment ?? (tools.length === 1 ? tools[0] : null))
  const [note, setNote] = useState(item?.note ?? '')
  const [error, setError] = useState<string | null>(null)

  async function save() {
    const setCount = Number.parseInt(sets, 10)
    const amount = count.trim() === '' ? null : Number.parseInt(count, 10)
    // A Greek coach types «62,5»; Number() would make it NaN (CLAUDE.md).
    const load = kilos.trim() === '' ? null : parseDecimal(kilos)
    if (!Number.isInteger(setCount) || setCount < 1 || setCount > 20) return setError(t('programs.badSets'))
    if (amount !== null && (!Number.isInteger(amount) || amount < 1)) return setError(t('programs.badAmount'))
    if (kilos.trim() !== '' && load === null) return setError(t('programs.badKilos'))
    setError(null)
    await onSave({
      equipment: tool,
      sets: setCount,
      reps: measure === 'reps' ? amount : null,
      seconds: measure === 'time' ? amount : null,
      loadKg: load,
      note: note.trim() || null,
    })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {tools.length >= 2 ? (
        <Field label={t('log.tool')}>
          {() => (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {tools.map((option) => (
                <Chip key={option} selected={tool === option} onClick={() => setTool(option)}>
                  {t(`equipmentTypes.${option}`)}
                </Chip>
              ))}
            </div>
          )}
        </Field>
      ) : null}
      <Segmented
        label={t('log.measure')}
        value={measure}
        options={[
          { value: 'reps', label: t('log.measureReps') },
          { value: 'time', label: t('log.measureTime') },
        ]}
        onChange={setMeasure}
      />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
        <Field label={t('programs.sets')}>
          <Input inputMode="numeric" value={sets} onChange={(event) => setSets(event.target.value)} />
        </Field>
        <Field label={measure === 'reps' ? t('log.reps') : t('log.seconds')}>
          <Input inputMode="numeric" value={count} onChange={(event) => setCount(event.target.value)} />
        </Field>
        <Field label={t('log.kg')}>
          <Input inputMode="decimal" value={kilos} onChange={(event) => setKilos(event.target.value)} />
        </Field>
      </div>
      <Field label={t('common.notes')}>
        <Input value={note} maxLength={240} onChange={(event) => setNote(event.target.value)} />
      </Field>
      {error ? <p role="status" style={{ ...muted, color: 'var(--th-danger)' }}>{error}</p> : null}
      {failed && !error ? <p role="alert" style={{ ...muted, color: 'var(--th-danger)' }}>{t('programs.writeFailed')}</p> : null}
      <Button variant="primary" loading={busy} disabled={busy} onClick={() => void save()}>
        {t('common.save')}
      </Button>
      {onRemove ? (
        <Button variant="dangerQuiet" icon="trash" onClick={onRemove}>
          {t('programs.removeItem')}
        </Button>
      ) : null}
    </div>
  )
}

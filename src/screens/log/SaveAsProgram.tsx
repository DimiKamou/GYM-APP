import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { usePrograms, useSaveWorkoutAsProgram } from '@/data/hooks'
import { itemsFromWorkout } from '@/domain/recap'
import type { SessionTree, Uuid } from '@/domain/types'
import { Button, Chip, Field, Input, Sheet, useToast } from '@/ui'
import { dayLabel } from '@/screens/log/StartFrom'

/**
 * «Ως πρόγραμμα»: the workout in front of the owner becomes a day of the athlete's programme —
 * of a new one, or the next day of one they have — without leaving the log. Owner only, like
 * every programme form: RLS refuses anyone else's write regardless (013's RESTRICTIVE policies).
 */

const muted: CSSProperties = { margin: 0, fontSize: 'var(--th-text-sm)', color: 'var(--th-muted)', lineHeight: 1.45 }

export function SaveAsProgramSheet({
  open,
  onClose,
  athleteId,
  session,
}: {
  open: boolean
  onClose: () => void
  athleteId: Uuid
  session: SessionTree
}) {
  const { t } = useTranslation()
  const toast = useToast()
  const programs = usePrograms()
  const save = useSaveWorkoutAsProgram()
  const own = (programs.data ?? []).filter((p) => p.athleteId === athleteId)
  // '' = a new programme.
  const [target, setTarget] = useState<Uuid | ''>('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | undefined>()
  const count = itemsFromWorkout(session.blocks).length

  async function submit(): Promise<void> {
    if (target === '' && name.trim() === '') {
      setError(t('programs.nameRequired'))
      return
    }
    try {
      const saved = await save.mutateAsync({ athleteId, blocks: session.blocks, programId: target || null, name })
      const title = own.find((p) => p.id === saved.programId)?.name ?? name.trim()
      toast.show({
        message: t('log.savedAsProgram', { day: dayLabel(t('programs.day'), saved.position, null), program: title, count }),
      })
      setName('')
      setTarget('')
      onClose()
    } catch {
      toast.show({ message: t('programs.writeFailed'), tone: 'danger' })
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={t('log.saveAsProgram')}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Field label={t('log.saveWhere')}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Chip selected={target === ''} onClick={() => setTarget('')}>
              {t('log.newProgram')}
            </Chip>
            {own.map((program) => (
              <Chip key={program.id} selected={target === program.id} onClick={() => setTarget(program.id)}>
                {t('log.newDayIn', {
                  program: program.name,
                  day: dayLabel(t('programs.day'), Math.max(0, ...program.days.map((d) => d.position)) + 1, null),
                })}
              </Chip>
            ))}
          </div>
        </Field>
        {target === '' ? (
          <Field label={t('programs.name')} error={error}>
            <Input
              value={name}
              maxLength={120}
              onChange={(event) => {
                setName(event.target.value)
                setError(undefined)
              }}
            />
          </Field>
        ) : null}
        <p style={muted}>{t('log.saveAsProgramHint')}</p>
        <Button variant="primary" block loading={save.isPending} disabled={save.isPending || count === 0} onClick={() => void submit()}>
          {t('log.saveAsProgram')}
        </Button>
      </div>
    </Sheet>
  )
}

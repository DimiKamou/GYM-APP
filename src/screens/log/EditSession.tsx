import { useEffect, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useAuth, useGymId } from '@/auth/useAuth'
import { useTeam, useUndoableSessionDelete, useUpdateSession, type UpdateSessionVars } from '@/data/hooks'
import { useOpenSessions } from '@/data/openSessions'
import { rescheduled } from '@/domain/reschedule'
import type { Session } from '@/domain/types'
import { todayIn } from '@/screens/calendar/WeekStrip'
import { afterSheetClosed, Button, Field, Input, Sheet, TextArea, useToast } from '@/ui'

/**
 * Correcting a workout itself — title, day, whose it was, the remark for the next coach — and
 * taking it away. Never who typed it: `logged_by` has no UPDATE path (see SessionHeader).
 */

type Removable = Pick<Session, 'id' | 'athleteId' | 'status'>

const NOTES_MAX = 2000

/** An open workout is cancelled, a finished one deleted: one soft delete, with a way back. */
export function useRemoveWorkout(): (session: Removable, onUndone?: () => void) => Promise<boolean> {
  const { t } = useTranslation()
  const toast = useToast()
  const gymId = useGymId()
  const { membership } = useAuth()
  const tabs = useOpenSessions(gymId, membership?.id ?? null)
  const undoable = useUndoableSessionDelete()

  return async (session, onUndone) => {
    const ref = { sessionId: session.id, athleteId: session.athleteId }
    const handle = await undoable.remove(ref)
    const undo = handle.undo
    if (!undo) {
      toast.show({ message: t('log.removeFailed'), tone: 'danger' })
      return false
    }
    tabs.close(session.id)
    toast.show({
      message: t(session.status === 'active' ? 'log.workoutCancelled' : 'log.workoutDeleted'),
      action: {
        label: t('common.undo'),
        onAction: () =>
          void undo().then((state) => {
            if (state === 'failed') toast.show({ message: t('log.restoreFailed'), tone: 'danger' })
            else onUndone?.()
          }),
      },
    })
    return true
  }
}

const row: CSSProperties = { display: 'flex', justifyContent: 'space-between', gap: 24, marginTop: 8 }

/** Under a past workout opened from the last three or the calendar: pencil and bin, far apart. */
export function PastWorkoutActions({ session, onClose }: { session: Session; onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const removeWorkout = useRemoveWorkout()
  const [busy, setBusy] = useState(false)

  async function remove(): Promise<void> {
    setBusy(true)
    if (await removeWorkout(session)) onClose()
    setBusy(false)
  }

  return (
    <div style={row}>
      <Button
        variant="secondary"
        icon="edit"
        onClick={() => {
          onClose()
          afterSheetClosed(() => navigate(`/log/${session.id}`))
        }}
      >
        {t('common.edit')}
      </Button>
      <Button variant="dangerQuiet" icon="trash" disabled={busy} onClick={() => void remove()}>
        {t(session.status === 'active' ? 'log.cancelShort' : 'common.delete')}
      </Button>
    </div>
  )
}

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

const twoUp: CSSProperties = { display: 'flex', gap: 10, width: '100%' }

export function EditSessionSheet({ open, onClose, session }: { open: boolean; onClose: () => void; session: Session }) {
  const { t } = useTranslation()
  const toast = useToast()
  const { gym } = useAuth()
  const team = useTeam()
  const update = useUpdateSession()
  const timeZone = gym?.timezone ?? 'Europe/Athens'
  const today = todayIn(timeZone)

  const [title, setTitle] = useState('')
  const [day, setDay] = useState('')
  const [credited, setCredited] = useState('')
  const [notes, setNotes] = useState('')

  // Primed on opening only: a refetch while the coach types must not take their words away.
  useEffect(() => {
    if (!open) return
    setTitle(session.title ?? '')
    setDay(session.localDate)
    setCredited(session.creditedTo && session.creditedTo !== session.loggedBy ? session.creditedTo : '')
    setNotes(session.notes ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session.id])

  const members = team.data ?? []
  const author = members.find((m) => m.id === session.loggedBy)?.displayName ?? '—'
  const latest = session.localDate > today ? session.localDate : today
  const badDay = !/^\d{4}-\d{2}-\d{2}$/.test(day) || day > latest

  async function save(): Promise<void> {
    // Only what changed: a stale sheet must not write old values over a colleague's.
    const patch: UpdateSessionVars['patch'] = {}
    if ((title.trim() || null) !== (session.title ?? null)) patch.title = title.trim() || null
    if ((notes.trim() || null) !== (session.notes?.trim() || null)) patch.notes = notes.trim() || null
    const was = session.creditedTo === session.loggedBy ? null : session.creditedTo
    if ((credited || null) !== (was ?? null)) patch.creditedTo = credited || null
    if (day !== session.localDate) Object.assign(patch, rescheduled(session, day, timeZone))
    if (Object.keys(patch).length > 0) {
      const state = await update
        .mutateAsync({ sessionId: session.id, athleteId: session.athleteId, patch })
        .catch(() => 'failed' as const)
      if (state === 'failed') {
        toast.show({ message: t('log.editFailed'), tone: 'danger' })
        return
      }
      toast.show({ message: t('log.edited') })
    }
    onClose()
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('log.editWorkout')}
      footer={
        <div style={twoUp}>
          <Button block onClick={onClose} disabled={update.isPending}>
            {t('common.cancel')}
          </Button>
          <Button block variant="primary" onClick={() => void save()} disabled={badDay} loading={update.isPending}>
            {t('common.save')}
          </Button>
        </div>
      }
    >
      <Field label={t('log.workoutTitle')}>
        <Input value={title} maxLength={160} onChange={(event) => setTitle(event.target.value)} />
      </Field>
      <Field label={t('common.date')} required>
        <Input type="date" value={day} max={latest} onChange={(event) => setDay(event.target.value)} />
      </Field>
      <Field label={t('log.creditedTo')} hint={t('log.creditedHint')}>
        {({ id }) => (
          <select id={id} value={credited} onChange={(event) => setCredited(event.target.value)} style={select}>
            <option value="">{t('log.creditedAsLogged', { name: author })}</option>
            {members
              .filter((m) => m.id !== session.loggedBy)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}
                </option>
              ))}
          </select>
        )}
      </Field>
      <Field label={t('log.sessionNotes')}>
        <TextArea value={notes} maxLength={NOTES_MAX} rows={3} onChange={(event) => setNotes(event.target.value)} />
      </Field>
    </Sheet>
  )
}

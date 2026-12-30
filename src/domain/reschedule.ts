import type { LocalDate, Session, Timestamp } from '@/domain/types'

const DAY_MS = 86_400_000

/** Minutes the zone's wall clock is ahead of UTC at that instant. */
function offsetMinutes(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(at))
  const of = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const wall = Date.UTC(of('year'), of('month') - 1, of('day'), of('hour'), of('minute'))
  return Math.round((wall - at) / 60_000)
}

/**
 * The columns that move a workout to another day. `started_at` moves and `local_date` follows it:
 * the server derives the day from the instant, so a day written alone would disagree with it. The
 * hour on the gym's clock is kept, across a change to summer time too, and the workout keeps its
 * length. Nothing lands in the future, where touch_updated_at() would clamp it anyway.
 * `_reschedule()` in streamlit/views/log.py is the same rule.
 */
export function rescheduled(
  session: Pick<Session, 'startedAt' | 'finishedAt' | 'localDate'>,
  day: LocalDate,
  timeZone: string,
  now: Date = new Date(),
): { localDate: LocalDate; startedAt: Timestamp; finishedAt?: Timestamp } {
  const from = Date.parse(session.startedAt)
  let to = from + Math.round((Date.parse(day) - Date.parse(session.localDate)) / DAY_MS) * DAY_MS
  to += (offsetMinutes(from, timeZone) - offsetMinutes(to, timeZone)) * 60_000
  const start = Math.min(to, now.getTime())
  const moved = { localDate: day, startedAt: new Date(start).toISOString() }
  if (!session.finishedAt) return moved
  const finish = Math.min(Date.parse(session.finishedAt) + (to - from), now.getTime())
  return { ...moved, finishedAt: new Date(Math.max(finish, start)).toISOString() }
}

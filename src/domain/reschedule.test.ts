import { describe, expect, it } from 'vitest'

import { rescheduled } from '@/domain/reschedule'

const NOW = new Date('2026-12-30T12:00:00Z')
const ATHENS = 'Europe/Athens'

describe('moving a workout to another day', () => {
  it('keeps the hour and the length', () => {
    const session = { startedAt: '2026-12-29T16:00:00Z', finishedAt: '2026-12-29T17:10:00Z', localDate: '2026-12-29' }
    expect(rescheduled(session, '2026-12-27', ATHENS, NOW)).toEqual({
      localDate: '2026-12-27',
      startedAt: '2026-12-27T16:00:00.000Z',
      finishedAt: '2026-12-27T17:10:00.000Z',
    })
  })

  it('keeps the gym’s hour across summer time, so a late workout stays on its day', () => {
    // 23:30 in winter Athens is 21:30Z; in summer it is 20:30Z. 24-hour days alone would land on the 11th.
    const session = { startedAt: '2026-12-10T21:30:00Z', finishedAt: null, localDate: '2026-12-10' }
    expect(rescheduled(session, '2026-07-10', ATHENS, NOW).startedAt).toBe('2026-07-10T20:30:00.000Z')
  })

  it('never lands in the future, nor finishes before it starts', () => {
    const session = { startedAt: '2026-12-28T18:00:00Z', finishedAt: '2026-12-28T19:00:00Z', localDate: '2026-12-28' }
    expect(rescheduled(session, '2026-12-30', ATHENS, NOW)).toEqual({
      localDate: '2026-12-30',
      startedAt: NOW.toISOString(),
      finishedAt: NOW.toISOString(),
    })
  })
})

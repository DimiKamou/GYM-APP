import { describe, expect, it } from 'vitest'

import { groupByRecency, recencyOf } from '@/domain/roster'

describe('the roster by recency', () => {
  it('cuts at today, seven days and thirty', () => {
    const on = (last: string | null) => recencyOf(last, '2026-12-30')
    expect([on('2026-12-30'), on('2026-12-29'), on('2026-12-23'), on('2026-12-22'), on('2026-11-30'), on('2026-11-29'), on(null)]).toEqual(
      ['today', 'week', 'week', 'month', 'month', 'longAgo', 'never'],
    )
  })

  it('reads a workout dated ahead as today, not as long ago', () => {
    expect(recencyOf('2026-12-31', '2026-12-30')).toBe('today')
  })

  it('keeps the order inside a group and drops the empty ones', () => {
    const last = new Map([['a', '2026-12-29'], ['c', '2026-12-28'], ['b', null]])
    const groups = groupByRecency([{ id: 'a' }, { id: 'b' }, { id: 'c' }], last, '2026-12-30')
    expect(groups.map((g) => [g.recency, g.athletes.map((a) => a.id)])).toEqual([
      ['week', ['a', 'c']],
      ['never', ['b']],
    ])
  })
})

import { describe, expect, it } from 'vitest'

import type { OutboxOp } from '@/data/outbox'
import { queryClient } from '@/data/queryClient'
import { allRows, rowsForIds, withPending } from '@/data/repo/supabase'

const op = (kind: OutboxOp['kind'], entityId: string, payload: Record<string, unknown> = {}): OutboxOp => ({
  opId: `op-${entityId}`,
  kind,
  entityId,
  payload,
  seq: 1,
  tries: 0,
  clientAt: '2026-03-09T10:00:00Z',
})

describe('reads longer than one answer', () => {
  const table = Array.from({ length: 2_300 }, (_, i) => ({ id: `s${i}`, block: `b${i % 230}` }))

  it('reads past the server’s row limit', async () => {
    const page = async (from: number, to: number) => ({ data: table.slice(from, to + 1), error: null })
    expect(await allRows(page, (row) => row.id)).toHaveLength(2_300)
  })

  it('never puts more than a hundred ids in one URL, and loses none', async () => {
    const asked: number[] = []
    const ids = Array.from({ length: 230 }, (_, i) => `b${i}`)
    const got = await rowsForIds(
      ids,
      async (chunk, from, to) => {
        asked.push(chunk.length)
        return { data: table.filter((r) => chunk.includes(r.block)).slice(from, to + 1), error: null }
      },
      (row) => row.id,
    )
    expect(Math.max(...asked)).toBe(100)
    expect(new Set(got).size).toBe(2_300)
  })
})

describe('unsent writes over the server’s rows', () => {
  const mine = (payload: Record<string, unknown>) => payload.block_id === 'b1'

  it('keeps a set the server has not heard of, and only in its own block', () => {
    const rows = withPending(
      [{ id: 'a', reps: 8 }],
      [op('sets.upsert', 'b', { block_id: 'b1', reps: 9 }), op('sets.upsert', 'c', { block_id: 'other' })],
      'sets',
      mine,
    )
    expect(rows.map((r) => [r.id, r.reps])).toEqual([['a', 8], ['b', 9]])
  })

  it('applies an edit, a delete and its undo', () => {
    const stored = [{ id: 'a', reps: 8 }, { id: 'b', reps: 5 }]
    const edited = [op('sets.upsert', 'a', { reps: 10 }), op('sets.delete', 'b')]
    expect(withPending(stored, edited, 'sets', mine)).toEqual([{ id: 'a', reps: 10 }])
    expect(withPending(stored, [...edited, op('sets.upsert', 'b', { deleted_at: null })], 'sets', mine)).toHaveLength(2)
  })
})

it('runs a write while the phone is offline, so it reaches the outbox', () => {
  expect(queryClient.getDefaultOptions().mutations?.networkMode).toBe('always')
})

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { GYM_CATALOGUE, withGymCatalogue } from '@/data/repo/gymCatalogue'
import { buildSeed } from '@/data/repo/seed'

const list = (text: string) => text.split(',').filter(Boolean)

describe('the demo’s copy of the gym’s exercise list', () => {
  it('is 011’s list, row for row', () => {
    const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/011_powerhouse_catalogue.sql'), 'utf8')
    const body = sql.split('-- @@CATALOGUE@@')[1].split('-- @@END@@')[0]
    const row = /\(\d+, '([^']+)', '\{([^}]*)\}', '(\w+)', '(\w+)', (\d+), '([^']+)', '\{([^}]*)\}', (?:null|'[^']*-0*(\d+)')\)/g
    const fromSql = Array.from(body.matchAll(row), (m) => ({
      name: m[1],
      options: list(m[2]),
      kind: m[3],
      category: m[4],
      rest: Number(m[5]),
      primary: m[6],
      secondary: list(m[7]),
      ...(m[8] ? { continues: Number(m[8]) } : {}),
    }))
    expect(fromSql).toHaveLength(77)
    expect(GYM_CATALOGUE).toEqual(fromSql)
  })

  it('leaves no workout pointing at an exercise that is gone, and says which tool each used', () => {
    const seed = withGymCatalogue(buildSeed({ today: '2026-08-30' }))
    const ids = seed.exercises.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const block of seed.blocks) {
      expect(ids).toContain(block.exerciseId)
      expect(block.equipment).not.toBeNull()
    }
    const primaries = new Set(seed.exerciseMuscles.filter((l) => l.role === 'primary').map((l) => l.exerciseId))
    expect(ids.filter((id) => !primaries.has(id))).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'

import { BASE_TOOLS, offeredTools, withSmallBar } from '@/domain/equipment'

describe('the tools a block may be changed to', () => {
  it('is the exercise’s own list when it has one', () => {
    expect(offeredTools({ equipment: 'barbell', equipmentOptions: ['barbell', 'dumbbell', 'smith'] })).toEqual([
      'barbell',
      'dumbbell',
      'smith',
    ])
  })

  it('is every tool, its own first, for an exercise from before 011 — as Streamlit offers', () => {
    const tools = offeredTools({ equipment: 'dumbbell', equipmentOptions: null })
    expect(tools[0]).toBe('dumbbell')
    expect(new Set(tools)).toEqual(new Set(BASE_TOOLS))
    expect(tools).not.toContain('small_barbell')
  })

  it('offers the small bar right after the bar once 013 has run, and never twice', () => {
    expect(withSmallBar(['dumbbell', 'barbell', 'smith'], true)).toEqual(['dumbbell', 'barbell', 'small_barbell', 'smith'])
    expect(withSmallBar(['dumbbell', 'barbell'], false)).toEqual(['dumbbell', 'barbell'])
    expect(withSmallBar(['dumbbell'], true)).toEqual(['dumbbell'])
    expect(withSmallBar(['barbell', 'small_barbell'], true)).toEqual(['barbell', 'small_barbell'])
  })
})

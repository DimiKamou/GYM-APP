import type { Equipment } from '@/domain/types'

/**
 * Every tool an exercise can be written down with — the small bar aside: it is offered beside
 * «Μπάρα» once 013 has run, never stored as an exercise's own tool. Streamlit's BASE_TOOLS.
 */
export const BASE_TOOLS: readonly Equipment[] = [
  'barbell',
  'dumbbell',
  'machine',
  'cable',
  'bodyweight',
  'cardio',
  'kettlebell',
  'smith',
  'ez_bar',
  'trap_bar',
  'sandbag',
  'bosu',
  'box',
  'equalizer',
  'other',
]

/**
 * The tools a block of this exercise may be changed to, as Streamlit's `offered_tools`: its own
 * list (011); for an exercise from before 011, which never said, every tool with its own first.
 */
export function offeredTools(
  exercise: { equipment: Equipment; equipmentOptions?: readonly Equipment[] | null } | undefined,
): Equipment[] {
  if (!exercise) return []
  if (exercise.equipmentOptions && exercise.equipmentOptions.length > 0) return [...exercise.equipmentOptions]
  return [exercise.equipment, ...BASE_TOOLS.filter((tool) => tool !== exercise.equipment)]
}

/** «Μικρή μπάρα» right after «Μπάρα» once 013 has run — offered, never stored as an exercise's tool. */
export function withSmallBar(tools: readonly Equipment[], enabled: boolean): Equipment[] {
  if (!enabled || !tools.includes('barbell') || tools.includes('small_barbell')) return [...tools]
  const at = tools.indexOf('barbell') + 1
  return [...tools.slice(0, at), 'small_barbell', ...tools.slice(at)]
}

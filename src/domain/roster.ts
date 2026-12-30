import type { LocalDate } from '@/domain/types'

/**
 * The roster in categories, by how long ago each athlete trained. Read off the workouts, so
 * nobody has to file anyone: whoever has been missing for a month is a list of their own instead
 * of a name between two others. `streamlit/lib/roster.py` is the same rule.
 */
export const RECENCY = ['today', 'week', 'month', 'longAgo', 'never'] as const
export type Recency = (typeof RECENCY)[number]

const DAY_MS = 86_400_000

export function recencyOf(last: LocalDate | null, today: LocalDate): Recency {
  if (last === null) return 'never'
  // Both parse as UTC midnight, so the difference is whole days whatever the phone's zone.
  const days = Math.round((Date.parse(today) - Date.parse(last)) / DAY_MS)
  if (days <= 0) return 'today'
  if (days <= 7) return 'week'
  return days <= 30 ? 'month' : 'longAgo'
}

/** Most recent first, each group keeping the order it came in; empty groups are left out. */
export function groupByRecency<T extends { id: string }>(
  athletes: readonly T[],
  last: ReadonlyMap<string, LocalDate | null>,
  today: LocalDate,
): Array<{ recency: Recency; athletes: T[] }> {
  return RECENCY.map((recency) => ({
    recency,
    athletes: athletes.filter((a) => recencyOf(last.get(a.id) ?? null, today) === recency),
  })).filter((group) => group.athletes.length > 0)
}

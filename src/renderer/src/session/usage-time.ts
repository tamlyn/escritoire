import type { PlanLimit } from '../../../shared/agent'

const minute = 60_000
const fiveHours = 5 * 60 * minute
// Early in the window a single busy turn makes any rate look unsustainable.
const minProjectionTime = 60 * minute

export function cacheCountdown(at: number, ttl: number, now: number): string {
  const remaining = at + ttl - Math.max(at, now)
  if (remaining <= 0) return 'Cold'
  if (remaining < minute) return '<1m'
  // Allow the first second for a freshly reported request to reach the renderer.
  const displayed = ttl - remaining < 1000 ? ttl : remaining
  return `${Math.floor(displayed / minute)}m`
}

export function fiveHourWarning(limit: PlanLimit | undefined, now: number): 'low' | 'projected' | undefined {
  if (!limit || (limit.resetsAt !== null && limit.resetsAt <= now)) return undefined
  if (limit.usedPercent > 90) return 'low'
  if (limit.resetsAt === null) return undefined

  const elapsed = fiveHours - (limit.resetsAt - now)
  // Extrapolate the average rate since the window started.
  if (elapsed >= minProjectionTime && limit.usedPercent / 100 > elapsed / fiveHours) return 'projected'
}

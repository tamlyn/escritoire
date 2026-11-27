import { describe, expect, it } from 'vitest'
import { cacheCountdown, fiveHourWarning } from './usage-time'

const minute = 60_000
const request = 100 * minute

describe('prompt cache countdown', () => {
  it.each([
    [0, '60m'],
    [minute - 1000, '59m'],
    [minute, '59m'],
    [59 * minute, '1m'],
    [59 * minute + 15_000, '<1m'],
    [60 * minute, 'Cold'],
  ])('shows %s ms after a fresh one-hour request as %s', (elapsed, label) => {
    expect(cacheCountdown(request, 60 * minute, request + elapsed)).toBe(label)
  })
})

describe('five-hour allowance warning', () => {
  const start = 0
  const limit = (usedPercent: number) => ({ label: 'Current session', usedPercent, resetsAt: start + 300 * minute })

  it('projects exhaustion only when the rate would use the allowance before reset', () => {
    expect(fiveHourWarning(limit(39), 120 * minute)).toBeUndefined()
    expect(fiveHourWarning(limit(40), 120 * minute)).toBeUndefined()
    expect(fiveHourWarning(limit(41), 120 * minute)).toBe('projected')
  })

  it('waits for an hour of the window before projecting', () => {
    expect(fiveHourWarning(limit(2), 3 * minute)).toBeUndefined()
    expect(fiveHourWarning(limit(50), 59 * minute)).toBeUndefined()
    expect(fiveHourWarning(limit(21), 60 * minute)).toBe('projected')
  })

  it('shows low allowance below 10%, overriding a projected warning', () => {
    expect(fiveHourWarning(limit(89.9), 285 * minute)).toBeUndefined()
    expect(fiveHourWarning(limit(90), 285 * minute)).toBeUndefined()
    expect(fiveHourWarning(limit(90.1), 285 * minute)).toBe('low')
    expect(fiveHourWarning(limit(90.1), 120 * minute)).toBe('low')
    expect(fiveHourWarning(limit(99), 300 * minute)).toBeUndefined()
  })
})

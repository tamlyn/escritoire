import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changedOnDiskMessage } from '../../../shared/files'
import { FileDocument } from './file-document'

/** A file on disk that refuses a write whose expected text isn't there, as main does. */
function fakeDisk(text: string) {
  const disk = {
    text,
    writes: [] as string[],
    failNext: null as Error | null,
    /** Resolves the write in progress, when held. */
    release: null as (() => void) | null,
    hold: false,
    port: {
      write: async (next: string, expected: string) => {
        if (disk.hold) await new Promise<void>((resolve) => { disk.release = resolve })
        if (disk.failNext) {
          const error = disk.failNext
          disk.failNext = null
          throw error
        }
        if (disk.text !== expected && disk.text !== next) throw new Error(changedOnDiskMessage)
        disk.writes.push(next)
        disk.text = next
      },
      read: async () => disk.text,
    },
  }
  return disk
}

let applied: string[]
let errors: (string | null)[]

beforeEach(() => {
  vi.useFakeTimers()
  applied = []
  errors = []
})

afterEach(() => { vi.useRealTimers() })

function open(disk: ReturnType<typeof fakeDisk>) {
  return new FileDocument(disk.text, {
    path: 'a.txt',
    port: disk.port,
    apply: (text) => applied.push(text),
    onError: (message) => errors.push(message),
    saveDelayMs: 500,
  })
}

describe('FileDocument', () => {
  it('saves once typing stops', async () => {
    const disk = fakeDisk('a')
    const file = open(disk)
    file.edited('ab')
    await vi.advanceTimersByTimeAsync(300)
    file.edited('abc')
    await vi.advanceTimersByTimeAsync(499)
    expect(disk.writes).toEqual([])

    await vi.advanceTimersByTimeAsync(1)
    expect(disk.writes).toEqual(['abc'])
    expect(applied).toEqual(['abc'])
  })

  it('applies a change on disk while there are no edits', () => {
    const file = open(fakeDisk('a'))
    file.diskChanged('from agent')
    expect(applied).toEqual(['from agent'])
  })

  it('keeps an edit typed during a save, and saves it from what the first save wrote', async () => {
    const disk = fakeDisk('a')
    const file = open(disk)
    disk.hold = true
    file.edited('ab')
    const saving = file.save()
    await vi.advanceTimersByTimeAsync(0)
    file.edited('abc')
    file.diskChanged('ab')
    disk.hold = false
    disk.release!()
    await saving
    await file.save()

    expect(disk.writes).toEqual(['ab', 'abc'])
    // Not the first save's text, which would undo the edit typed during it.
    expect(applied).toEqual(['abc'])
    expect(errors).toEqual([null, null])
  })

  it('reports a conflict when the disk changes under an unsaved edit, and keeps the edit', async () => {
    const disk = fakeDisk('a')
    const file = open(disk)
    file.edited('mine')
    disk.text = 'theirs'
    file.diskChanged('theirs')
    expect(errors).toEqual([changedOnDiskMessage])

    await expect(file.flush()).rejects.toThrow("Couldn't save a.txt")
    expect(disk.text).toBe('theirs')
    expect(applied).toEqual([])
  })

  it('retries a failed save with the next one, clearing the error once it succeeds', async () => {
    const disk = fakeDisk('a')
    const file = open(disk)
    disk.failNext = new Error('Connection lost')
    file.edited('ab')
    await expect(file.flush()).rejects.toThrow()
    expect(errors).toEqual(['Connection lost'])

    await file.flush()
    expect(disk.writes).toEqual(['ab'])
    expect(errors.at(-1)).toBeNull()
  })

  it('treats a retry of a write that landed but whose reply was lost as saved', async () => {
    const disk = fakeDisk('a')
    const file = open(disk)
    file.edited('ab')
    // Main wrote it, then the connection dropped before the reply.
    disk.text = 'ab'
    disk.failNext = new Error('Connection lost')
    await file.save()

    await file.flush()
    expect(errors.at(-1)).toBeNull()
  })

  it('saves at once when flushed, without waiting for the delay', async () => {
    const disk = fakeDisk('a')
    const file = open(disk)
    file.edited('ab')
    await file.flush()
    expect(disk.writes).toEqual(['ab'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(disk.writes).toEqual(['ab'])
  })
})

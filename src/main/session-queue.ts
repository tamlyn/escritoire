import { randomUUID } from 'node:crypto'
import type { QueuedMessage, UserInput } from '../shared/agent'

export type QueueClock = {
  now(): number
  /** Returns a function that cancels the wake-up. */
  after(ms: number, wake: () => void): () => void
}

export const systemClock = (now: () => number = Date.now): QueueClock => ({
  now,
  after(ms, wake) {
    const timer = setTimeout(wake, ms)
    return () => clearTimeout(timer)
  },
})

export type SessionQueueDeps = {
  clock: QueueClock
  working: () => boolean
  /** Asked at each decision, since the run starts lazily and is replaced after a failure. */
  takesMessagesMidTurn: () => boolean
  deliver: (input: UserInput) => void
  changed: (queued: QueuedMessage[]) => void
}

// A timer stands still while the computer sleeps, so a far-off time is checked each minute.
const maxWaitMs = 60_000

/**
 * A session's messages waiting to go to its run, which the user can see, edit
 * and cancel, and the rules for when each goes. The head goes once the turn
 * ends (whatever ended it, including an interruption or a failure), unless a
 * client is editing it or its time hasn't come. An agent that takes messages
 * mid-turn is given every ready message while one of its tools runs, to add to
 * the turn when the tool finishes, as Claude Code's CLI does.
 */
export class SessionQueue {
  private queue: QueuedMessage[] = []
  /** Queued messages a client is editing, which wait until it finishes. */
  private readonly held = new Set<string>()
  /** The current turn's tool calls still running, not counting subagents'. */
  private readonly runningTools = new Set<string>()
  private cancelWake: (() => void) | undefined
  private releasing = false
  private releaseAgain = false
  private disposed = false

  constructor(private readonly deps: SessionQueueDeps) {}

  get messages(): readonly QueuedMessage[] {
    return this.queue
  }

  /** Goes at once if nothing is running or waiting; otherwise it waits behind them. */
  send(input: UserInput): void {
    if (!this.deps.working() && this.queue.length === 0) {
      this.deps.deliver(input)
      return
    }
    this.setQueue([...this.queue, { ...input, id: randomUUID() }])
    this.release()
  }

  /** Waits for `sendAt` as well as its turn, as when continuing once a usage limit resets. */
  schedule(input: UserInput, sendAt: number): void {
    this.setQueue([...this.queue, { ...input, id: randomUUID(), sendAt }])
    this.release()
  }

  /** False if the message has already gone to the run. */
  edit(id: string, text: string): boolean {
    if (!this.queue.some((message) => message.id === id)) return false
    this.setQueue(this.queue.map((message) => (message.id === id ? { ...message, text } : message)))
    return true
  }

  cancel(id: string): void {
    this.held.delete(id)
    this.setQueue(this.queue.filter((message) => message.id !== id))
    // Messages sent while it waited for its time were queued behind it.
    this.release()
  }

  setHeld(id: string, held: boolean): void {
    if (!held) {
      this.held.delete(id)
      this.release()
    } else if (this.queue.some((message) => message.id === id)) {
      this.held.add(id)
    }
  }

  /** Called after the session's view has the new status. */
  statusChanged(): void {
    // An interrupted turn leaves its tools without results.
    if (!this.deps.working()) this.runningTools.clear()
    this.release()
  }

  toolStarted(id: string): void {
    if (!this.deps.working()) return
    this.runningTools.add(id)
    this.release()
  }

  toolFinished(id: string): void {
    this.runningTools.delete(id)
  }

  /** Nothing is delivered afterwards. */
  dispose(): void {
    this.disposed = true
    this.cancelWake?.()
  }

  private setQueue(queue: QueuedMessage[]): void {
    this.queue = queue
    this.deps.changed(queue)
  }

  /**
   * The one place that decides what goes. Delivering can make the run report
   * events synchronously, which call back in here; they're handled once the
   * current pass ends rather than nested inside it.
   */
  private release(): void {
    if (this.disposed) return
    if (this.releasing) {
      this.releaseAgain = true
      return
    }
    this.releasing = true
    try {
      do {
        this.releaseAgain = false
        this.releaseReady()
      } while (this.releaseAgain && !this.disposed)
    } finally {
      this.releasing = false
    }
  }

  private releaseReady(): void {
    this.cancelWake?.()
    this.cancelWake = undefined
    const midTurn = this.deps.working()
    if (midTurn && !(this.deps.takesMessagesMidTurn() && this.runningTools.size > 0)) return
    do {
      const [next, ...rest] = this.queue
      if (!next || this.held.has(next.id)) return
      const wait = (next.sendAt ?? 0) - this.deps.clock.now()
      if (wait > 0) {
        this.cancelWake = this.deps.clock.after(Math.min(wait, maxWaitMs), () => this.release())
        return
      }
      this.setQueue(rest)
      this.deps.deliver({ text: next.text, images: next.images })
    } while (midTurn && !this.disposed)
  }
}

import { describe, expect, it } from 'vitest'
import type { UserInput } from '../shared/agent'
import { type QueueClock, SessionQueue } from './session-queue'

class ManualClock implements QueueClock {
  private time = 0
  private wakes: { at: number; wake: () => void }[] = []

  now = () => this.time

  after(ms: number, wake: () => void): () => void {
    const entry = { at: this.time + ms, wake }
    this.wakes.push(entry)
    return () => { this.wakes = this.wakes.filter((other) => other !== entry) }
  }

  advance(ms: number): void {
    const until = this.time + ms
    for (;;) {
      const due = this.wakes.filter((entry) => entry.at <= until).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      this.wakes = this.wakes.filter((entry) => entry !== due)
      this.time = due.at
      due.wake()
    }
    this.time = until
  }

  get pending(): number {
    return this.wakes.length
  }
}

const say = (text: string): UserInput => ({ text, images: [] })

/** A run that starts working as soon as it's given a message, as both adapters do. */
function setup({ midTurn = false } = {}) {
  const clock = new ManualClock()
  const delivered: string[] = []
  const changes: string[][] = []
  let working = false
  let onDeliver = () => {}
  const queue: SessionQueue = new SessionQueue({
    clock,
    working: () => working,
    takesMessagesMidTurn: () => midTurn,
    deliver: (input) => {
      delivered.push(input.text)
      working = true
      onDeliver()
    },
    changed: (queued) => changes.push(queued.map((message) => message.text)),
  })
  const endTurn = () => {
    working = false
    queue.statusChanged()
  }
  return {
    clock, queue, delivered, changes, endTurn,
    setOnDeliver: (callback: () => void) => { onDeliver = callback },
    idOf: (text: string) => queue.messages.find((message) => message.text === text)!.id,
  }
}

describe('SessionQueue', () => {
  it('sends at once when idle, without queueing', () => {
    const { queue, delivered, changes } = setup()
    queue.send(say('Hello'))
    expect(delivered).toEqual(['Hello'])
    expect(changes).toEqual([])
  })

  it('delivers in order, one per turn', () => {
    const { queue, delivered, endTurn } = setup()
    queue.send(say('First'))
    queue.send(say('Second'))
    queue.send(say('Third'))
    expect(delivered).toEqual(['First'])
    endTurn()
    expect(delivered).toEqual(['First', 'Second'])
    endTurn()
    expect(delivered).toEqual(['First', 'Second', 'Third'])
    expect(queue.messages).toEqual([])
  })

  it('reports the queue changing before delivering from it', () => {
    const { queue, changes, setOnDeliver, endTurn } = setup()
    queue.send(say('First'))
    queue.send(say('Second'))
    let seenAtDelivery: string[] | undefined
    setOnDeliver(() => { seenAtDelivery = changes.at(-1) })
    endTurn()
    expect(seenAtDelivery).toEqual([])
  })

  describe('holds', () => {
    it('blocks the held head and what waits behind it until released', () => {
      const { queue, delivered, endTurn, idOf } = setup()
      queue.send(say('First'))
      queue.send(say('Second'))
      queue.send(say('Third'))
      queue.setHeld(idOf('Second'), true)
      endTurn()
      expect(delivered).toEqual(['First'])
      expect(queue.edit(idOf('Second'), 'Second, edited')).toBe(true)
      queue.setHeld(idOf('Second, edited'), false)
      expect(delivered).toEqual(['First', 'Second, edited'])
    })

    it('reports an edit that arrives after the message went', () => {
      const { queue, endTurn, idOf } = setup()
      queue.send(say('First'))
      queue.send(say('Second'))
      const id = idOf('Second')
      endTurn()
      queue.setHeld(id, true)
      expect(queue.edit(id, 'Too late')).toBe(false)
    })

    it('forgets a hold once its message is cancelled', () => {
      const { queue, delivered, endTurn, idOf } = setup()
      queue.send(say('First'))
      queue.send(say('Second'))
      const id = idOf('Second')
      queue.setHeld(id, true)
      queue.cancel(id)
      queue.send(say('Third'))
      endTurn()
      expect(delivered).toEqual(['First', 'Third'])
    })

    it('arms no timer for a held scheduled head until released', () => {
      const { queue, clock, delivered, idOf } = setup()
      queue.schedule(say('continue'), 30_000)
      const id = idOf('continue')
      queue.setHeld(id, true)
      clock.advance(30_000)
      expect(delivered).toEqual([])
      expect(clock.pending).toBe(0)
      queue.setHeld(id, false)
      expect(delivered).toEqual(['continue'])
    })
  })

  describe('due times', () => {
    it('waits for its time, and holds what is sent meanwhile behind it', () => {
      const { queue, clock, delivered, endTurn } = setup()
      queue.schedule(say('continue'), 150_000)
      queue.send(say('And then'))
      clock.advance(149_999)
      expect(delivered).toEqual([])
      clock.advance(1)
      expect(delivered).toEqual(['continue'])
      endTurn()
      expect(delivered).toEqual(['continue', 'And then'])
    })

    it('checks each minute, so a wake from sleep sends it within a minute', () => {
      const { queue, clock, delivered } = setup()
      queue.schedule(say('continue'), 10 * 60_000)
      expect(clock.pending).toBe(1)
      clock.advance(60_000)
      expect(delivered).toEqual([])
      expect(clock.pending).toBe(1)
    })

    it('cancels the timer with the scheduled head, and sends what waited behind it', () => {
      const { queue, clock, delivered, idOf } = setup()
      queue.schedule(say('continue'), 150_000)
      queue.send(say('Now'))
      queue.cancel(idOf('continue'))
      expect(delivered).toEqual(['Now'])
      expect(clock.pending).toBe(0)
    })

    it('waits for its turn as well as its time', () => {
      const { queue, clock, delivered, endTurn } = setup()
      queue.send(say('Working'))
      queue.schedule(say('continue'), 1_000)
      clock.advance(5_000)
      expect(delivered).toEqual(['Working'])
      endTurn()
      expect(delivered).toEqual(['Working', 'continue'])
    })
  })

  describe('mid-turn', () => {
    it('hands every ready message over while a tool runs', () => {
      const { queue, delivered } = setup({ midTurn: true })
      queue.send(say('Start'))
      queue.send(say('One'))
      queue.send(say('Two'))
      expect(delivered).toEqual(['Start'])
      queue.toolStarted('tool')
      expect(delivered).toEqual(['Start', 'One', 'Two'])
    })

    it('stays eligible until the last of two running tools finishes', () => {
      const { queue, delivered } = setup({ midTurn: true })
      queue.send(say('Start'))
      queue.toolStarted('a')
      queue.toolStarted('b')
      queue.toolFinished('a')
      queue.send(say('During b'))
      expect(delivered).toEqual(['Start', 'During b'])
      queue.toolFinished('b')
      queue.send(say('After the tools'))
      expect(delivered).toEqual(['Start', 'During b'])
    })

    it('waits for the turn to end for an agent that takes no messages mid-turn', () => {
      const { queue, delivered } = setup()
      queue.send(say('Start'))
      queue.toolStarted('tool')
      queue.send(say('Later'))
      expect(delivered).toEqual(['Start'])
    })

    it("doesn't pass a held head mid-turn", () => {
      const { queue, delivered, idOf } = setup({ midTurn: true })
      queue.send(say('Start'))
      queue.send(say('Held'))
      queue.setHeld(idOf('Held'), true)
      queue.toolStarted('tool')
      expect(delivered).toEqual(['Start'])
    })

    it('forgets running tools when the turn ends', () => {
      const { queue, delivered, endTurn } = setup({ midTurn: true })
      queue.send(say('Start'))
      queue.toolStarted('tool')
      endTurn()
      queue.send(say('Next turn'))
      queue.send(say('Waits'))
      expect(delivered).toEqual(['Start', 'Next turn'])
    })
  })

  it('delivers nothing once disposed', () => {
    const { queue, clock, delivered } = setup()
    queue.schedule(say('continue'), 30_000)
    queue.dispose()
    clock.advance(30_000)
    expect(delivered).toEqual([])
    expect(clock.pending).toBe(0)
  })

  it("doesn't send twice when delivering ends the turn synchronously", () => {
    const { queue, delivered, endTurn, setOnDeliver } = setup()
    queue.send(say('First'))
    queue.send(say('Second'))
    queue.send(say('Third'))
    // As a run that fails to start reports `errored` from inside `send`.
    setOnDeliver(() => endTurn())
    endTurn()
    expect(delivered).toEqual(['First', 'Second', 'Third'])
    expect(queue.messages).toEqual([])
  })
})

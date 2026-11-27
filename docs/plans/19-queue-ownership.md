# 19. Give each session one owner for queued delivery

The recent Claude mid-turn change exposed how many events can release the head of the queue. In [SessionManager](../../src/main/session-manager.ts), `sendQueued` decides what can go, `apply` tracks top-level tool calls, releasing an edit or cancelling a message retries delivery, and stopping a session clears its timer. The [agent adapter](../../src/main/agents/types.ts) supplies the mid-turn capability. An eligible Claude run can take several ready messages during a tool call. Codex takes one when the turn ends.

Give a per-session module ownership of the editable queue, its wake-up timer and the rules for handing messages to the run. [Clients](../../src/main/clients.ts) already knows whether anyone still holds an edit. It can supply that fact at the seam. The depth is in deciding when to act on a hold, deadline or turn event together. Moving only the FIFO operations would leave each caller responsible for retrying delivery.

| Before | After |
| --- | --- |
| Send, release edit, cancel, timer and agent events → separate paths through SessionManager → run | Those events → session queue → ordered deliveries to the run and queue changes for views |

**Locality and leverage.** A change to mid-turn eligibility would have one home for both adapters. Use the [existing manager tests](../../src/main/session-manager.test.ts) as the behavior baseline. Exercise the queue interface with a controlled clock and observe what the run receives when a held head becomes due, one of two running tools finishes, or the session closes before a deadline.

## Completion check

Use the behavior checked in task 02 as the baseline. Verify FIFO order, editing holds, due times, mid-turn eligibility and cancellation on close through the queue's observable deliveries.

[Work plan](../../PLAN.md)

## Proposed design

### Today

Everything that can release or affect the head of the queue, all in `session-manager.ts`:

| Event | Where | What it does |
| --- | --- | --- |
| send | `sendMessage` :214 | Queues if working or anything is already queued, else dispatches directly; then `sendQueued` |
| schedule | `scheduleMessage` :237 | Appends with `sendAt`, then `sendQueued` |
| edit text | `editQueuedMessage` :307 | Rewrites the queue; no retry (correct, since a hold is what protects it) |
| cancel | `cancelQueuedMessage` :312 | Filters the queue, then `sendQueued` (what waited behind it may now go) |
| hold / release | `setQueuedMessageHeld` :320, fed by `clients.ts:155,271` | Mirrors Clients' per-session union into a manager-wide `heldMessages` set (:78); release calls `sendQueued` |
| tool started | `apply` :549 | Tracks top-level running tools in `runningTools`, then `sendQueued` |
| tool finished | `apply` :554 | Removes from `runningTools`; no retry |
| turn ended / failed / interrupted | `apply` :545-547, :575 | Clears `runningTools`, drops a failed run, then `sendQueued` |
| timer due | `sendQueued` :349-353 | Re-enters `sendQueued`, guarded by session identity |
| stop / close | `stop` :480 | Clears the timer; the queue and holds are simply abandoned with the session |

The rules (head only, held head blocks everything behind it, `sendAt` gate, mid-turn needs `takesMessagesMidTurn` and a running tool, then drain everything ready) are all in `sendQueued` :341. The state they use is spread over four places: `view.queued`, `heldMessages`, `session.waiting` and `session.runningTools`.

Inconsistencies and latent bugs:

1. **`editMessage` discards the queue.** It stops the session (:265) after forking, but unlike `continueInNewSession` (:278) it doesn't refuse when `queued.length > 0`. A session that is idle with a scheduled "continue" (or a held message) loses it silently when the user edits an earlier message. It only guards `working`.
2. **Holds are keyed by message id in one manager-wide set** and never pruned. Cancelling or sending a held message, or stopping the session, leaves its id behind until Clients happens to send `held: false` (on release or disconnect). Harmless today only because ids are UUIDs.
3. **A hold can arrive after hand-over.** If the message was handed to Claude between the user starting an edit and the hold reaching main, `editQueuedMessage` maps over a queue without that id and does nothing. The edit is lost without a word. The hold can't prevent this; the queue should at least say whether the id was still there.
4. **Pointer lookup differs.** Release uses `following` (:326, tolerates a reset that moved the session); edit and cancel use `get` (:308, :313) and throw "Session not open" for the old id.
5. **The timer has no lifecycle of its own.** It is armed only when `sendQueued` reaches a due-in-future head, cleared only by `stop` and re-armed by overwriting. Cancelling the scheduled head leaves it running and it fires a spurious `sendQueued`. A held scheduled head arms nothing, and a scheduled head reached while a turn is ineligible arms nothing (:343 returns first), so correctness depends on a later event calling `sendQueued`. It happens to work for every event listed above, but nothing says so.
6. **`sendMessage` duplicates the delivery rule** (:219: "working or queued" decides queue versus send), separately from `sendQueued`'s own gating. The two agree today because both adapters set `working` synchronously inside `send` (`claude.ts:265`, `codex.ts:321`). The invariant is implicit.
7. **Re-entrancy is unguarded.** `sendQueued` → `dispatch` → `run.send` → synchronous `apply` → (via status or tool events) `sendQueued` again. The mid-turn loop reads `view.queued` fresh each pass, so it works, but only because `setQueue` runs before `dispatch`.
8. **A failing run drains the queue.** Each `errored` status releases the next message into a new run (:545, :575), so persistent startup failures consume one queued message per failure. That matches "whatever ended it", but it is untested.

### Proposed module

`src/main/session-queue.ts`: `SessionQueue`, one per `Session`, created in `loadUncached` and surviving `conversationReset` (the session object moves; the queue goes with it). It owns:

- the ordered queue (`QueuedMessage[]`, including `sendAt`);
- held ids, pruned to ids still in the queue;
- the set of running top-level tool ids;
- the wake-up timer.

It deliberately doesn't own: the run (it is given a `deliver` callback, which stays `SessionManager.dispatch` so title-setting and `ensureRun` remain there), persistence (the queue isn't saved, as documented), or `view.status`, which it reads through a callback so there is one source of truth. `view.queued` stays the views' projection, updated by `queueChanged` events that the queue requests.

```ts
export type QueueClock = {
  now(): number
  /** Returns a cancel function. */
  after(ms: number, wake: () => void): () => void
}

export type SessionQueueDeps = {
  clock: QueueClock
  working: () => boolean
  /** Read at each decision, since the run is started lazily and replaced after a failure. */
  takesMessagesMidTurn: () => boolean
  deliver: (input: UserInput) => void
  changed: (queued: QueuedMessage[]) => void
}

export class SessionQueue {
  constructor(deps: SessionQueueDeps)
  get messages(): readonly QueuedMessage[]

  // Commands from the user
  send(input: UserInput): void            // delivers at once if idle and nothing waits
  schedule(input: UserInput, sendAt: number): void
  edit(id: string, text: string): boolean  // false if already handed over
  cancel(id: string): void
  setHeld(id: string, held: boolean): void

  // Facts from the run, called after the view has been updated
  statusChanged(): void                    // turn ended, failed, interrupted or started
  toolStarted(id: string): void
  toolFinished(id: string): void

  dispose(): void                          // clears the timer; nothing delivers afterwards
}
```

Every public method ends in one private `release()`, which is the single place that decides. In order: return if disposed or already inside `release` (a flag with a "go round again" bit, so a synchronous `deliver` → event → `release` is queued rather than nested); return if working and not (`takesMessagesMidTurn()` and a tool running); take the head, stopping if it is held; if `sendAt` is in the future, arm the timer for `min(wait, 60s)` (re-checked each minute as now, since timers stand still in sleep); otherwise shift, report the change, deliver, and repeat only if this was a mid-turn release. The timer is cancelled whenever the head changes or is delivered, so it exists only while a future-dated, unheld head is waiting. Holds are consulted for the head only, as now.

The clock is injected as `QueueClock`. `SessionManager` builds it from its existing `now` and `setTimeout`. Tests pass a manual clock whose `advance(ms)` runs due wake-ups in order, so no test needs `vi.useFakeTimers` or real `Date`. The adapter's mid-turn capability plugs in only as the `takesMessagesMidTurn` callback, so the policy ("hand over while a tool runs") lives in the queue and the fact ("this agent can take it") stays on `AgentRun`.

### SessionManager after

Leaves: `sendQueued`, `heldMessages`, `session.waiting`, `session.runningTools`, the timer clearing in `stop`, and the tool/status bookkeeping in `apply` (:545-556, :575), which shrinks to `queue.statusChanged()` and `queue.toolStarted/Finished`.

Stays: `dispatch` (titles, `ensureRun`), the `queueChanged` event application (via `changed`), `following` for hold lookups, the "finish the queue first" guards (now `session.queue.messages.length`), and `stop`, which calls `queue.dispose()`. Public methods (`sendMessage`, `scheduleMessage`, `editQueuedMessage`, `cancelQueuedMessage`, `setQueuedMessageHeld`) become one-line delegations. `Clients` and the API are unchanged: it already supplies the union of holds.

### Tests

New `session-queue.test.ts` with a manual clock, a recording `deliver` and fakeable `working`/`takesMessagesMidTurn`, mapped to the completion check:

- **FIFO**: send, schedule and cancel interleavings deliver in order; one per turn for a non-mid-turn agent; failed/interrupted end releases the next.
- **Holds**: held head blocks later messages; release delivers; hold on a head that is also scheduled arms no timer until released; `edit` after hand-over returns false; holds are pruned on cancel and delivery.
- **Due times**: not before `sendAt`; delivered at `sendAt` by the clock; a clock jump (sleep) delivers at the next minute check; cancelling the scheduled head cancels its timer and releases what waited behind it.
- **Mid-turn**: ineligible with no tool, with a non-capable run, and with a held head; with two running tools, finishing one keeps eligibility and finishing both ends it; everything ready goes in one drain; messages sent after the last tool wait for the turn end.
- **Close**: `dispose` before the deadline delivers nothing when the clock then advances.
- **Re-entrancy**: a `deliver` that synchronously calls `statusChanged()` doesn't double-send.

Moving from `session-manager.test.ts`: "holds a queued message while it is edited" (:409), both scheduled-message tests (:509, :526), "queues messages sent during a turn" (:637) and "hands queued messages over while a tool runs" (:662). Their assertions become queue-level. Staying: rewarm's rejection with queued messages, a single integration test that a message sent during a turn reaches the fake run after `statusChanged: idle`, one that tool events from the run reach the queue (subagent tools excluded), one that `closeSession` before a scheduled time never starts a run, and `editMessage`'s new behaviour. The adapter tests that Claude takes a follow-up before the tool releases and Codex after the turn ends are untouched.

### Steps

1. Add `SessionQueue` and its tests, unused, porting the current rules exactly (bugs 5-7 are fixed by construction in the new code; bugs 1-4 aren't touched).
2. Switch `SessionManager` to it and move the five tests. Behaviour unchanged; delete the old state.
3. `edit`/`cancel` use `following`, and `edit` reports a lost edit. The renderer showing it is out of scope.
4. `editMessage` refuses with queued messages, matching `continueInNewSession` (see question 1).

Each step leaves `pnpm test`, `pnpm typecheck` and the e2e queue tests green.

### Risks

- Re-entrancy is the real risk: the current code is correct by ordering luck, and the guard in `release()` must reproduce it. The step 1 re-entrancy test covers it.
- Event order for views: `queueChanged` must still precede the delivered user message. `changed` before `deliver` preserves it, and the e2e suite checks the visible order.
- The queue reads `working()` from a view that `apply` has already updated, so `statusChanged()` must be called after `applyEvent`, as `sendQueued` is now.

### Open questions

1. `editMessage` with messages queued: refuse (consistent with `continueInNewSession`, my recommendation) or carry the queue to the fork? Today it silently drops it.
2. Should a scheduled "continue" ever go mid-turn? It can today if its time comes during a Claude tool run. I'd leave it, since the user asked for it at that time.

Rough size: about 150 lines for the module, about 60 removed from `SessionManager`, about 250 lines of tests (mostly moved); four small commits.

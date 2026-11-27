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

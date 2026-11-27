# 20. Share the handover from snapshots to live events

Both [session views](../../src/renderer/src/sessions.ts) and [terminal and process screens](../../src/renderer/src/screen/ScreenView.tsx) subscribe before asking main for a snapshot. Each buffers early events, checks sequence numbers and then switches to live delivery. The screen guards against a snapshot arriving after disposal. The session hook unsubscribes on cleanup but its pending snapshot can still call `setState`.

A small renderer module could own the interval between subscribing and receiving the snapshot, including disposal. There are two real adapters at this seam. One folds events into session state and follows conversation resets. The other writes snapshot data and subsequent output to xterm. Keeping those effects in their adapters gives the shared module depth without making it understand either payload.

| Before | After |
| --- | --- |
| Session hook → buffer and replay → React state. Screen view → buffer and replay → xterm. | Snapshot and numbered events → shared ordering and disposal rules → session or screen adapter |

**Locality and leverage.** Test the ordering interface once with a delayed snapshot at sequence 10 and early events 10 and 11. Only 11 should follow the snapshot. Dispose before the reply and neither adapter should receive it. Keep mounting, session moves and terminal restoration covered through their existing entry points.

## Completion check

Evaluate this when changing reconnection or view lifetime. Retain the separate session and screen behaviors, and verify that disposal ignores a late snapshot.

[Work plan](../../PLAN.md)

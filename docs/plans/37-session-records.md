# 37. Keep session records apart from loaded sessions

[SessionManager](../../src/main/session-manager.ts) keeps read state in two shapes. A loaded session has a record with `lastSeenAt` and `lastTurnEndedAt`. An `UnloadedSession` has only an `unread` flag. Whether a session is unread is worked out separately in `summaries`, `restoreTabs`, `closeProject` and `closeSession`. `closeSession` has three branches: loaded, still loading and unloaded. Only the unloaded branch writes the store directly. `apply` mixes folding events into the view with record bookkeeping: title, remembered permission mode, context window and when the turn ended.

Give each project a module that holds the record of every known session, whether loaded or not. It would offer turn ended, seen, attention, rename and remembered settings, and save through the project's `Work`. SessionManager keeps runs and views. Unloading a session then just drops its view, which is what [releasing idle sessions](33-session-reaping.md) needs.

| Before | After |
| --- | --- |
| Unread derived in four places, with two shapes for loaded and unloaded sessions | Session records → attention for any known session; SessionManager → runs and views |

**Locality and leverage.** Read state would have one home across load, unload and restart. Test it against a `SessionStore` in a temporary directory, without adapters, in place of the long SessionManager scenarios that cover these rules today.

Do this after or with [23](23-open-project-items.md), which changes where the set of open sessions comes from.

## Completion check

Mark a turn ended on a loaded session, unload it, restart and close it. Verify it is unread until closed or seen, and read afterwards, through the records interface alone.

[Work plan](../../PLAN.md)

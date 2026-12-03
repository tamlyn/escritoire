# Upkeep

Last run: 2026-12-03, at 52b3125

## Open

### Closing a file tab can silently lose an edit that failed to save

Where: the file editor, which autosaves half a second after typing stops. Closing the tab, or switching project, saves straight away. If that save fails (most often because an agent changed the file on disk since the edit began), the editor that would show the error is already gone, so the edit is dropped with no message. Quitting doesn't have this problem: it waits for every save and refuses to quit if one fails (`window.flushEdits`). The fix is to make closing a tab wait for its save, as quitting does, and to report a failure somewhere that outlives the tab (S–M).

**Decision needed:** when closing a tab can't save its edit, should the tab stay open showing the error, or close and show the error in the window-wide banner used after a reconnect ("Couldn't save your edits…")? I recommend keeping the tab open with its error, because the edit is still there to copy or retry.

**Answer:**

### Closing a working session asks on the phone but not on the desktop

Where: session tabs. On the phone, closing a session while its agent is working asks for confirmation (`phone/PhoneWorkspace.tsx`). On the desktop, closing the tab closes the session at once (`ProjectWorkspace.tsx`, `release`). Each layout has its own copy of this rule, so the two can drift further. The fix is one shared "close this session" step that both layouts call (S).

**Decision needed:** should closing a working session ask first on both, or on neither? I recommend asking on both: the agent's turn is lost, and on the desktop ⌘W makes it easy to close the wrong tab.

**Answer:**

### Quit order is hand-written and untested, and repeats the project-close order

Where: `src/main/index.ts`, which wires every service and holds the quit sequence (flush editors, close databases, wait for API work, stop sessions, stop the IDE server, disconnect clients, then the rest). That sequence is the riskiest ordering in the app. It runs only in e2e, and it encodes the same dependency ("agents start processes through the IDE server") as `ProjectLifecycle`'s stages, in a separate list. A new resource has to be placed correctly in both, or quitting or closing a project leaks its processes. `index.ts` is also the most churned file. The fix is to move the quit sequence into a plain module that takes the services, test its order with fakes, and derive both orders from one staged list. Window, menu and IPC set-up stay in `index.ts` (M).

**Decision needed:** is this worth the churn now, or should it wait until the next resource is added? I recommend doing it now: it's the one ordering in main with no unit test.

**Answer:**

## Decided

- `createApi` closing a database before saving or deleting its connection: by design, as sequencing between services, which CLAUDE.md gives to `createApi` (2026-12-03).
- `ProjectFiles` keeping the IDE's last write per file until the project is unwatched: by design, as its comment explains. Dropping an entry on the first match would misread a write that the watcher reports part-way through (2026-12-03).

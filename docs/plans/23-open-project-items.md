# 23. Give main ownership of open sessions and terminals

The desktop infers open items from tabs, `ProjectStore.sessionTabs` parses saved layout, and the phone combines main's loaded sessions, desktop terminal tabs and localStorage. Represent the project's open sessions and terminals in main and have clients open and close them there. Discuss how to restore existing projects. The desktop owns its layout and the phone only reads it.

## Completion check

Open an item on one client, switch projects and inspect the open items on another client. Close and reopen the project and verify its saved items and desktop layout.

[Work plan](../../PLAN.md)

## Proposed design

### Today

"Open" is decided in four places that don't agree:

- **Desktop sessions and terminals are the layout's tabs.** `ProjectWorkspace` diffs the tabs on every model change and calls `closeSession` or `closeTerminal` for any that vanished (`ProjectWorkspace.tsx:240-249`, `release` at `:289`). Opening is just adding a tab, whose mount calls `openSession` or `attachTerminal`.
- **Main infers which sessions are open from the saved layout.** `ProjectStore.sessionTabs` walks the layout JSON for `kind: 'session'` (`project-store.ts:63`). `restoreTabs` (`index.ts:399`, `session-manager.ts:136`) and `closeProject` (`session-manager.ts:492`) use it, so a session with no tab is treated as dismissed.
- **The phone lists loaded sessions from the summaries** (`PhoneWorkspace.tsx:229`, `listSessions`), the desktop's terminals by parsing the layout again (`terminalsIn`, `phone-views.ts:19`), and its own terminals from localStorage (`phone-views.ts:76`).
- **Main's `Terminals` has no list at all.** A shell exists once something attaches to an id (`terminals.ts:41`).

What this costs:

- A session opened on the phone has no tab, so after a restart it isn't in `restoreTabs`' set and loses its unread state and its row.
- A terminal the phone starts is known only to that browser's storage. If the storage is lost, the shell is unreachable until the project closes. When the desktop closes a terminal, an attached phone isn't told, and reopening it from the stale list starts a new shell under the old id. Both are listed in `remote-access-minor-issues.md`.
- A session closed on the phone while the desktop is disconnected leaves a tab that reloads the session when the desktop reconnects.
- Layout parsing exists twice, in main and the renderer, and both depend on the workspace library's saved shape.

### Model

Three separate things, each with one owner:

- **Item:** it exists. Main owns it and saves it.
- **View:** a client is looking at it. `clients.ts` owns it, in memory.
- **Tab:** where the desktop puts it. The layout owns it, and only the desktop writes it.

```ts
// shared/api.ts
export type OpenItem =
  | ({ kind: 'session' } & SessionPointer)
  | { kind: 'terminal'; id: string } // the id the tab uses today, `terminal:<uuid>`

Api:    listOpenItems(): Promise<Record<ProjectId, OpenItem[]>>
        createTerminal(projectId): Promise<OpenItem>
        // existing: createSession and openSession add the session; closeSession and
        // closeTerminal remove it; closeSessionView and detachTerminal stay view-only
Events: openItemsChanged: { projectId: string; items: OpenItem[] }
```

- **Where it lives:** `src/main/open-items.ts`, a plain module like `connection-store.ts`. It holds an ordered list per project in `open-items/<projectId>.json`, saved through `json-file.ts` and sent to every client on connect and on change, as the process list is. Closing a project keeps its items, as it keeps its layout. Removing a project deletes them. Terminal scrollback stays in `terminals/<id>.json`, unchanged.
- **Opening is idempotent.** `createSession`, `openSession` (which "Recent sessions" and links use) and `createTerminal` add an item. `attachTerminal` for an id that isn't an item is refused, which ends the stale-list case.
- **Closing removes the item for everyone.** The existing `closeSession` and `closeTerminal` do it, and `sessionClosed` (and the new event) tell the other clients.
- **Terminals have no title in the record.** The phone numbers them by position, as now.
- **Invariants:**
  1. Anything running (a loaded session, a shell) is an item.
  2. A session or terminal tab in a layout refers to an item.
  3. An item can have no tab, which is the phone-started case.

### Desktop layout

- **Closing a tab closes the item,** with no check on whether another client shows it. That is what happens today and what [the spec](../../SPEC.md#closing-a-session-means-the-same-on-every-client) already says of sessions. The alternative, "close only if no other client shows it", makes what a close does depend on invisible state elsewhere, and leaves a session running with no way to see why. The spec asks for calm, explicit behaviour, and a close that always means the same is both. The phone's view leaves when the item goes, as it does for sessions now.
- **The desktop never adds tabs for items it didn't open.** A tab appearing unprompted would rewrite the user's layout. Phone-started items show in the projects menu and on the phone, as sessions do now.
- **Stale tabs are reconciled once, after the layout loads and the items arrive.** A session or terminal tab with no item is closed, using the workspace's `closeTab`. This covers an item closed elsewhere while the desktop was offline. Without it the tab would reopen the item silently, since opening is idempotent.

### Migration

On the first start, a project with no `open-items/<id>.json` gets one built from what exists:

- Session tabs in the layout, using today's walk.
- Terminal tabs in the layout.
- Any keys in `terminals/<id>.json`. These are shells that were running when the project closed, which includes phone-started ones, and today they are orphaned.

Phone-only sessions from before the upgrade can't be recovered. A missing tab is indistinguishable from a dismissed session, so they stay in Recent sessions. Terminals running at upgrade don't survive the app restart anyway. The derivation is one function with a fixture test. Since there is one user, I'd delete it a release later, and `sessionTabs` with it.

### What goes

- `ProjectStore.sessionTabs` and the `sessionTabs` dependency of `SessionManager`, which takes the open sessions from `OpenItems`.
- `terminalsIn`, the phone's localStorage list and the "Desktop terminals" section. The phone's "Open" section becomes the items, so desktop and phone terminals look the same.
- `clients.ts` barely changes: views stay there, and `closeSession` also removes the item. Terminals are never routed through it as items, only as screens.

### Plan

1. `OpenItems` with persistence, the migration and unit tests. Nothing uses it yet.
2. Sessions: the API and event, `restoreTabs` and `closeProject` use the items, and `sessionTabs` is deleted. This alone fixes the unread bug.
3. Terminals: `createTerminal`, attach refused for unknown ids, and the desktop's new-terminal uses it (it now waits a round trip for the id). Closing removes the item.
4. The phone lists items, leaves a view whose item closes, and drops localStorage and `terminalsIn`.
5. The desktop reconciles stale tabs on load.
6. Record the decisions in SPEC.md and remove this from PLAN.md.

**Tests** map to the completion check:

- Unit: idempotent open, close and persistence, and migration from a layout fixture with a saved-terminals file.
- Component (`agent-run.test.ts` style): `SessionManager` restores unread for an item with no tab.
- e2e with the existing browser harness: open a session and a terminal in a phone-sized page, switch projects, and list them from the desktop client. Then restart the app and check the unread dot survives. Then close and reopen the project and check the layout and items match. Existing e2e that attaches terminals by hand must create them first.

**Risks:**

- A layout save and an item change are no longer atomic, so reconciliation has to be forgiving. Closing an item that is already gone is a no-op.
- The one-off migration could drop a tab's session if the saved layout is malformed. It then falls back to Recent sessions, which loses nothing.

**Size:** about 400 lines in and about 150 out, over 5 or 6 small commits.

### Is it worth it without 24?

Moderately. The three bugs are real but minor for one user, and the same effect could be had more cheaply. A flag on the session record (`open`, set by `openSession`, cleared by `closeSession`) would fix the unread bug, and recording terminals on first attach would fix the phone list. That is about 100 lines and no new API. But it adds a third place that knows what is open, and I'd rather make the existing places one. I recommend the full model, with steps 1 and 2 first, since they fix the bug that is actually felt. If you'd rather wait for 24, the cheap version holds until then.

### Open questions

1. Is losing pre-upgrade phone-only sessions from the open list acceptable? I think so.
2. Should the new tab page list items open on other clients, so the desktop can reach a phone-started terminal? I've left it out as YAGNI.
3. Do you agree that closing a tab always closes the item for every client?

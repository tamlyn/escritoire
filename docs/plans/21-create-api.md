# 21. Move domain rules out of createApi

Move SQL password handling in `~/.pgpass`, SQL connection mappings on file rename, and notifying other clients of a successful write into their owning modules. Move `createApi` into an Electron-free file. The git fallback for listing files is already wired into `FileLists` at startup.

## Completion check

Exercise the rules without starting Electron. Check password-free saved URLs, mappings following a rename and notifications reaching other clients after a successful save.

[Work plan](../../PLAN.md)

## Proposed design

### What `createApi` contains today

`createApi` (`index.ts:69-205`) imports no Electron itself. Only `index.ts` does, so the move is a file split and needs no injected `shell`, `dialog` or `app.getPath`. `shell.trashItem` already reaches `ProjectFiles` through its options.

**Pure delegation** (about 85 of the 120 lines): project, layout, session, `listDirectory`/`readFile`/`createFile`/`deleteFile`, process, git (`:161-170`), `listConnections`, `setFileConnection`, `runSql`, `cancelSql`, and the `clients.*` pass-throughs for sessions and screens.

**Rules:**

| Lines | Rule | Disposition |
|---|---|---|
| 120-125 | A saved write is announced to every client except the writer | Move to `ProjectFiles` |
| 128-132 | A rename carries SQL file mappings with it, and a failure to move them doesn't fail the rename | Move to `ProjectFiles` and `index.ts` wiring |
| 172-179 | A Postgres password goes to `~/.pgpass` after the connection saves, and the URL is stored without it | Move to `ConnectionStore.save` |
| 199-203, 208-210 | A push subscription needs a paired device and an HTTPS endpoint (main will call it) | Move to `RemoteAccess.setPushSubscription` |
| 172-183 | After a connection is edited or deleted, its open database is closed. A delete closes first, so no run outlives it | Stays; sequencing two services |
| 136-140 | Each keystroke abandons that client's previous search (per-client state) | Stays |
| 145-148, 153-156 | Closing a terminal or process also tells `Clients` the screen is gone | Stays |
| 190-197, 212-215 | Remote access management is desktop-only | Stays; it is the API's access policy |
| 74-85 | `ScreenHost` adapters over `Terminals` and `Supervisor` | Stays; only mapping |
| 90-91 | `closeProject` and `removeProject` broadcast the new state to the other clients | Stays |

The four that stay are cross-service sequencing or per-client policy. No single service owns them, and they become testable by moving `createApi` (the last step).

### Destinations

1. **Password: `ConnectionStore.save`.** It already validates "Escritoire doesn't store passwords" and comments that the password is moved before saving, so it should do the moving.
   - The constructor takes `pgpassFile = pgpassPath()` for tests: `new ConnectionStore(dataDir, pgpassFile?)`.
   - `save(projectId, connection)` calls `separatePassword(url, pgpassFile)`, validates and persists the stripped connection, then calls `password.save()`. This is the current order, so a rejected connection never writes `.pgpass`. The signature is unchanged and it still returns `ProjectConnections`.
   - The returned state and the stored one never contain the password.
2. **Rename: `ProjectFiles`.** Add `onRenamed?: (projectId, from, to) => Promise<void>` to `Options`, beside `onAnyChange`. `rename` awaits it after the move and logs a rejection with `console.error`. `index.ts` wires it to `connections.moveFiles(projectId, from, to)`. `ProjectFiles` stays ignorant of SQL, and every rename reaches the hook, not just the API's.
   - `connections` is built after `files` in `index.ts`, so the closure must reference it lazily, as `fileLists` already is.
   - `createApi.renameFile` becomes `files.rename(...)`.
3. **Notifying other clients: `ProjectFiles.writeFile`.** The signature becomes `writeFile(projectId, path, text, expected?, announce = this.options.send)`, where `announce: (change: FilesChanged) => void`.
   - It calls `announce({ projectId, paths: [path] })` only when the result is `'saved'`.
   - The API passes `(change) => clients.sendToOthers(client, 'filesChanged', change)`.
   - `ProjectFiles` already owns the "ignore the IDE's own writes" rule, and this is its other half. The writer isn't told because it already knows.
   - The alternative is a `Clients.fileSaved(sender, projectId, path)` that the API calls after a `'saved'` result. That leaves the `'saved'` check in the API, so I prefer the first.
4. **Push validation: `RemoteAccess.setPushSubscription(deviceId: string | null, subscription)`.** It throws for a `null` device and for a subscription that isn't an HTTPS endpoint with `p256dh` and `auth` keys. `isPushSubscription` moves with it. The API passes `client.deviceId`.

### New home

`src/main/api.ts` exports `createApi(client, services)` and `handleApi(api, work)`, plus `desktopOnly`. `Services` moves there as `ApiServices`. `index.ts` keeps the `services` object, `serve` and the `connect` callback, and imports both functions.

I'd keep passing the real service types, and a test would supply fakes for the ones it doesn't exercise. A small `fake<T>(partial: Partial<T>): T` helper in the test avoids restating narrow `Pick` types.

### Tests to add

All run in Vitest without Electron, in the existing style (tmp directories, real classes where cheap).

- `connection-store.test.ts`:
  - Saving a Postgres URL with `user:pw@` stores it without the password, appends `.pgpass` first (temp `pgpassFile`), and replaces an existing line for the same connection.
  - A `?password=` URL gets the same treatment.
  - A connection that fails validation writes nothing to `.pgpass`.
- `project-files.test.ts`:
  - `rename` calls `onRenamed` with `from` and `to`.
  - It still succeeds when `onRenamed` rejects.
  - `writeFile` calls `announce` once on `'saved'`, and not on `'missing'` or on a throw.
- `remote-access.test.ts`: it rejects a null device, an `http:` endpoint and missing keys, and stores a valid subscription.
- `api.test.ts` (new), using a real `Clients`, `ConnectionStore` and `ProjectFiles` on a tmp project and fakes for the rest. This is the completion check end to end:
  - Client A saves a file: client B receives `filesChanged` and A doesn't. A conflict announces nothing.
  - Client A renames `q.sql`: the stored mapping follows, including for a directory.
  - `saveConnection` leaves a password-free URL in `listConnections`, and `databases.closeConnection` was called after the save.
  - `deleteConnection` closes before it deletes.
  - A newer `searchProject` aborts the older one, per client.
  - A paired device gets `getRemoteAccess` rejected, and the desktop doesn't.
  - `closeTerminal` and `removeProcess` call `screenClosed`.
  - `handleApi` rejects an unknown method.

### Order

Each step is one commit with `pnpm typecheck` and `pnpm test` green.

1. Password into `ConnectionStore.save`, with tests. `index.ts` loses the `separatePassword` call.
2. `onRenamed` in `ProjectFiles`, with tests and the `index.ts` wiring.
3. `announce` in `ProjectFiles.writeFile`, with tests.
4. Push validation into `RemoteAccess`, with tests.
5. Move `createApi`, `handleApi`, `desktopOnly` and `Services` to `api.ts`. Pure move, no behaviour change. Add `api.test.ts`.
6. Run `pnpm test:e2e` once (SQL, rename and remote access scenarios). Then move this plan's requirements into `HISTORY.md`.

### Risks and open questions

- **Rename ordering.** Today the mapping moves after the file moves, and a mapping failure is logged. The hook keeps both. If the process dies between the two, the mapping is stale, as now.
- **Do you want `announce` as a parameter?** It is the one signature change with a visible cost: every `writeFile` caller must either pass it or accept the broadcast-to-all default. Today only the API calls `writeFile` apart from tests.
- **Do the four remaining rules need to leave the API?** I'd say no. Moving search-abort or the `screenClosed` pairing would need a per-client concept in services that don't have one. That cuts against the brief's "domain rules" aim only mildly. Say if you'd rather push them out.
- **Step 5 turns `index.ts` into pure wiring**, but `createApi`'s `Services` type duplicates what `index.ts` builds. Deriving it from one definition is possible but not worth doing now.

### Size

About 120 lines move (`createApi`, `handleApi`, helpers) and net-out nearly zero in `index.ts` minus the three rule bodies, roughly 30 lines. About 40 lines are added across the four modules. Tests add roughly 250 lines, about half of them `api.test.ts`.

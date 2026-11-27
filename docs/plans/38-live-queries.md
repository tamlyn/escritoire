# 38. Share one refresh policy for change hints

Five renderer subscribers reload on `filesChanged` or `gitChanged`, using three different policies:

- `LiveGit` in [git.ts](../../src/renderer/src/git/git.ts): reference counting, a 300 ms debounce, and one load at a time with another queued.
- `startFileList` in [files.ts](../../src/renderer/src/files.ts): its own reference counting and a 2 s debounce.
- `useLiveLoad`: the latest load wins, with no debounce, so a directory listing reloads on every event.
- The editor's change markers and blame ([FileEditor.tsx](../../src/renderer/src/file/FileEditor.tsx)): raw subscriptions.

Main fires `gitChanged` for every write, including the IDE's own, so each open editor reloads its markers and blame after every autosave. In main, `ProjectFiles.onAnyChange` and `GitWatcher.onChanged` are the same closure ([index.ts](../../src/main/index.ts)).

Give the renderer one live-query module keyed by project and query, with the load, which hint it follows and the debounce as parameters. It would share reference counting, coalescing, one load at a time, and dropping a query once nothing uses it. Optionally, main could emit one change batch per project, saying which paths changed and whether git may have.

| Before | After |
| --- | --- |
| Hint → five subscribers, each with its own refresh rules | Hint → live query (counting, coalescing, disposal) → git status, file list, directory, markers, blame |

**Locality and leverage.** One policy for five call sites. Test it with fake timers and a fake `subscribe`: a burst of events loads once, an event during a load queues one more, and the last unsubscribe stops loading. None of this is unit-tested today.

## Completion check

Type in an editor with blame on and the git panel open. Verify git runs once per debounce window, not once per autosave per view, and that views still update after an agent edits a file.

[Work plan](../../PLAN.md)

## Finding (27 November 2026)

Back burner, reduced to one fix. The editor's change markers and blame aren't raw subscriptions: both debounce by 500 ms ([change-markers.ts](../../src/renderer/src/file/change-markers.ts), [blame.ts](../../src/renderer/src/file/blame.ts)). `useLiveLoad` reloads per event, but @parcel/watcher already batches events, and each load is one directory listing. So the policies differ, but each suits its load, and none is slow in use.

The waste is real but small. The project watcher calls `onAnyChange` before it filters the IDE's own writes ([project-files.ts](../../src/main/project-files.ts)), so every autosave sends `gitChanged`, and each open editor runs `git show HEAD:<path>` and, with blame on, `git blame`. Neither result can change from a working-tree write: markers compare against HEAD, and blame is of the editor's text and already reloads on edit. The git panel does need it (the file's status changes).

If it shows up in profiling, the fix is to say in `gitChanged` whether the git directory changed (`GitWatcher`) and have markers and blame follow only that. A shared live-query module would unify five call sites whose differences are deliberate.

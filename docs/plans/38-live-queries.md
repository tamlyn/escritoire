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

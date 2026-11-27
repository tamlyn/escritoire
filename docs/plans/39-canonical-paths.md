# 39. Have main return each file's canonical path

A tab, a `filesChanged` event and main's record of the IDE's own writes must all agree on one string per file. The renderer builds that string itself with `projectRelativePath`, `isOutsideProject` and `absolutePath` in [files.ts](../../src/renderer/src/files.ts) and `resolvePath` in [shared/files.ts](../../src/shared/files.ts). It then asks main for the real path through `projectFilePath`, but only where the caller remembers to call `openablePath`, as App and FilePalette do. [FileLinks](../../src/renderer/src/session/FileLinks.tsx) handles `~/` and `/` paths in different branches. Main maps a watched outside directory back to the strings clients used ([project-files.ts](../../src/main/project-files.ts)).

Make main canonicalise a path at every entry point and return it, for example from `readFile` and an open call, and have clients key tabs by what main returned. The renderer helpers shrink to display only.

Renaming and deleting are related and should be done at the same time:

- A rename moves only this client's desktop tabs (`moveFileTabs` in [file-actions.tsx](../../src/renderer/src/file-actions.tsx)). The phone, diff tabs and renames made by agents don't follow.
- Deleting a file flushes every open editor through the global `flushers` set, not just the documents under the deleted path.

| Before | After |
| --- | --- |
| Each caller normalises its own path, then may ask main | Main canonicalises on entry → clients key by its answer |

**Locality and leverage.** Test symlinked project roots, `~`, `./` and paths outside the project once, in `project-files.test.ts` against a temporary directory, rather than through each renderer helper.

## Completion check

Open the same file from the tree, a session link, the file palette and `escritoire` in a terminal, through a symlinked project root. Verify it opens one tab. Rename it and verify open tabs on every client follow.

[Work plan](../../PLAN.md)

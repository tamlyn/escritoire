# Escritoire work plan

The sequence covers everyday session and editor work before changes that affect several clients. Numbers give a suggested order. Independent tasks can move forward whenever the relevant area is being worked on.

Each link opens a task brief with its scope and a way to check the outcome. Investigations can finish with a documented finding. Discuss substantial architecture choices before implementation. When a feature ships, move its requirements to [HISTORY.md](HISTORY.md) and update this index.

## Feature requests
- support pasting images on mobile
- show actve subagents
- add "revert git changes" right click menu in file tree, file tab title and file editor line
- support hardware "back" on mobile
- show answers to the question tool in the session
- allow running shell commands in an agent session with !
- access to older sessions
- add a "show this file in the file tree" option (context menu?)

## Bugs
- Can't open a past Codex session that was the result of a /clear
- On Linux, when i middle click a tab to close it, it pastes into the tab that receives focus (the tab now cancels the middle button's mouseup; check on Linux)
- file tree and git status sometimes goes out of sync - how do i refresh?

## Ideas
- Show open file tabs on Mobile (or was there a reason this was not straightforward?)
- Maybe add auto compaction on cache expiry?
- terminal shortcut to start process in process manager

## Architecture and project windows

Triaged on 27 November 2026, after two architecture reviews. Each brief ends with its finding, and 23 also with a proposed design and open questions, awaiting a decision before implementation. Queue ownership and moving domain rules out of `createApi` have shipped, and the briefs judged not worth doing were deleted.

### Back burner

Each waits for the trigger in its finding.

- [23. Give main ownership of open sessions and terminals](docs/plans/23-open-project-items.md). Wait until phone-started sessions and terminals cause friction. Steps 1 and 2 alone fix the unread bug for sessions with no tab.
- [24. Support several windows, each project in one window](docs/plans/24-project-windows.md). A feature to build when wanted. A window may have several projects, but each project belongs to one window, so it doesn't need 23.
- [37. Keep session records apart from loaded sessions](docs/plans/37-session-records.md). Do it with 23 or 33.
- [38. Share one refresh policy for change hints](docs/plans/38-live-queries.md). Reduced to not reloading markers and blame on the IDE's own writes, if it shows up in profiling.

## Remote access

Deferred until there is a concrete need. Remote access is for the personal machine over Tailscale. Pairing, revocation, serving the browser client, snapshot reconnection, the phone layout and Web Push are already built. The headless host follows remote sessions between computers.

- [25. Support non-image attachments or project uploads](docs/plans/25-remote-uploads.md)
- [26. Expose Git or processes on the phone when needed](docs/plans/26-phone-tools.md)
- [27. View another computer's hosted project](docs/plans/27-remote-host.md)
- [28. Run a remote host without a window](docs/plans/28-headless.md)

## Updating without losing work

Deferred. Decide how installation works before implementing the idle restart in decision 13. Consider preserving live shells only if restoring their directory and scrollback proves insufficient.

- [29. Decide how running installations notice an update](docs/plans/29-update-detection.md)
- [30. Restart for an update without losing an agent turn](docs/plans/30-update-restart.md)
- [31. Keep shells alive across an update if needed](docs/plans/31-surviving-ptys.md)

## Other work if use shows a need

Unscheduled ideas and investigations. Each starts from a concrete workflow or observed resource cost.

- [32. Share project-scoped editor context with agents](docs/plans/32-agent-context.md)
- [33. Release idle finished sessions](docs/plans/33-session-reaping.md)
- [34. Investigate reliable idle terminal detection](docs/plans/34-terminal-reaping.md)
- [35. Explore the need for a container tab](docs/plans/35-container-tab.md)
- [36. Consider Docker Compose in the supervisor](docs/plans/36-compose.md)


## Non-functional requirements

- **Lighter than JetBrains on memory and CPU**, especially with many projects and sessions open.
- **Calm, uncluttered layout.** The user explicitly dislikes VS Code's busy layout. Fewer always-visible elements, not more.
- **Robust to agent and process failures:** a crashed agent or process should not take down the IDE or other sessions.
- **Forward compatible:** new Claude Code features should be easy to surface; avoid designs that hard-code today's feature set.
- **Easy to iterate:** the user will develop this with Claude Code, so favour a codebase and tech stack that agents work well in.

## Non-goals (for now)

- Language intelligence: autocomplete, refactoring, go-to-definition, linting UI.
- Debuggers.
- An extension or plugin system.
- Agents other than Claude and Codex. The design should allow adding them later.
- Multi-user collaboration. Remote access is for the same single user on their own devices.
- Distribution and packaging for other users.
- Process start order, readiness checks and auto-restart. All need per-process configuration, which the supervisor deliberately lacks.

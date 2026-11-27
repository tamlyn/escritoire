# Escritoire work plan

The sequence covers everyday session and editor work before changes that affect several clients. Numbers give a suggested order. Independent tasks can move forward whenever the relevant area is being worked on.

Each link opens a task brief with its scope and a way to check the outcome. Investigations can finish with a documented finding. Discuss substantial architecture choices before implementation. When a feature ships, move its requirements to [HISTORY.md](HISTORY.md) and update this index.

## Architecture and project windows

The architecture review rated queue ownership (19) as a strong recommendation. Revisit 19 when queued delivery changes. The shared snapshot handover (20) is worth exploring when working on reconnection. Task 23 establishes the shared project state used by 24.

Briefs 19, 21 and 23 now end with a proposed design and open questions, awaiting a decision before implementation.

A second review (27 November 2026) led to the settings resolver, `FileDocument` and the screens registry, and left 37 to 40 for later. Do 37 with or after 23, and 40 after 19.

- [19. Give each session one owner for queued delivery](docs/plans/19-queue-ownership.md)
- [20. Share the handover from snapshots to live events](docs/plans/20-snapshot-handover.md)
- [21. Move domain rules out of createApi](docs/plans/21-create-api.md)
- [22. Unify the cache for agent probes](docs/plans/22-agent-probes.md)
- [23. Give main ownership of open sessions and terminals](docs/plans/23-open-project-items.md)
- [24. Support several windows with one project per window](docs/plans/24-project-windows.md)
- [37. Keep session records apart from loaded sessions](docs/plans/37-session-records.md)
- [38. Share one refresh policy for change hints](docs/plans/38-live-queries.md)
- [39. Have main return each file's canonical path](docs/plans/39-canonical-paths.md)
- [40. Share run lifecycle state between the agent adapters](docs/plans/40-run-state.md)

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

### Mobile
- editing markdown files is very laggy, even after
- show open file tabs?

- add auto compaction on cache expiry?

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

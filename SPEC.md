# Escritoire spec

The decisions about what Escritoire does and how it's built: what was chosen, why, and what was turned down. It isn't a description of everything the app does. **Behaviour that isn't here is a default,** which may have been chosen by an agent without anyone noticing, and can change without asking.

[CLAUDE.md](CLAUDE.md#spec) says how agents use this file, [PLAN.md](PLAN.md) holds what's still to build, and [docs/implementation-notes.md](docs/implementation-notes.md) describes how things work.

## How to write an entry

The heading states the decision, as it stands now. Below it:

- **Why:** the reason, so that a reader can tell when it no longer applies.
- **Rejected:** the alternatives turned down and why, if there were any. This stops them being proposed again.
- **Raised by:** `user` if they asked for it, `agent` if an agent proposed it and the user agreed, or `unknown`. Agreeing to a suggestion is weaker evidence than asking for something, so challenge an `agent` entry more readily.
- **Check:** the test that fails if the decision is broken, as a path and the test's title, or `none`.

An entry belongs here if the user would care about it being changed. If the implementation could change without anyone noticing, it doesn't belong. Edit entries in place, and delete one when its decision is dropped: git keeps the history. If an alternative was tried and undone, say so under Rejected.

`pnpm test` checks that every entry has these fields and that the tests and files it names exist (`scripts/spec.test.ts`). It can't tell whether a test really covers a decision.

Entries from before 24 December 2026 were moved from an older document that didn't record who raised them, so most say `unknown`. Correct them when the user says.

## Product

### It's built around directing agents, for one user

- **Why:** the user no longer writes code and rarely reads it. Their day is directing agents across several projects, checking what changed, editing config files, running processes and occasionally querying a database. Avoid what would make distribution impossible later, but don't build for it.
- **Rejected:** JetBrains (heavy, costs money, built for writing code). VS Code (busy layout, and its Claude Code extension can't be used in its agent view). JetBrains Air (Claude Code only runs there as a terminal UI). Forking [Orca](https://github.com/stablyai/orca) (closest match, but millions of lines built around parallel worktrees, no process supervisor, and moving too fast).
- **Raised by:** unknown
- **Check:** none

### The layout is calm, with fewer always-visible elements rather than more

- **Why:** the user explicitly dislikes VS Code's busy layout.
- **Raised by:** user
- **Check:** none

### It runs on macOS and RHEL 8.10

- **Why:** they're the user's personal and work machines. RHEL 8 is the constraint: glibc 2.28 and old system libraries.
- **Raised by:** unknown
- **Check:** `.github/workflows/build.yml`

### It's lighter than JetBrains on memory and CPU

- **Why:** many projects and sessions are open at once.
- **Raised by:** unknown
- **Check:** none

### A crashed agent or process doesn't take down the IDE or other sessions

- **Why:** not recorded.
- **Raised by:** unknown
- **Check:** none

### New agent features degrade visibly, never disappear

- **Why:** the agents change often. A message or tool type the UI doesn't recognise is shown in a plain, generic form, and designs don't hard-code today's feature set.
- **Raised by:** unknown
- **Check:** `src/main/agents/claude-transcript.test.ts` "keeps unrecognised blocks visible"; `src/main/agents/codex.test.ts` "keeps unknown items visible"

## Non-goals

For now. A request for one of these is a change to the spec, so say so before building it.

### No code intelligence, linting UI or debuggers

- **Why:** the user doesn't write code. Files are viewed, and config files edited with syntax highlighting.
- **Raised by:** unknown
- **Check:** none

### No extension or plugin system

- **Why:** not recorded.
- **Raised by:** unknown
- **Check:** none

### No agents other than Claude and Codex

- **Why:** not recorded. The design should allow adding them later. DeepSeek sessions aren't an exception: they're Claude Code using another provider's API.
- **Raised by:** unknown
- **Check:** none

### No collaboration between users

- **Why:** there's one user. Remote access is for that user's own devices.
- **Raised by:** unknown
- **Check:** none

### No distribution or packaging for other users

- **Why:** it's a personal tool.
- **Raised by:** unknown
- **Check:** none

### No per-process configuration

- **Why:** the supervisor deliberately has none. That rules out start order, readiness checks and auto-restart, which would all need it.
- **Raised by:** unknown
- **Check:** none

### Staging, committing, creating branches and resolving conflicts are left to agents and the terminal

- **Why:** not recorded. The git views are a summary of what changed, not a tool for detailed review.
- **Raised by:** unknown
- **Check:** none

### No SQL autocomplete, schema browser or cell editing

- **Why:** not recorded.
- **Raised by:** unknown
- **Check:** none

## Architecture

### Claude is integrated through the Claude Agent SDK

- **Why:** it's first-party, ships alongside Claude Code, and gives new Claude features on release.
- **Rejected:** ACP. Embedding the terminal UI.
- **Raised by:** unknown
- **Check:** none

### Codex is integrated through its native app-server

- **Why:** a spike in November 2026 proved history, resume, approvals, interrupt and per-thread MCP natively.
- **Rejected:** ACP, since `codex-acp` is itself a layer over app-server, and adds a separately pinned Codex version without adding any capability.
- **Raised by:** unknown
- **Check:** none

### Both agents share one internal abstraction, and look and behave the same

- **Why:** one tab type and one chat component serve both. Agent-specific extras are optional additions, and must not lower the shared core to the least capable agent. See [docs/agent-abstraction.md](docs/agent-abstraction.md).
- **Rejected:** ACP's shapes as the model. They're a useful reference, but the abstraction follows what the two integrations need.
- **Raised by:** unknown
- **Check:** `src/main/agents/agent-run.test.ts`

### Agents use the user's existing logins

- **Why:** the IDE must never implement its own Claude.ai login, handle subscription credentials or misreport what it is to Anthropic's API.
- **Raised by:** unknown
- **Check:** none

### Agents use their own standard configuration

- **Why:** sessions should behave like ordinary Claude Code and Codex, including the user's work provider and proxy setup.
- **Rejected:** a separate configuration system in the IDE.
- **Raised by:** unknown
- **Check:** none

### DeepSeek sessions are Claude Code on DeepSeek's Anthropic-compatible API

- **Why:** it's the least code. The key comes from `DEEPSEEK_API_KEY` in the login shell's environment, so the IDE has no setting for it and never stores it.
- **Rejected:** an ACP adapter (OpenCode, DeepSeek Harness) or Pi. They stay the route to providers without an Anthropic-compatible API.
- **Raised by:** unknown
- **Check:** `src/main/session-manager.test.ts` "lists a past session as the agent the IDE started it with, when agents share a transcript store"

### Electron, not Tauri

- **Why:** it bundles Chromium, so it doesn't depend on RHEL 8's web engine. The extra 150–300 MB is acceptable, since releasing unused agent sessions saves more. Reconsidered in November 2026 and unchanged.
- **Rejected:** Tauri v2, which needs WebKitGTK 4.1. RHEL 8 doesn't ship it, and it has known rendering and performance problems on Linux.
- **Raised by:** unknown
- **Check:** none

### TypeScript and Node throughout, main process included

- **Why:** one language keeps the codebase easy for agents to work in. The Agent SDK, MCP SDK, headless xterm and node-pty are all TypeScript or Node.
- **Rejected:** a Rust backend. Memory goes on the `claude` processes and Chromium, not on main.
- **Raised by:** unknown
- **Check:** none

### No proprietary code is copied

- **Why:** not recorded. It covers the Claude Code VS Code extension and any other closed-source tool. Open-source code may be copied under its licence: for MIT code such as Orca's, keep its copyright notice with the copied part.
- **Raised by:** unknown
- **Check:** none

### Every client uses one contract over one WebSocket transport, the desktop window included

- **Why:** two transports would serialise differently, so bugs would appear only on the rarely used remote path. This way the desktop exercises the remote code daily, and a later headless main needs it anyway.
- **Rejected:** Electron IPC for the desktop. Cap'n Web, which would mean reshaping the flat `Api` into capability objects on a young library.
- **Raised by:** unknown
- **Check:** none

### Main owns all state, and every client is a view

- **Why:** any client can then send prompts and answer requests, and drafts follow the user between them. The first answer to a request wins, and the last write to a draft.
- **Raised by:** unknown
- **Check:** none

### API methods never depend on Electron

- **Why:** without native dialogs, the dock or a local window, every method works from a remote client. The preload keeps only what is genuinely desktop-only.
- **Raised by:** unknown
- **Check:** none

### Updates restart the app when agents are idle

- **Why:** resuming from transcripts once no session is mid-turn or waiting for input loses nothing. Not built yet: see [the plan](PLAN.md#updating-without-losing-work).
- **Rejected:** handing live sessions over, since a new SDK instance can't reattach to a running `claude` process. Splitting main into a daemon for this, since most changes land in the services it would contain.
- **Raised by:** unknown
- **Check:** none

### Tech stack

- **Why:** the reasons are in the table. Check current versions and APIs against documentation when adding to it.
- **Raised by:** unknown
- **Check:** none

| Concern | Choice | Reason |
|---|---|---|
| Shell and build | Electron with `electron-vite` | See above |
| UI | React | The chat UI is the hardest part; agents are most fluent in React |
| Styling and UI components | Tailwind CSS 4, shadcn/ui | Components are copied into the repo, so we own them. AI Elements builds on this stack |
| Layout | `react-resizable-panels`: `Workspace` for the tab area, panel groups for the file tree sidebar | Tabsets in splits, drag-to-split, a serialisable layout per project, custom tabs and per-tab mount behaviour. It is new and changing fast: pin an exact version and keep it behind a thin wrapper of our own |
| Chat UI | Our own components, started from AI Elements and adapted; `streamdown` for Markdown | AI Elements is copied source and presentational, so our agent abstraction stays the only message model. Streamdown renders incomplete Markdown correctly while it streams. Rejected: assistant-ui, still 0.x, whose runtime would add a second message model |
| Agent access to the IDE | `@modelcontextprotocol/sdk`: one MCP server over HTTP | Both agents accept MCP servers, so the tools are identical for both |
| Terminal | `@xterm/xterm`, `@xterm/addon-serialize`, `node-pty` | Interactive terminals, with serialised scrollback for restore |
| Config editing and diffs | CodeMirror 6, `@codemirror/merge` | Highlighting and diffs. Rejected: Monaco, for its weight |
| File watching | `@parcel/watcher` | Native, and scales to large repositories (VS Code uses it) |
| Git | The `git` CLI | Uses the user's own config, credentials and hooks. Rejected: isomorphic-git (its own auth, no blame of unsaved text), nodegit (another native module for EL8), and graph libraries (they draw illustrations rather than lay out a real log) |
| Persistence | JSON files in the app data directory | Workspace layouts and attention state are small. Add SQLite only if a real need appears |
| Process logs | Bounded in-memory ring buffers per process | Bounded retention with no storage |
| SQL | Electron's built-in `node:sqlite`, in a child process per connection; `pg` and `pg-cursor` for Postgres | `node:sqlite` needs no native module on EL8, but is synchronous, so cancelling kills the child. The cursor fetches only the rows shown |
| Remote access | A WebSocket server in main (`ws`), published with `tailscale serve`; Web Push | `tailscale serve` gives the tailnet-only exposure and the HTTPS that a home-screen web app and push need |
| Fuzzy matching | `fzf`, the JavaScript port, bundled into the renderer | fzf's ranking without its binary on each machine or a process per keystroke |
| Tests | Vitest; Playwright driving Electron | Lets agents verify their own UI work |
| Package manager and Node | pnpm; Node through `asdf` | Development happens on the Mac only |

## Workspace

### Everything is a tab, except the file tree

- **Why:** not recorded. Sessions, files, terminals, process output, git views and SQL files are all tabs in the main area. The file tree is a collapsible side panel.
- **Rejected:** a bottom panel for terminals.
- **Raised by:** unknown
- **Check:** none

### One window holds several projects and shows one at a time

- **Why:** not recorded. Tabs never mix across projects, and each project keeps its own tabs and layout. [Several windows](docs/plans/24-project-windows.md) are planned, with each project in one of them.
- **Raised by:** unknown
- **Check:** `e2e/projects.spec.ts` "opens projects, keeps tabs per project, and restores them after restart"

### Projects open and close explicitly, and switching away stops nothing

- **Why:** closing a project is how its sessions, terminals and processes are released. Its layout and conversations are kept to reopen.
- **Rejected:** releasing resources automatically when idle, as a requirement. It's an optional optimisation.
- **Raised by:** unknown
- **Check:** none

### Only the current project is open at launch

- **Why:** nothing runs across a restart, so open means used since launch.
- **Raised by:** unknown
- **Check:** `src/main/project-store.test.ts` "starts with only the active project open"

### Every open project that fits has a tile in the title bar, and closed ones never do

- **Why:** switching is one click, and a tile means its project is in use. Tiles keep the order projects were opened in, so one never moves under the pointer. The least recently active lose theirs first.
- **Rejected:** a × on hover to close one, since closing stops the project's sessions. It's in the context menu.
- **Raised by:** unknown
- **Check:** `src/renderer/src/project-menu.test.ts` "keeps open projects in the order they were opened"; `src/renderer/src/project-menu.test.ts` "drops the least recently active when they don't fit, never the current one"

### Shortcuts follow WebStorm's macOS keymap

- **Why:** it's the user's muscle memory. Elsewhere the modifier is Ctrl.
- **Rejected:** ⌘1–9.
- **Raised by:** unknown
- **Check:** none

### Shortcuts are fixed, not configurable

- **Why:** there's one user.
- **Raised by:** unknown
- **Check:** none

### Terminals and the code editor leave the app's shortcuts to the app

- **Why:** otherwise Ctrl+Shift would go to the shell on Linux, and Ctrl+Shift+[ would fold code. Any other focused widget takes a key it handles first. On Linux a terminal keeps plain Ctrl shortcuts such as Ctrl+W, which are the shell's.
- **Raised by:** unknown
- **Check:** none

## Attention

### Attention means unseen activity, at two levels

- **Why:** waiting for input blocks work, so it's the stronger signal and stays until answered, even once seen. An unread finished turn is weaker, and viewing it clears it. One definition serves the inbox, the badge, notifications and Web Push, so they all agree.
- **Raised by:** unknown
- **Check:** `src/shared/attention.test.ts`

### The projects menu is the inbox

- **Why:** the user can tell when another project needs them without a list of projects always on screen. It sits left of the tiles so that it doesn't move as they come and go. Its count is one neutral colour, since one colour can't say "one waiting, one unread".
- **Raised by:** unknown
- **Check:** `src/renderer/src/project-menu.test.ts` "orders sessions most pressing first, and keeps a closed project with unread sessions with the open ones"

### There's no shortcut to jump to the next project needing attention

- **Why:** not recorded.
- **Raised by:** unknown
- **Check:** none

### A crashed process shows only in its project's row, not in the count or badge

- **Why:** it's a secondary signal.
- **Raised by:** unknown
- **Check:** none

### Unread sessions survive a restart

- **Why:** not recorded. Closing a session's tab marks it seen, so it doesn't return to the inbox after every restart. Closing its project doesn't.
- **Raised by:** unknown
- **Check:** `e2e/attention.spec.ts` "keeps a session unread across a restart until it is seen"; `src/main/session-manager.test.ts` "marks a session seen when its tab closes, loaded or not"

### The user is away after a minute idle or when the screen locks, not when the window loses focus

- **Why:** walking away with Escritoire in front shouldn't mark turns read, and should still notify the phone.
- **Raised by:** unknown
- **Check:** `src/main/clients.test.ts` "counts a session visible while any present client shows it"; `src/main/push-attention.test.ts` "to a subscribed device while the user is away from the desktop"

## Agent sessions

### Sessions are a graphical chat, with the Claude Code VS Code extension as the reference

- **Why:** the user prefers it to the terminal UI. When behaviour is in doubt, do what it does, input side included.
- **Rejected:** a terminal UI.
- **Raised by:** unknown
- **Check:** none

### A session's agent is fixed once it has messages

- **Why:** transcripts aren't portable between agents.
- **Raised by:** unknown
- **Check:** none

### The agent resumes when the user sends a message, not when they look

- **Why:** not recorded. Viewing a tab or typing a draft starts nothing, and saved history is shown without the agent. One exception: opening the usage popover starts it, to get fresh figures.
- **Raised by:** unknown
- **Check:** `e2e/agent-turns.spec.ts` "restores a conversation after a restart, resuming the agent only when sent a message"

### Closing a session mid-turn asks first

- **Why:** closing stops the agent. The desktop and phone behave the same.
- **Raised by:** unknown
- **Check:** `e2e/agent-turns.spec.ts` "asks before closing the tab of a working session"

### Esc in the composer interrupts the agent

- **Why:** it was removed, and missed.
- **Rejected:** the stop button only. Esc had seemed too easy to hit by accident.
- **Raised by:** unknown
- **Check:** `e2e/agent-turns.spec.ts` "stops a turn with Esc"

### Codex modes are Codex's own presets, each a sandbox and an approval policy together

- **Why:** they're read only, auto and full access. In an untrusted folder, "on-request" alone asks before every edit yet runs any command unasked.
- **Rejected:** choosing only an approval policy, since the sandbox would then come from Codex's config and folder trust. Permission profiles, still experimental in app-server.
- **Raised by:** unknown
- **Check:** `src/main/agents/codex.test.ts` "resumes in the chosen mode and switches sandbox only when the mode changes it"

### A session always runs with an explicit effort

- **Why:** Claude doesn't say which level its default stands for. Without a remembered choice, the session takes the model's default if it reports one, or else the middle level.
- **Raised by:** unknown
- **Check:** `src/shared/session-settings.test.ts` "pins an unset effort or one the model lacks, and leaves a valid one"

### Choosing a model or effort also sets it for new sessions, unless Shift is held

- **Why:** not recorded.
- **Raised by:** unknown
- **Check:** `e2e/agent-turns.spec.ts` "remembers the model and effort chosen for future sessions, unless Shift was held"

### A cold session offers to continue in a new one instead of resuming

- **Why:** a cold resume rewrites the whole conversation to the cache, at about 40 times the cost of a warm turn. The hand-off keeps every user message, since they say what the session was about, and the agent's last reply. Nothing is sent until the user adds their instruction.
- **Rejected:** keeping the agent's earlier replies too. Short answers such as "yes, option 2" lose what they referred to, but the working tree and last reply usually cover it.
- **Raised by:** unknown
- **Check:** `src/main/handoff.test.ts` "keeps the user's messages in order and the agent's final top-level reply"; `src/main/session-manager.test.ts` "continues in a new session with a hand-off in its draft, which clients follow"

### Editing a past message branches the session and leaves the original alone

- **Why:** not recorded. The original stays available in past sessions.
- **Raised by:** unknown
- **Check:** `e2e/agent-turns.spec.ts` "edits a past message in a branch of the session, keeping the original"

### Continuing after a usage limit happens only when the user asks

- **Why:** it spends their allowance unattended.
- **Raised by:** unknown
- **Check:** none

### A draft or queued message is never silently replaced

- **Why:** not recorded. Recalling sent prompts never replaces a draft, a message being edited is held back, and an edit that arrives after its message went is refused. Quitting mid-turn does lose the queue, which isn't saved.
- **Raised by:** unknown
- **Check:** `e2e/agent-turns.spec.ts` "brings back sent prompts with the up arrow, without replacing a draft"; `src/main/session-queue.test.ts` "blocks the held head and what waits behind it until released"; `src/main/session-queue.test.ts` "reports an edit that arrives after the message went"

### Tables in agent messages and Markdown previews are never height-capped

- **Why:** a table scrolling inside a scrolling transcript is hard to read.
- **Rejected:** Streamdown's default cap of 300px.
- **Raised by:** unknown
- **Check:** none

## Processes

### The IDE owns project processes, not any agent or tab

- **Why:** if the user runs a process, agents can't see its output. If an agent runs it, the user can't easily see its status, and has to remember which session owns it. The design learns from [The Running Man](https://github.com/elbeanio/the_running_man), but doesn't depend on it.
- **Raised by:** unknown
- **Check:** none

### Agents and the user share one interface to processes

- **Why:** they see the same data, not parallel systems, and "is it already running?" is cheap to answer before starting anything. Sessions the IDE starts get it without configuration. Sessions started elsewhere don't, which is accepted.
- **Raised by:** unknown
- **Check:** `src/main/ide-server.test.ts` "agents start and inspect processes in their own project"

### There's one copy of each process per project, directory and command

- **Why:** starting one that's already running returns it, so requests at the same time can't create duplicates. A script run from its icon and the same command run by an agent are the same process.
- **Raised by:** unknown
- **Check:** `src/main/supervisor.test.ts` "one process per directory and command, however the directory is written"; `src/main/supervisor.test.ts` "a task and the command it runs are the same process"

### Agents' long-running commands go through the supervisor

- **Why:** the user can then see and control them. Claude's background Bash calls are refused with a pointer to it, and Codex is instructed. Commands that finish (tests, lint, builds) run in the foreground, untouched. It doesn't try to catch every way a shell command can detach.
- **Raised by:** unknown
- **Check:** none

### Processes die with the app, even if it crashes

- **Why:** each runs under a pty, so the kernel hangs it up when the app goes.
- **Rejected:** a helper process, unless ones that ignore `SIGHUP` or detach become a real problem. Killing processes by saved id on the next launch, since ids can be reused.
- **Raised by:** unknown
- **Check:** `src/main/supervisor.test.ts` "processes die with the app that owns their pty"

### Scripts run from an icon beside them in their file

- **Why:** not recorded. It works as WebStorm does, in `package.json` and `mise.toml`.
- **Rejected:** a discovery pass over unopened files.
- **Raised by:** unknown
- **Check:** `e2e/processes.spec.ts` "runs package.json scripts from the gutter as supervised processes"

## Files and git

### Edits save themselves, promptly, and are never dropped silently

- **Why:** there's no manual save, so don't design around long-lived unsaved buffers. If an edit can't be saved, its file stays open showing why.
- **Raised by:** unknown
- **Check:** `src/renderer/src/file/file-document.test.ts` "saves once typing stops"; `e2e/files.spec.ts` "keeps a file open, and stays in its project, while its edit cannot be saved"

### New files are always real files in the project

- **Why:** autosave, the tree, git, SQL connections and agents then all work on them unchanged. Scratch files go in `.scratch/`, and whether git ignores it is up to each project.
- **Rejected:** unsaved buffers.
- **Raised by:** unknown
- **Check:** `e2e/files.spec.ts` "creates scratch and named files, and renames them"

### Deleting a file moves it to the trash without asking

- **Why:** the trash takes the place of a confirmation.
- **Raised by:** unknown
- **Check:** none

### Files outside the project can be read and edited, but tree changes are confined to the project

- **Why:** agents link to files elsewhere, and this gives clients nothing they couldn't do in a terminal.
- **Raised by:** unknown
- **Check:** `src/main/project-files.test.ts` "reads and writes files outside the project, but changes only its tree"

### Diffs compare lines first, then words within the changed lines

- **Why:** it's how git does it, and stays readable in rewritten prose.
- **Rejected:** `@codemirror/merge`'s own character diff, which matched stray letters and turned a few edited paragraphs into one big red block.
- **Raised by:** unknown
- **Check:** `src/renderer/src/file/line-diff.test.ts` "keeps unchanged lines between changes out of the chunks"; `src/renderer/src/file/line-diff.test.ts` "highlights the words that changed within a changed line"

## Terminals

### Closing a terminal's tab or project stops its shell, and reopening starts a fresh one

- **Why:** closing is how resources are released. Scrollback and the working directory are restored. Variables, virtualenvs and running jobs aren't.
- **Raised by:** unknown
- **Check:** `src/main/terminals.test.ts` "saves scrollback and directory when the project closes, and restores them once"

### Text printed in a terminal can't open files or run commands

- **Why:** a hostile file could be printed with `cat`. The `escritoire` command's requests carry a token that's random for each shell. The token is only as private as the shell's environment, so a program it starts can use it.
- **Raised by:** unknown
- **Check:** `src/main/terminals.test.ts` "a request printed rather than sent by the shell's own program is ignored"; `src/main/screen.test.ts` "ignores requests with the wrong token, no token, or a malformed body"

## SQL

### SQL is run from files, not a console

- **Why:** not recorded. It works as DataGrip does.
- **Raised by:** unknown
- **Check:** `e2e/sql.spec.ts` "runs statements from a SQL file on a saved connection and shows the results"

### Escritoire stores no database passwords

- **Why:** they stay in `PGPASSWORD` or `~/.pgpass`, so psql shares them, as git uses the user's own credentials. A password typed in a connection's URL is moved there.
- **Raised by:** unknown
- **Check:** `src/main/sql/connection-store.test.ts` "moves a password to ~/.pgpass and stores the URL without it"

### A connection stays open between runs

- **Why:** transactions, `SET` and temporary tables carry over, as in psql.
- **Raised by:** unknown
- **Check:** `src/main/sql/databases.test.ts` "keeps the connection between runs, so a transaction carries over"

## Remote access

### Remote access is the IDE's own API, served over Tailscale

- **Why:** it covers both agents, adds no second session model and extends to remote sessions between computers. It's for the personal machine only, as Tailscale isn't allowed on the work one. `ssh -L` works too.
- **Rejected:** Claude Remote Control (alpha, needs the user's claude.ai token, Claude only). A fork of Orca. A relay or tunnel of our own, which is a large security surface and would circumvent the Tailscale ban at work.
- **Raised by:** unknown
- **Check:** `e2e/remote.spec.ts` "publishes remote access with Tailscale when its command is found"

### Remote access is off by default

- **Why:** nothing then listens on its port, which is how it stays on the work machine.
- **Raised by:** unknown
- **Check:** none

### Nothing listens beyond 127.0.0.1

- **Why:** not recorded in general, but the process controls agents use must not be exposed on the network. Remote access publishes its listener through Tailscale or `ssh -L` instead.
- **Raised by:** unknown
- **Check:** none

### A browser has to pair, as well as being on the tailnet

- **Why:** WebSockets ignore CORS, so any web page could reach the loopback port, and an agent on the same machine could answer its own permission requests. The user types a code the desktop shows. Only hashes of tokens are stored, and tokens never travel in a URL.
- **Rejected:** relying on Tailscale alone.
- **Raised by:** unknown
- **Check:** `src/main/remote-access.test.ts` "pairs a device with the code, keeping only a hash of its token"; `src/main/remote-access.test.ts` "refuses other hosts, and pages from other origins"

### Remote access is managed only from the desktop

- **Why:** not recorded.
- **Raised by:** unknown
- **Check:** `src/main/api.test.ts` "keeps remote access management to the desktop"

### The phone runs the same renderer build, with its own layout

- **Why:** there's no second message model to keep in step.
- **Rejected:** a separate mobile app.
- **Raised by:** unknown
- **Check:** `e2e/remote.spec.ts` "a phone drives a session from its own layout"

### The phone never changes the desktop's layout

- **Why:** a project's saved layout belongs to the desktop. A session opened on the phone gets no desktop tab, but shows in the projects menu.
- **Raised by:** unknown
- **Check:** none

### Closing a session means the same on every client

- **Why:** closing its row on the phone does what closing its tab would, and closes it everywhere.
- **Raised by:** unknown
- **Check:** `src/main/clients.test.ts` "closes a session for every client, telling the others"

### A terminal keeps its size until another client types in it or resizes it

- **Why:** attaching a phone shouldn't shrink the desktop's terminal.
- **Raised by:** unknown
- **Check:** `src/main/screens.test.ts` "keeps the desktop's size when a phone attaches, until the phone types"

### A lost connection fails its requests, then rebuilds from fresh snapshots

- **Why:** nothing can then show stale state. It resets scroll positions, which is accepted.
- **Rejected:** retrying requests that were in flight. A replay log.
- **Raised by:** unknown
- **Check:** `src/main/api-server.test.ts` "fails calls in flight, then serves later calls on a new connection"; `e2e/remote.spec.ts` "a paired browser recovers in its own project when the connection returns"

### Web Push is the only thing Escritoire itself sends off the tailnet

- **Why:** messages have to go through Apple's or Google's push service. They're encrypted to the browser, so those services see only that one was sent.
- **Raised by:** unknown
- **Check:** none

## Design language

### Navigation is the desk and content is the paper

- **Why:** not recorded. The header, file tree, tab strip and status row are lightly green-tinted, at 13px. Tab content is plain, at 14px. The composer is the next line of the page, with no box or focus ring. Menus and dialogs are lifted off the desk by a firm edge and a two-layer shadow.
- **Raised by:** unknown
- **Check:** none

### There's one colour, leather green, and it means primary or live

- **Why:** not recorded. Everything else is ink at two strengths, except session attention and git status, which keep their own colours. Hover and selection are ink over whatever is beneath, so they show on desk and paper alike.
- **Raised by:** unknown
- **Check:** none

### Sizes come from a small set

- **Why:** not recorded. Rows are 26px on the desk, 32px on the paper and 44px on a phone. Radii are 4px for rows and chips, 6px for inputs and menus, and 10px for dialogs.
- **Raised by:** unknown
- **Check:** none

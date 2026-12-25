# 24. Support several windows, each project in one window

Treat each window as its own client. Each project belongs to one window, though a window may have several. Update [the spec's entry on projects and windows](../../SPEC.md#one-window-holds-several-projects-and-shows-one-at-a-time) when the feature ships.

## Completion check

Show different projects in two windows, switch one, and verify the other keeps its project. Choose the other window's project from the first window and verify the other window is focused instead.

[Work plan](../../PLAN.md)

## Finding (27 November 2026)

Back burner until you want it: it's a feature, and nothing yet asks for it. Most of the groundwork exists. Each window would already be its own client, since the desktop talks to main over the WebSocket, and `Clients` already keeps an active project per connection. What's missing:

- **Window management in main**: a New Window command, a list of windows and their projects saved for the next start (today `lastActiveProject` is one global value), and `createWindow` called per window.
- **Routing desktop-only events to one window.** `focusSession` goes to every desktop client (`clients.ts`), so a notification click would switch every window to that project. It should go to the window showing the project, or else the focused one. Desktop attention (`desktop-attention.ts`) is attached to one window.
- **One writer per layout.** The layout is saved per project, and `ProjectWorkspace` closes sessions and terminals whose tabs vanish. Two windows on one project would overwrite each other's layout and close each other's items.

**Decided:** a window may have several projects open, but each project belongs to one window. Choosing a project that belongs to another window focuses that window. Each project's layout then has one writer, which removes the dependency on 23 and the brief's check of "shared session visibility when both windows show the same project". The spec's entry becomes "several projects per window, one in view at a time, and each project in one window".

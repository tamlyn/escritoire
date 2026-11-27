# 32. Share project-scoped editor context with agents

Users usually @-mention files. If deeper context is needed, supply the active file and selection for the session's own project from the most recently active client there. Give Claude and Codex the same behavior. Show a diff only when the user asks.

## Completion check

Switch the viewing client to another project and check the original session still gets its own last active editor and selection. Request a diff explicitly.

[Work plan](../../PLAN.md)

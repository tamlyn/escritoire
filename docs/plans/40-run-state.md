# 40. Share run lifecycle state between the agent adapters

`ClaudeRun` and `CodexRun` ([claude.ts](../../src/main/agents/claude.ts), [codex.ts](../../src/main/agents/codex.ts)) each implement the same lifecycle:

- They avoid emitting a status that hasn't changed.
- On failure they resolve pending requests, emit `errored` and end.
- They drop events once closed.

`CodexRun` also keeps its own `queue` and `drain` beside SessionManager's queue. It waits for a turn to finish starting by polling with `setTimeout(0)`.

Extract a small run-state module for status changes, pending requests and the closed guard, and have both runs use it. Once [19](19-queue-ownership.md) gives each session one queue owner, Codex's queue shrinks to "one turn starting at a time".

**Locality and leverage.** The [conformance suite](../../src/main/agents/agent-run.test.ts) already pins the contract, so the risk is the two adapters drifting apart, not untested behaviour. The extracted module gets its own tests for these lifecycle steps. Do it after 19, or when a third adapter arrives.

## Completion check

The conformance suite passes unchanged. Codex no longer polls while a turn starts.

[Work plan](../../PLAN.md)

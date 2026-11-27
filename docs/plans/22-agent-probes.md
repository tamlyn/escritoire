# 22. Unify the cache for agent probes

Setting choices, commands and past sessions are cached at four levels with different keys and lifetimes. The renderer ignores the project in its key. Give SessionManager ownership of one stale-while-refresh policy with project and agent scope.

## Completion check

Request choices and commands in two projects. Verify each receives its own values, repeated requests share in-flight work and refreshed results become available.

[Work plan](../../PLAN.md)

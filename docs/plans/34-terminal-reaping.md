# 34. Investigate reliable idle terminal detection

Automatic terminal reaping needs reliable idle detection on both supported platforms. A foreground process name alone is insufficient. Keep uncertain terminals running.

## Completion check

Check idle shells, foreground jobs and ambiguous cases on macOS and Linux before enabling automatic release.

[Work plan](../../PLAN.md)

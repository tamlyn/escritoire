# 31. Keep shells alive across an update if needed

Pursue only if losing the running shell despite restored scrollback and directory proves painful. Evaluate a long-lived process holding the ptys, as in VS Code's pty host.

## Completion check

Identify a shell workload that the current restart loses. Verify the same running workload can be reattached after a restart.

[Work plan](../../PLAN.md)

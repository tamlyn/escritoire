# 28. Run a remote host without a window

Follow task 27 when a host needs unattended operation. Add `--headless` to start remote access, print a pairing code, stay alive without a window and route attention to push. On Linux try `--ozone-platform=headless`, then Xvfb. Until then, `xvfb-run` with one-time pairing through the hidden window is the workaround. A plain Node host is a possible later step involving window creation, `presence.ts`, `desktop-attention.ts`, `shell.trashItem` and `app.getPath`.

## Completion check

Start on a machine without a display, pair from the printed code, and observe a push notification while a hosted session waits for attention.

[Work plan](../../PLAN.md)

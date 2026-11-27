# 23. Give main ownership of open sessions and terminals

The desktop infers open items from tabs, `ProjectStore.sessionTabs` parses saved layout, and the phone combines main's loaded sessions, desktop terminal tabs and localStorage. Represent the project's open sessions and terminals in main and have clients open and close them there. Discuss how to restore existing projects. The desktop owns its layout and the phone only reads it.

## Completion check

Open an item on one client, switch projects and inspect the open items on another client. Close and reopen the project and verify its saved items and desktop layout.

[Work plan](../../PLAN.md)

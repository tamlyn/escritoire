# Upkeep

Last run: 2026-12-13, at 123e303

## Open

## Decided

- `createApi` closing a database before saving or deleting its connection: by design, as sequencing between services, which CLAUDE.md gives to `createApi` (2026-12-03).
- `ProjectFiles` keeping the IDE's last write per file until the project is unwatched: by design, as its comment explains. Dropping an entry on the first match would misread a write that the watcher reports part-way through (2026-12-03).

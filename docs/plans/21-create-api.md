# 21. Move domain rules out of createApi

Move SQL password handling in `~/.pgpass`, SQL connection mappings on file rename, and notifying other clients of a successful write into their owning modules. Move `createApi` into an Electron-free file. The git fallback for listing files is already wired into `FileLists` at startup.

## Completion check

Exercise the rules without starting Electron. Check password-free saved URLs, mappings following a rename and notifications reaching other clients after a successful save.

[Work plan](../../PLAN.md)

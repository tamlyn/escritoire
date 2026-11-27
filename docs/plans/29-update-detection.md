# 29. Decide how running installations notice an update

The macOS build is a bare app directory and Linux ships a tarball. Decide how an update is installed and detected on each platform. With `asar` off, replacing files while the app is running can break a later module load.

## Completion check

Describe an installation and detection sequence on each platform that leaves the running version's files usable until restart.

[Work plan](../../PLAN.md)

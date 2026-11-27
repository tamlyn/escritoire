# 30. Restart for an update without losing an agent turn

After task 29, announce a ready update and wait until no agent is mid-turn or waiting for input. Offer restart now for cases such as an overnight permission request. Resume sessions from transcripts on the next send, per decision 13. Restart the supervised processes that were running. Account for the interruption of one-off migrations and SQL queries. Shells already restore their scrollback and directory.

## Completion check

Exercise an idle restart, a busy session, a pending permission request and a manually requested restart. Check session resumption and which supervised processes start again.

[Work plan](../../PLAN.md)

# Hourly Mode MVP

Hourly Mode is a separate navigation destination. It leaves the existing work-hours dashboard and its calculations intact.

- Each account can configure morning, evening, and night shift names and times. An overnight window such as 23:00–07:00 is stored as an eight-hour shift.
- A shift record snapshots the configured times when it is logged. Later changes to shift settings do not rewrite history.
- Monthly summary leads with completed shift count. Hours are secondary. The next reward tier is based on monthly hours; the screen also estimates remaining shifts using the user's average shift length (or the average enabled shift duration before the first record).
- Reward tiers are display/tracking values in ILS. Timey does not process payroll or pay rewards.
- One shift of a given configured type per user per date is allowed. A repeated save is an upsert to that unique row, preventing an accidental duplicate.
- The new tables use owner-only RLS. The integration test verifies that a second authenticated account and anonymous access cannot read a user's hourly data.

The database migration must be applied before the new screen can persist or load data. Until then, the screen reports that the database update is pending. Current local test accounts do not have the credentials to run the live RLS test, so it is skipped locally and must run in an authorized staging project after migration.

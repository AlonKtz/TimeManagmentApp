# Reliability and operations controls

## Implemented in the app/repository

- REST requests time out after 12 seconds and return short user-facing network/timeout errors.
- Identical read requests share an in-flight request and a 500 ms cache. Entry reads use bounded pages of 500 rows (maximum 50,000).
- Entry writes use 100-row database batches with at most four requests in flight, wait for every result, then reload authoritative server state on any failure. The UI confirms success only after persistence succeeds and blocks repeated form submits.
- Clock actions have an in-process duplicate guard. This reduces accidental double taps; it is not a server-side idempotency guarantee across devices.
- Local CSV/Excel import is limited to 10 MB and 20,000 rows. ExcelJS remains lazy loaded, and static assets are minified. GitHub Pages serves the static app; source files do not need a separate compression step.
- Authenticated client errors are wired to report only a fixed operation name, event kind, and HTTP status. The new database migration caps this to 10 records per user per hour and excludes message text, URLs, stack traces, and request data. Centralized logging starts only after that migration is applied to Supabase.
- GitHub Actions checks the app, version manifest, Supabase Auth, and Supabase REST API every 15 minutes, retries once, emails only on failures, and fails the workflow if an endpoint stays unhealthy.

## Controls that still live in provider settings

- Supabase Auth rate limits are adjustable in the Supabase dashboard under **Authentication → Rate Limits**. The browser app cannot securely enforce a project-wide limit: a user can bypass JavaScript. Review current values and tune them for expected use before inviting many users.
- The app has no subscription or payment integration, so duplicate payment/subscription prevention is currently not applicable. If payments are added, use server-created provider idempotency keys and unique database constraints; a disabled button alone is not payment protection.
- Supabase Free has no configurable spend cap. Spend caps are a paid-plan control; do not treat client request throttles as a substitute. Upgrade only if you decide the availability/cost features justify it.
- Routine app operation requires no daily or weekly human action: the GitHub checks run on schedule and only send an email when something fails. This does not close the Free-plan backup gap. Supabase does not provide scheduled managed database backups on Free, so a zero-maintenance recovery plan needs either a paid Supabase backup feature or a one-time setup of a separate private backup destination and credentials.

## Backup restore drill (not yet performed)

This repository does not have a safe staging project or private backup destination credentials, so a real restore was not run. It would be irresponsible to store production HR data in this public repository or its public CI artifacts. A backup destination and credentials must be selected once before an automated backup and restore drill can be built. Never put production HR data in this repository, CI artifacts, or a public issue.

## Monitoring limits

GitHub scheduled workflows can start late and are not a hard real-time monitor. This check measures public endpoint availability, not full browser rendering or every database query. The daily QA workflow remains the deeper functional check.

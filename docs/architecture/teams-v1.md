# Timey team architecture, v1

## Purpose

Move from one global `admin`/`user` distinction to isolated teams while keeping the existing browser app usable on desktop and mobile. Team separation must be enforced by Postgres RLS; filtering rows in React is not a security boundary.

This is a design proposal for review. It does not change the production database.

## Current state and constraints

- `profiles.role` currently uses `admin` and `user`.
- `time_entries` and `days_off` are user-owned. `settings` and `day_overrides` are global.
- The app calls Supabase REST directly from the browser. No service-role key may be added to the client.
- Profile self-service fields and role/compensation fields must remain separate at the database privilege level.
- Sign-up currently has no invitation service or email delivery flow.
- The app fetches all of a user's time entries on initial load. Team work must not add manager-wide unbounded history reads.

## Role model

Use two layers so a platform owner can also be the manager of the initial team without making team roles global:

1. A `platform_superusers` table contains the single platform superuser identity. Use a constrained singleton slot so the database enforces one row. The client cannot insert or update this table. Bootstrap the owner through a one-time, reviewed database operation after verifying the account; never infer superuser status from a client request.
2. A `team_memberships` row gives each active user exactly one team and one team role: `team_manager` or `employee`. Keep ended rows for transfer history and enforce one active membership per user.

The superuser is a platform capability, not a team role. A superuser may have a team membership. Enforce at most one active manager per team with a partial unique index. Enforce at most one active team per user with a unique constraint on `user_id`.

## Tables

### `teams`

- `id uuid primary key`
- `name text not null`
- `slug text not null unique`
- `status text not null check (status in ('active','suspended'))`
- `created_at timestamptz not null default now()`

### `team_memberships`

- `id uuid primary key`
- `user_id uuid not null references auth.users(id) on delete cascade`
- `team_id uuid not null references teams(id)`
- `role text not null check (role in ('team_manager','employee'))`
- `active boolean not null default true`
- `created_at timestamptz not null default now()`
- `ended_at timestamptz` for membership history.
- Index `(team_id, role, user_id)` and partial unique indexes on `user_id where active` and `team_id where role='team_manager' and active`.

### `team_settings`

Move the current global standard-hours and holiday-hours settings into team-owned records. Keep date overrides in a team-owned table keyed by `(team_id, date)`. Validate hour ranges and setting shapes on the server; JSON from the browser is not trusted just because the current UI generated it.

### `job_types`

- `id uuid primary key`
- `team_id uuid not null references teams(id)`
- `name text not null` (single word, at most 10 characters)
- `schedule jsonb not null` with a database check/trigger for supported weekdays and 0–24 hour values
- `active boolean not null default true`
- Unique `(team_id, lower(name))`.

Keep employee-specific percentage/custom-hour exceptions separate from team defaults. Keep Excel workbook layout configuration separate from worked-hours policy.

## Access rules

| Data/action | Employee | Team manager | Superuser |
| --- | --- | --- | --- |
| Read own profile, entries, leave | Yes | Yes | Yes |
| Change own punch and approved personal settings | Own rows only | Own rows only | Own rows only |
| Read team roster and team entries | No | Own active team only | Explicit platform admin path |
| Change team hours, job types, export settings | No | Own active team only | Yes |
| Assign or transfer memberships; replace manager | No | No | Yes |
| Grant/revoke superuser | No | No | One-time controlled operation; never client self-service |

Implement RLS policies using `auth.uid()` and narrowly scoped helper functions such as `is_platform_superuser()` and `is_team_manager(team_id)`. Helpers must be `SECURITY DEFINER` only when needed, set an empty/fixed `search_path`, fully qualify objects, reject unauthenticated calls, and have `EXECUTE` revoked from `PUBLIC` and `anon`. Every table must have explicit grants and policies; a manager must not be able to supply a different `team_id` to bypass policy checks. Enforce one active manager per active team transactionally: the unique index prevents two, and a deferred constraint trigger or checked manager-assignment RPC prevents an active team from ending a transaction without one.

Keep profile UPDATE grants column-scoped. Team membership and role columns are changed only by server-side functions that verify the caller's platform authority.

## Sign-up and membership

Do not accept a team ID from public sign-up. For v1, use manager-created, single-use, expiring invite codes stored as hashes. An authenticated `accept_team_invite` function atomically validates and consumes an invite, then creates the membership. A code must not expose whether another team or user exists. Until invite support ships, new accounts remain unassigned and cannot read team-scoped data; the superuser assigns them through the admin path.

Managers can create/revoke invites for their own team but cannot change an existing member's team or role. The superuser handles transfers, manager replacement, suspension, and offboarding. Offboarding removes active membership and blocks further team reads while preserving historical records unless the account is explicitly deleted.

## Migration and rollout

1. Finish the current RLS/security PR and verify the live owner account before any role backfill. The current `admin` flag is not sufficient evidence for superuser status because it was writable before the fix.
2. Add the new tables, indexes, constraints, helper functions, and RLS policies. Keep legacy tables intact during this step.
3. In one reviewed transaction, create a default team, backfill every existing profile into it, and convert the verified legacy admin to a `team_manager` membership. Add the verified owner separately to `platform_superusers`. Preserve all existing profiles, entries, leave, settings, and overrides.
4. Move team settings and overrides into the default team and compare row counts and values before switching reads.
5. Update auth normalization and app queries to use server-returned access data. Remove legacy `profiles.role` authorization only after all clients use memberships.
6. Add team-scoped manager screens and settings in separate PRs. Keep mobile and desktop feature parity.
7. After reconciliation, remove compatibility code in a later migration.

Rollback before team-specific writes: disable the new UI and restore the legacy read path. After teams have distinct settings, do not collapse them automatically into the old global rows; preserve the team tables and use a forward fix because a merge would lose team-specific values.

## Required tests before rollout

- An employee cannot change their role, team, or another user's data through direct REST calls.
- Team A manager can read/update only Team A configuration and read only Team A roster/entries; Team B rows return no data.
- A second active manager assignment for a team is rejected by the database.
- Invalid/expired/reused invite codes cannot create memberships; changing `team_id` in the request cannot bypass the invite function.
- Superuser-only assignment and manager replacement are denied to managers and employees.
- Existing counts and representative values reconcile across profiles, entries, leave, settings, and overrides.
- Playwright covers signup/invite, employee punch, manager roster/settings, and admin access at desktop and mobile viewport sizes.
- RLS tests run in CI against a disposable Supabase project with dedicated test accounts, never against production accounts.

## Performance and 2027 readiness

- Add indexes for membership lookup and `(user_id, date)` entry queries; use date-bounded dashboard reads and paginated history/export reads.
- Measure cold and warm usable-dashboard time on desktop and mobile before setting the p75 target. Bundle reduction alone is not the startup-time metric.
- Store schedules and overrides as date-aware team data; do not bake the current year into weekday/holiday calculations. Test year boundaries, leap years, and Israel daylight-saving transitions.
- Keep browser APIs behind small capability modules so a later native shell can add platform behavior without duplicating business rules or weakening server authorization.

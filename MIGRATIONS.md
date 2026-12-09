# Database migrations

The backend uses MongoDB (Mongoose). Schema changes are additive, and data changes
are made with [migrate-mongo](https://github.com/seppevs/migrate-mongo) migrations
in `migrations/`. Every migration:

- only adds or changes fields, never deletes documents;
- is safe to run more than once;
- has a `down` step to reverse it.

Applied migrations are recorded in the `migrations_changelog` collection.

## Commands

Run from `erianlewis_backend/`. They use `MONGO_URI` from `.env`.

| Command | What it does |
|---|---|
| `npm run migrate:status` | List every migration and whether it has been applied |
| `npm run migrate:up` | Apply all pending migrations, in order |
| `npm run migrate:down` | Reverse the **last applied** migration (run again to go further back) |

## Before running against a shared or production database

1. Take a backup, for example `mongodump --uri "$MONGO_URI" --out backup-YYYYMMDD`.
2. Run `npm run migrate:status` and check that the list is what you expect.
3. Set any variables the migrations need (see the table below).
4. Run `npm run migrate:up` and keep the console output.
5. Deploy the new backend code after the migrations have run.

To run against a different database without editing `.env`, prefix the command:
`MONGO_URI="mongodb://127.0.0.1:27017/alora_local" npm run migrate:up`.

## Migrations

| File | Module | What it does | Needs |
|---|---|---|---|
| `20261207000001-user-sessions.js` | M0 | Copies each user's existing single refresh token into the new `sessions` list (stored as a SHA-256 hash), so nobody is logged out by the multi-session upgrade. The old `refreshToken` field is left in place. `down` removes only the sessions it created. | — |
| `20261207000002-promote-super-admin.js` | M0 | Promotes the existing `ADMIN` account whose email is `SUPER_ADMIN_EMAIL` to `SUPER_ADMIN`. Skips if the variable is not set; refuses to promote a non-admin account. `down` sets it back to `ADMIN`. | `SUPER_ADMIN_EMAIL` |
| `20261207000003-owner-profile-fields.js` | M4 | Writes `loginEnabled: true` on existing landlord / agency / agent accounts where it is missing (so they keep their login), and gives every existing agency and agent a unique `slug` from its business name or name. Accounts that already have a slug are skipped. The ids it changed are kept in `migration_owner_profile_fields`; `down` removes only those values. | — |
| `20261207000004-indexes.js` | M4 | Creates indexes `users.slug` (unique, sparse), `users.agencyId`, `users.role+deletedAt`, `rentalproperties.createdBy+status`. Run after 003. `down` drops them. | — |
| `20261209000005-end-owner-sessions.js` | M8 | Clears `sessions` and the legacy `refreshToken` of every landlord, agency and agent account (owners never sign in). Nothing else on the account changes: `loginEnabled`, password, profile and listings are kept. Ids, roles and session counts (never tokens) are kept in `migration_end_owner_sessions`. `down` does nothing: ended sessions cannot be restored, by design. | — |

New `User` fields (`loginEnabled`, `deletedAt`, `sessions`) have schema defaults, so
existing documents need no backfill: a missing `loginEnabled` reads as `true` and a
missing `deletedAt` as "not deleted".

### M1 — no migration needed
The activity log adds optional fields to `auditlogs` (`summary`, `changedFields`,
`before`, `after`, `ip`, `userAgent`, `actor.name`); existing entries are left as they
are. Its new indexes (`createdAt`, `actor.userId`, `entity.type`, `entity.id`, `action`)
are created by Mongoose when the app starts (`autoIndex`, the default). If `autoIndex` is
ever turned off in production, create them with `AuditLog.syncIndexes()`.

### M1b, M2 — no migration needed
No new fields. Admin deactivation uses the existing `accountStatus` (`suspended`) and soft
delete uses `deletedAt` from M0. `pending_payment` accounts are not changed by any migration:
list them with `node scripts/reportPendingPayment.js` and activate them one by one from the dashboard.

### M3 — no migration needed
Subscriptions and self-registration were removed from the code only. The `plans` collection and
every user's subscription / Stripe fields are kept as they are. No account status is changed:
`pending_payment` accounts stay that way until an admin activates them.

### M4 — two migrations
Run `npm run migrate:up` once; it applies `...003-owner-profile-fields` and then `...004-indexes`.
Nothing is deleted and no existing value is overwritten. Tested locally: up, second up (no
changes), down. On the local copy of the data it created 1 slug and changed nothing else.

### M5 — no migration needed
`hideExactLocation` has a schema default (`false`), so existing listings keep showing their exact
location. The new `{ createdBy, status }` index is created by Mongoose at start-up (`autoIndex`). No
photo URLs are changed: existing Cloudinary photos keep working with either `STORAGE_DRIVER`.

### M6 — no migration needed
`filters.owner` on saved searches has a schema default (`''`); existing saved searches are unchanged
and read back with an empty owner.

### M8 — one migration, plus a retired field
Client decisions of Dec 8: owners never sign in, no pricing tier, viewings handled by the admin team.

**Before production:** take a backup, then run `npm run migrate:up` (applies
`...005-end-owner-sessions`). The code already refuses every owner login, refresh token and access
token, so the order does not matter for security; the migration only removes stored owner sessions.
Keep the console output (`ended the sessions of N owner account(s)`). Tested locally: up, second up
(no change), down (no-op).

No other data changes:
- `users.pricingTier` is **kept** in the database. The schema now marks it `select: false` without an
  enum, so it is never read, returned or written, and existing values are left untouched. To remove
  it some day, a separate migration with a backup would `$unset` it; nothing does that now.
- `users.loginEnabled` is kept as stored. Owner login is switched off in code
  (`OWNER_LOGIN_ENABLED` in `src/lib/types.js`), so turning it back on needs no data change.
- `availabilities` and `blockeddates` (owner time slots) are kept but no longer used.
- Existing `appointments` are kept with their stored status: `pending` reads as "new" and
  `confirmed` as "scheduled" in the admin dashboard; an admin's next status change writes the new
  value. New fields `timeWindow` and `adminNote` have defaults. New indexes on `appointments`
  (`createdAt`, `status+date`) and `inquiries` (`createdAt`) are created by Mongoose at start-up.

## Demo database for a client preview
For a demo database only (never production). Run in this order from `erianlewis_backend`, with
`MONGO_URI` set to the demo database (for example `.../alora_demo`):
1. `SEED_ADMIN_PASSWORD=... node scripts/seedDemoData.js`: islands, categories, demo landlord and
   agent profiles (no login since M8), renters, listings, reviews, inquiries, viewing requests, settings.
2. `SUPER_ADMIN_EMAIL=admin@demo.alora.test npx migrate-mongo up`: all migrations; the demo admin
   becomes Super Admin.
3. `SEED_TEAM_ADMIN_PASSWORD=... node scripts/seedShowcase.js`: a second admin (ADMIN), two agencies
   with linked agents, a profile-only landlord and their listings (two with the exact location
   hidden). Logged in the activity log as the demo admin.

All three are safe to re-run. They only touch `@demo.alora.test` accounts and reference data.

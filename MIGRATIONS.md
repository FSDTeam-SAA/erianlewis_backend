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

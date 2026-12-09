# API changes — admin-managed platform

All paths are under `/api/v1`. This file is updated after each module.

## M0 — Security fixes, roles, concurrent sessions

### Removed
| Endpoint | Why |
|---|---|
| `POST /auth/confirm-payment` | Activated any account by ID without authentication. |

### Changed
| Endpoint | Change |
|---|---|
| All admin routes (`adminMiddleware`) | Now actually stop non-admins (previously sent 403 but still ran the handler). Accept `ADMIN` and `SUPER_ADMIN`. |
| `POST /auth/login` | Creates a new session instead of replacing the previous one; several logins of the same or different accounts stay valid together. Soft-deleted and profile-only (`loginEnabled: false`) accounts get `404 User not found`. Access and refresh tokens now carry a session id (`sid`). |
| `POST /auth/refresh-access-token` | Rotates only the session that owns the token; a used refresh token stops working. Tokens issued before this change still work once and are converted into a session. |
| `POST /auth/logout` | Ends only the current session; the access token of that session stops working immediately. |
| `POST /auth/verify-code` | Issues tokens through the new session system. |
| `POST /auth/forget-password`, `POST /auth/reset-password` | Ignore soft-deleted and profile-only accounts. A password reset ends all of the account's sessions. |
| `GET /auth/google/callback` | Refuses admin, soft-deleted, profile-only, suspended and `pending_payment` accounts (redirects to `/sign-in?googleError=1`). |
| `PUT /user/:id` (admin) | Accepts only profile fields (`firstName`, `lastName`, `phone`, `email`, `username`, `dob`, `gender`, `bio`, `address`, `language`, `entityType`, `individual`, `business`, optional `password`). `role`, `accountStatus` and other fields are ignored. Password is hashed (min 8 characters) and ends the user's sessions. Admin accounts return 403. Validation errors return 400. |
| `DELETE /user/:id` (admin) | Returns 403 for admin accounts. |
| `PUT /user/:id/suspend` | Also refuses `SUPER_ADMIN` accounts. |
| `GET /user/all-accounts` | Excludes `ADMIN`, `SUPER_ADMIN` and soft-deleted accounts. |
| `GET /user/all-admins` | Returns `ADMIN` and `SUPER_ADMIN` accounts. |
| `POST /rental-properties` | Only `LANDLORD`, `AGENCY` and `AGENT` accounts (was: any logged-in user). |
| `GET /categories/admin` | Now requires an admin (was: any logged-in user). |

### New roles
`SUPER_ADMIN` and `AGENCY` are valid values of `User.role` and `RentalProperty.createdByRole`.

## M1 — Activity log

Every create, update and delete an admin (`ADMIN` or `SUPER_ADMIN`) makes on accounts
(renters, landlords, agencies, agents, admins) and listings is now recorded automatically
by a Mongoose plugin (`src/entities/auditLog/auditLog.plugin.js`), not by code in each controller.

Each entry stores: the admin (`actor.userId`, `email`, `name`, `role`), `action`
(`create` / `update` / `delete`), `entity` (`type`, `id`, `label`), `summary`,
`changedFields`, `before` / `after` (updates: changed fields only; creates: the new record;
deletes: the removed record), `ip`, `userAgent` and `createdAt`. Passwords are shown as
`[redacted]`; sessions, OTPs and tokens are never stored. Older entries keep their original
action names (e.g. `account_suspended`) and `details`.

### New
| Endpoint | Access | Description |
|---|---|---|
| `GET /audit-logs/filters` | super admin | Admin accounts (incl. deactivated/deleted) plus action and entity-type values for the filter dropdowns. |

### Changed
| Endpoint | Change |
|---|---|
| `GET /audit-logs` | **Super admin only** (was any admin). New filters: `actorId`, `action`, `entityType`, `entityId`, `from`, `to` (ISO date-time, or `YYYY-MM-DD` = whole UTC day), `search` (entity label, summary, admin name/email). `limit` capped at 100. Invalid ids/dates return 400. Sorted newest first. |
| `GET /audit-logs/:id` | Super admin only. |
| `GET /export/audit-logs` | Super admin only. |
| `GET /command-centre` | `recentActivity` is empty unless the caller is the super admin. |
| `PUT /user/:id/suspend`, `/unsuspend`, `DELETE /user/:id`, listing disable/enable/delete and bulk actions | Now logged as `update` / `delete` with field-level values (previously `account_suspended` etc. without values; bulk actions were not logged at all because of an id-casting bug). |
| All helper-based entries (exports, security flags, plans) | Record the real admin identity, role and IP from the request (were hard-coded to role `ADMIN`). |

### M1b — more entities logged field by field
Islands, categories, reviews and platform settings now use the same plugin, so every admin
create / update / delete on them is recorded with `changedFields` and before/after values:

| Entity (`entity.type`) | Endpoints covered |
|---|---|
| `island` | `POST /islands`, `PUT /islands/:id`, `DELETE /islands/:id` |
| `category` (new type) | `POST /categories/admin`, `PUT /categories/admin/:id`, `DELETE /categories/admin/:id` |
| `review` | `PATCH`/`PUT /reviews/:id/toggle`, `DELETE /reviews/admin/:id`, `PUT /reviews/bulk/hide`, `PUT /reviews/bulk/unhide`, `DELETE /reviews/bulk/delete` (one entry per review) |
| `platform_config` | `PUT /settings`, `PUT /settings/:section`, `DELETE /settings/:section` (e.g. `termsOfService.content`, `contactSupport.phoneNumbers`) |

- Renters writing or editing their own reviews are not logged (only admin actions are).
- Text values longer than 2,000 characters (e.g. legal documents) are stored in the log
  shortened, with their full length noted; the saved setting itself is not changed.
- The old island/review helper entries (`island_created`, `review_hidden`, …) are replaced by
  `create` / `update` / `delete`. The old settings entries never saved (they used action names
  the log did not accept); settings changes are now recorded for the first time.
- No API request or response shapes change.

## M2 — Admin accounts

### New (super admin only — `ADMIN` gets 403)
| Endpoint | Description |
|---|---|
| `GET /admins` | Admin team list. Query: `search`, `role` (`ADMIN`/`SUPER_ADMIN`), `status` (`active`/`deactivated`), `page`, `limit` (max 100). Each item: `_id`, `firstName`, `lastName`, `email`, `phone`, `role`, `status`, `activeSessions`, `lastActiveAt`, `createdAt`. Deleted admins are not listed. |
| `POST /admins` | Create an admin: `firstName`, `lastName`, `email`, `password` (min 8), `role` (default `ADMIN`), optional `phone`. Returns 201. Email already used (any letter case) → 409 `Email already in use`; used by a deleted account → 409 `This email belongs to a deleted account`. |
| `GET /admins/:id` | One admin. |
| `PUT /admins/:id` | Edit `firstName`, `lastName`, `email`, `phone`, `role`; other fields are ignored. A role change ends that admin's sessions. |
| `PUT /admins/:id/deactivate` | Blocks sign-in (`accountStatus: suspended`) and ends all their sessions immediately. |
| `PUT /admins/:id/activate` | Allows sign-in again. |
| `PUT /admins/:id/reset-password` | Body `{ "password": "..." }` (min 8). Ends all their sessions. |
| `DELETE /admins/:id` | Soft delete: `deletedAt` is set and the record is kept (the activity log still shows the name); sign-in is blocked and sessions end. |

Rules: a super admin cannot deactivate, delete or change the role of their own account, and the
last active super admin can never be deactivated, deleted or demoted (400). Other errors: 400 for
invalid input, 404 for an unknown id or an account that is not an admin.

| Endpoint | Access | Description |
|---|---|---|
| `PUT /user/:id/activate` | admin | Sets a `pending_payment` or `suspended` account to `active`. Never runs automatically. Already active → 400; admin accounts → 403. (The dashboard's Activate button called `/unsuspend`, which failed for `pending_payment` accounts.) |

### Changed
| Endpoint | Change |
|---|---|
| `GET /user/all-admins` | Excludes soft-deleted admins. |
| All endpoints (rate limit) | The per-IP limit is now `RATE_LIMIT_MAX` requests per `RATE_LIMIT_WINDOW_MINUTES` (default 1000 per 15 minutes; it was a fixed 100, which one dashboard session used up). Responses carry the standard `RateLimit-*` headers. |

Activity log: a soft delete (setting `deletedAt`) is recorded as `delete` with the summary
"Deleted (record kept, can be restored)". Creating an admin is recorded as `create`; edits,
deactivation, activation and password resets as `update` (the password value is hidden).

### Report scripts (read-only)
Run from `erianlewis_backend/`. They read `MONGO_URI` and print the database host first. They only
run read queries. For any database other than `localhost`/`127.0.0.1` they refuse to run unless
`--allow-remote` is given, so a remote database is never read by accident. Add `--csv` or `--json`
for output you can save to a file.

| Script | Lists |
|---|---|
| `node scripts/reportPendingPayment.js` | Accounts with `accountStatus: pending_payment` (id, email, name, role, plan, created). |
| `node scripts/reportBusinessAgents.js` | `AGENT` accounts with `entityType: business`, with their listing counts (candidates to change to agency). |

## M3 — No subscriptions, no self-registration

Payments now happen outside the platform, and only renters / buyers can sign up themselves.

### Removed (all return 404)
| Endpoint | Was |
|---|---|
| `GET/POST/PUT/DELETE /plans/*` | Plan management |
| `/subscription/*`, including `POST /subscription/webhook` | Stripe checkout, plan change, cancel, Stripe webhook |
| `/billing/*` | Billing / revenue screens |
| `GET /auth/registration-session` | Stripe checkout status after sign-up |
| `GET /export/revenue` | Revenue CSV |

The daily cron that moved expired subscriptions back to `pending_payment` is gone. Accounts
are never moved to `pending_payment` automatically any more.

### Changed
- `POST /auth/register` and `POST /auth/register/complete-google` create `USER` (renter / buyer)
  accounts only. A request with `role` `LANDLORD`, `AGENT`, `AGENCY`, `ADMIN` or `SUPER_ADMIN`
  is refused with **403** "Only renter / buyer accounts can be registered. Landlords, agencies and
  agents are added by the Alora team." No `entityType` or plan is accepted.
- `POST /auth/register/complete-google` now returns `accessToken` + `refreshToken` (a normal
  session) so the website can sign the renter in straight away.
- `POST /auth/login` for a `pending_payment` account: **403** "Your account is not active yet.
  Please contact support." (no Stripe link).
- `POST /rental-properties`: the plan listing limit is removed. Landlords, agencies and agents
  can add listings without a plan (see Decisions D3 in `docs/progress.md`).
- Onboarding steps (`/onboarding/*`): only the renter steps `personal_information` and
  `completion` are returned. Old role / entity / business-profile / plan steps stay in the database
  but are hidden, and editing them returns 404 "Step not found".
- `GET /command-centre`: `subscriptionBreakdown` and revenue fields removed; new `accounts`
  object `{ total, tenants, landlords, agencies, agents }` and `accountsByIsland` (owner profiles per island).
- `GET /export/accounts`: renters plus landlords / agencies / agents, deleted accounts left out,
  subscription and plan columns removed.
- User responses no longer populate `subscription.planId`.

Data is not deleted: the `plans` collection and the users' `subscription`, `pendingPlan`,
`stripeSessionId` and `stripeCheckoutUrl` fields stay in the database untouched.

## M4 — Owner profiles (landlords, agencies, agents)

### New `User` fields
| Field | For | Meaning |
|---|---|---|
| `slug` | AGENCY, AGENT | Public page address (`/agencies/:slug`, `/agents/:slug`). Unique when set. |
| `badge` | all owners | Short recognition label shown on the website (max 40 chars). |
| `pricingTier` | all owners | `basic` / `standard` / `premium` or `null`. Stored label only. The list lives in `src/lib/ownerProfile.js` (`PRICING_TIERS`). |
| `websiteUrl` | all owners | The owner's own website, http(s) only. |
| `logo` | all owners | Logo image URL (http(s)). |
| `agencyId` | AGENT | The agency the agent works for, or `null`. |

### New — admin (`ADMIN` and `SUPER_ADMIN`; others 401/403)
| Method | Path | Notes |
|---|---|---|
| GET | `/owner-profiles/options` | `{ roles, publicProfileRoles, pricingTiers: [{ value, label }] }` |
| GET | `/owner-profiles` | Query: `role` (LANDLORD/AGENCY/AGENT), `search`, `agencyId`, `island`, `pricingTier`, `status` (active/suspended/pending_payment), `page`, `limit` (max 200). Returns `{ profiles, paginationInfo }`; each profile has `displayName`, `agency`, `islands`, `listingCount`, `agentCount`, `loginEnabled`. |
| GET | `/owner-profiles/:id` | One profile. |
| POST | `/owner-profiles` | Body: `role`*, `firstName`*, `lastName`*, `email`*, `agencyName` (* for AGENCY), `phone`, `bio`, `badge`, `pricingTier`, `websiteUrl`, `logo`, `slug` (optional, created from the name), `agencyId` (AGENT), `islands` (island ids). Creates a **profile-only** account (`loginEnabled: false`, random password nobody knows). 201. |
| PUT | `/owner-profiles/:id` | Same fields, all optional. Changing `role` between LANDLORD / AGENCY / AGENT is allowed (an agency with linked agents must unlink them first, 409). Never changes `loginEnabled`. |
| DELETE | `/owner-profiles/:id` | Soft delete (`deletedAt`). **409** while the profile owns listings, or while an agency has linked agents. |

Errors: 400 validation, 404 not found, 409 email / slug already used or delete refused. All
changes are recorded in the activity log (entity type `landlord` / `agency` / `agent`).

### New — public (no login)
| Method | Path | Notes |
|---|---|---|
| GET | `/profiles` | Agencies and agents. Query: `role` (AGENCY/AGENT), `search`, `page`, `limit`. |
| GET | `/profiles/:slug` | One agency or agent. An agency includes `agents`; an agent includes `agency`. |

Public profile fields: `_id, slug, role, name, badge, bio, websiteUrl, logo, profileImage, islands,
listingCount` (active listings; for an agency, its own plus its agents'), `agency`. Email, phone and
pricing tier are **not** public. Deleted and suspended profiles return 404.

### Changed
- `GET /rental-properties` and `GET /rental-properties/map-pins`: new `owner` query parameter —
  a profile slug or id. For an agency it matches the agency's own listings and its agents'. An
  unknown owner returns an empty list.
- `GET /rental-properties` and `GET /rental-properties/:id`: each listing has a new `owner` object
  `{ _id, role, name, slug, badge, logo, agency: { _id, name, slug } | null }` (`slug` is `null` for
  landlords). `createdBy` is unchanged apart from extra populated fields.
- `GET /rental-properties` when signed in as an **AGENCY** returns only its own listings (as
  landlords and agents already did; before, an agency saw every listing).
- `DELETE /user/:id` on a landlord / agency / agent is now a soft delete with the same rules as
  `DELETE /owner-profiles/:id` (409 while it owns listings). Renter accounts are still removed.
- `GET /user/all-accounts`: each account has `listingCount`.

## M5 — Admin listings, photo storage, hidden location

### New — admin (`ADMIN` and `SUPER_ADMIN`; others 401/403)
- `POST /rental-properties/admin` — multipart. Same fields as the owner create (`basicInformation`,
  `address`, `location`, `propertyDetails`, `rentalTerms`, `amenities` as JSON strings, `photos` up to
  10 files) plus **`ownerId` (required)**: a landlord, agency or agent that is not deleted. The listing
  is created for that owner (`createdBy` = owner). 400 "Choose the owner of this listing" / unknown owner.
- `PUT /rental-properties/admin/:id/owner` — body `{ ownerId }`. Moves the listing to another owner;
  logged with before / after.
- `POST /owner-profiles/:id/logo` — multipart, field `logo` (JPG, PNG, WebP, GIF or SVG, max 5 MB).
  Returns the updated profile. A previous logo is deleted only if this platform stored it.

### Changed
- `PUT /rental-properties/:id` (owner or admin):
  - `removePhotos` (JSON array of photo `publicId`s) removes those photos and their files.
  - `retainedPhotoUrls` (JSON array, sent by the website's owner form) is now honoured: photos not
    listed are removed. Before, it was ignored and photos could never be removed.
  - `hideExactLocation` (`true`/`false`) is now stored.
  - Ignored if sent: `_id`, `createdBy`, `createdByRole`, `photos`, `views`, timestamps. Before, an owner
    could move a listing to another account by sending `createdBy`.
  - Only admins can set or lift the `disabled` status (owners get 403). The location / geo point is
    rebuilt only when `location` is sent.
- `GET /rental-properties`, `GET /rental-properties/:id`, `GET /rental-properties/map-pins`: for a listing
  with `hideExactLocation: true`, visitors (and other users) get `location.lat`/`lng` rounded to 2
  decimals (about 1 km), `location.approximate: true`, `location.address` reduced to town / island, no
  `address.streetNumber` and no `geo`. The owner and admins still get the exact values.
- `GET /rental-properties/:id`: admins can open a disabled listing.
- `GET /rental-properties/admin/all`: new `owner` filter (slug or id, as on the public list); each
  listing has the `owner` object.
- Uploads: with `STORAGE_DRIVER=local` files are saved under the backend's `uploads/` folder and served
  at `<SERVER_URL>/uploads/...` with `Cross-Origin-Resource-Policy: cross-origin` and a sandboxing
  CSP, outside the API rate limit. Existing Cloudinary URLs are never rewritten; deleting a photo
  works for both kinds.

### New model field
- `RentalProperty.hideExactLocation` — Boolean, default `false`. New index `{ createdBy: 1, status: 1 }`.

## M6 — Website: agencies, agents, owner filter

### Changed
- `POST/PUT /saved-searches`: `filters.owner` (agency / agent profile slug, max 120 characters) is now
  stored and returned. Older saved searches return `owner: ""`. Before, an unknown filter was dropped.

No other API changes: the website uses the M4 / M5 endpoints (`GET /profiles`, `GET /profiles/:slug`,
the `owner` query on `GET /rental-properties` and `/map-pins`, `hideExactLocation` on listing save).

## M8 — Client decisions of Dec 8: no owner login, no pricing tier, admin-handled viewings

### Owner login removed (landlords, agencies, agents)
Owners never sign in. One switch controls it: `OWNER_LOGIN_ENABLED` in `src/lib/types.js` (now `false`).
Every refusal returns **403** with the message *"Landlord, agency and agent accounts cannot sign in. The
Alora team manages these profiles. Please contact us if you need help."*

| Path | Owner account now gets |
|---|---|
| `POST /auth/login` | 403 (checked before the password, so a wrong password gets the same answer) |
| `GET /auth/google/callback` | redirect to `<FRONTEND_URL>/sign-in?ownerLogin=disabled`, no token |
| `POST /auth/refresh-access-token` | 403 |
| `POST /auth/forget-password`, `/auth/verify-code`, `/auth/reset-password` | 403 (a verified code used to open a session) |
| any endpoint with an access token issued earlier | 403 (`verifyToken`); `optionalAuth` treats the token as a guest |

Renters (`USER`) and admins (`ADMIN`, `SUPER_ADMIN`) are unchanged. Owner accounts, their stored
`loginEnabled` value, passwords, profiles and listings are kept. Stored sessions are cleared by migration
`20261209000005-end-owner-sessions` (see MIGRATIONS.md).

**Owner-only endpoints are kept but unreachable** (they need an owner token, which is always refused):
`GET/POST /appointments/availability`, `GET/POST/DELETE /appointments/blocked-dates`, `GET /appointments/my`,
`PUT /appointments/:id/status`, `DELETE /appointments/:id`, `GET /inquiries`, `GET /inquiries/:id`,
`PUT /inquiries/:id/status`, `POST /rental-properties`, `/owner-dashboard/*`. Owners' own edits of
`PUT/DELETE /rental-properties/:id` are also unreachable; admins still use them. They are left in place
so a later owner "mini dashboard" can use them again.

### Pricing tier removed
- `GET /owner-profiles/options` no longer returns `pricingTiers`.
- Owner profile responses (`GET /owner-profiles`, `GET /owner-profiles/:id`, create, update) no longer
  include `pricingTier`. A `pricingTier` in a create / update body is ignored (no 400). The
  `?pricingTier=` list filter is ignored.
- `users.pricingTier` stays in the database, but the schema marks it `select: false`, so it is
  never read, returned or written. See MIGRATIONS.md.

### Viewing requests (replace slot booking)
| Method & path | Access | What it does |
|---|---|---|
| `GET /appointments/request/options` | public | `{ statuses, timeWindows }` (`morning`, `afternoon`, `evening`) |
| `POST /appointments/request` | renter (`USER`) | Body `{ propertyId, date: "YYYY-MM-DD", timeWindow, phone?, message? }`. Name and email come from the account. 400 for a past date (one day of leeway), a date more than 12 months ahead, an unknown time window or a message over 1000 characters; 404 when the listing is not active; 409 when the renter already has an open request for the listing. Returns 201. |
| `GET /appointments/admin` | admin | List with `?status=`, `?search=` (renter name, email, phone, listing title), `?propertyId=`, `?from=` / `?to=` (preferred date, `YYYY-MM-DD`), `page`, `limit` (max 100). Returns `{ viewingRequests, counts, paginationInfo }`; `counts` has `all` and one per status for the same search / listing / dates. |
| `GET /appointments/admin/:id` | admin | One request. |
| `PATCH /appointments/admin/:id` | admin | Body `{ status?, adminNote? }` (note max 2000 characters). Each change is in the activity log as entity `viewing_request`. |
| `POST /appointments/book`, `GET /appointments/available-slots` | — | **410 Gone** (slot booking against owner availability was retired). |

Statuses: `new → contacted → scheduled → completed` or `cancelled`. Existing appointments are kept as
they are: a stored `pending` reads as `new` and `confirmed` as `scheduled` (the response has both
`status` and `storedStatus`, and `source: "slot_booking"` with the old exact `time`). `GET /appointments/all`
(raw documents) still works for admins.

Response item: `{ _id, status, storedStatus, property: { _id, title, listingType, status }, owner: { _id,
name, email, phone, role, deleted }, renter: { _id, name, email, phone }, date, timeWindow, time, message,
adminNote, source, createdAt, updatedAt }`.

New `Appointment` fields: `timeWindow`, `adminNote`. `time`, `phone` and `owner` are no longer required.
New indexes: `appointments.createdAt`, `appointments.status+date`, `inquiries.createdAt` (created by
Mongoose on start).

### Inquiries go to the Alora team only
- `POST /inquiries` now accepts an optional login (`optionalAuth`) and stores `sentBy`. Every inquiry
  emails the admin team (`ADMIN_NOTIFICATION_EMAIL`) and the sender. The listing owner is never emailed
  (before, only international inquiries went to admins).
- New `PATCH /inquiries/admin/:id/status` (admin): body `{ status }`, one of `new`, `read`, `replied`, `closed`.
  Logged in the activity log (entity `inquiry`), as are notes, replies and deletes.
- `GET /inquiries/admin/all` takes `?search=` (name, email, phone, listing title) and returns `counts`.
- `POST /inquiries/:id/reply`: the email is now signed *"The Alora team"*; the owner's name is not shown.

### Owner contact details are not public
`GET /rental-properties` and `GET /rental-properties/:id` no longer include `createdBy.email` or
`createdBy.phone` for guests and renters. Admins still get them. The public `owner` summary is unchanged.

### Emails
To the admin team: new inquiry, new viewing request. To the renter: inquiry received, viewing request
received ("our team will contact you"). No email to owners. No automatic email when an admin changes a
status: the team contacts the renter. User-typed text is HTML-escaped in these emails.

### Small fixes found in M8 QA
- **CORS allows `PATCH`.** Before, the allowed methods were GET, POST, PUT, DELETE and OPTIONS, so a
  browser could not call any `PATCH` route from another origin (the admin dashboard's status changes
  failed). `PATCH` is now allowed.
- **`GET /favorites/:propertyId?check=1`** answers `200` with `data: null` when the listing is not a
  favourite, instead of `404`. Without `?check=1` the old `404` is unchanged. The website's property
  page uses `?check=1`, so the browser no longer logs a failed request for each listing a renter opens.

## Environment variables

| Variable | Project | Status | Purpose |
|---|---|---|---|
| `SUPER_ADMIN_EMAIL` | backend | new (migration only) | Email of the existing admin to promote to `SUPER_ADMIN`. |
| `TRUST_PROXY` | backend | new, optional | Set to `1` behind nginx so `req.ip` is the client's IP (rate limiter, activity log). |
| `RATE_LIMIT_MAX` | backend | new, optional | Requests per IP per window, whole API (default `1000`). |
| `RATE_LIMIT_WINDOW_MINUTES` | backend | new, optional | Rate-limit window in minutes (default `15`). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | backend | no longer used (M3) | Stripe was removed; the variables can be deleted from `.env`. |
| `NEXT_PUBLIC_API_BASE_URL` | website | existing | Backend API base URL, e.g. `http://localhost:5011/api/v1` locally. |
| `STORAGE_DRIVER` | backend | new, optional | `cloudinary` (default) or `local`. `local` keeps uploads in `<backend>/uploads/` and serves them at `<SERVER_URL>/uploads/`; use it while Cloudinary is inactive. On a server, keep `uploads/` on persistent, backed-up storage. |
| `SERVER_URL` | backend | existing | Public base URL of the backend; used to build local upload URLs. |
| `NEXT_PUBLIC_SITE_URL` | website | existing, now documented | Public website URL for canonical links, `sitemap.xml` (now lists every agency / agent page) and `robots.txt`. Listed in the new `erianlewis-website/.env.example`. |
| `ADMIN_NOTIFICATION_EMAIL` | backend | new (M8) | Where every new inquiry and viewing request is emailed. Comma-separated list allowed. When empty: the support emails from the dashboard settings, then every admin account. Listed in the new `erianlewis_backend/.env.example`. |
| `NEXT_PUBLIC_WEBSITE_URL` | admin dashboard | new, optional | Public website address (e.g. `https://alora.example`). When set, the Owner Profiles page links each agency / agent to its public page. |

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

## Environment variables

| Variable | Project | Status | Purpose |
|---|---|---|---|
| `SUPER_ADMIN_EMAIL` | backend | new (migration only) | Email of the existing admin to promote to `SUPER_ADMIN`. |
| `TRUST_PROXY` | backend | new, optional | Set to `1` behind nginx so `req.ip` is the client's IP (rate limiter, activity log). |

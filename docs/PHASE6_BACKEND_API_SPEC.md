# Sandify Phase 6 — Cloudflare Worker Backend API & Security Specification

> **Status:** Blocked on Backend Deployment — `cloudflare-worker.js` was not provided in this workspace.
> All frontend hooks, D1 SQL migrations (`docs/migrations/007_phase6_ecosystem.sql`), and rollback SQL (`docs/migrations/007_phase6_ecosystem_rollback.sql`) are ready. Upload your latest `cloudflare-worker.js` (without secrets) to inject these endpoints directly into the Worker.

## New Backend Endpoints Required

| Endpoint | Method | Auth / Security Rules |
| :--- | :---: | :--- |
| `/api/auth/forgot-password` | `POST` | Per-IP + per-email rate limit (3/hr). Generates 6-digit OTP, stores **hashed** OTP + salt + 10-min expiry in `password_reset_otps`. Always returns generic response (anti-enumeration). |
| `/api/auth/reset-password` | `POST` | Validates OTP hash + expiry + `attempts < 5`, enforces >= 8-char password, hashes via existing **PBKDF2-100k**, invalidates old sessions, marks `used_at`. |
| `/api/user/sync` | `GET / POST` | Requires verified `X-User-Token`. Strictly scopes read/write to `session.email` (anti-IDOR). Rejects payloads > 512 KB. Deletes `user_cloud_sync` row inside existing `/api/user/delete`. |
| `/api/playlists/share` | `POST / GET / DELETE` | Requires `X-User-Token` for create/revoke. Validates `owner_email === session.email`. `GET` checks `privacy = 'public'`, `revoked_at IS NULL`, and `expires_at`. |
| `/api/playlists/collaborate/invite` | `POST` | Owner-only check. Inserts into `playlist_collaborators` with `role IN ('collaborator','viewer')`. |
| `/api/playlists/collaborate/respond` | `POST` | Validates `invitee_email === session.email` (`accept` / `reject`). |
| `/api/artists/submit` | `POST` | Requires `X-User-Token` + `ownershipConfirmed === true`. Inserts into `artist_submissions` with `status = 'pending'`. |
| `/api/admin/artists/review` | `POST` | Protected by existing `requireAdminRole` (`super_admin`, `moderator`, `content_manager`). Approves/rejects/verifies/suspends artist and writes to `admin_activity_logs`. |

## Security Checklist
- Zero plaintext OTP storage; zero passwords/tokens returned in any API or export.
- All D1 queries strictly parameterized (`?` placeholders — zero string interpolation).
- Cross-user IDOR tests: User A token attempting to read/modify User B's `user_cloud_sync` or `shared_playlists` MUST return `403 Forbidden`.

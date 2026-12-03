# Sandify v5.6.0 — Production Release & Verification Checklist

## 1. Cloudflare D1 Database Backup & Migrations (Zero Data Loss)
Run inside the `backend` folder before deploying:
```cmd
npx wrangler d1 export sandify-db --remote --output=backup-pre-v56.sql
npx wrangler d1 execute sandify-db --remote --file=migrations/001_phase2_compliance.sql
npx wrangler d1 execute sandify-db --remote --file=migrations/002_phase5_admin_rbac_catalog.sql
```

## 2. Verify Cloudflare Worker Secrets (`npx wrangler secret list`)
Confirm these secrets are configured in Cloudflare Worker `sandify-api`:
- **Required Core:** `ADMIN_EMAIL`, `ADMIN_PASSWORD_SALT`, `ADMIN_PASSWORD_HASH`, `USER_TOKEN_SECRET`, `RESEND_API_KEY`, `ALLOWED_ORIGINS`
- **Official Integrations:** `YOUTUBE_API_KEY` (YouTube Data API v3), `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`
- **Optional:** `JAMENDO_CLIENT_ID`, `DISABLE_LEGACY_STREAM` (`true` once you want 100% pure YouTube/Audius/Jamendo/Artist mode)

## 3. Deploy Backend & Frontend (Auto-Updates All Existing APKs)
1. Deploy Cloudflare Worker:
   ```cmd
   cd backend
   npx wrangler deploy
   ```
2. Verify Worker health immediately:
   - Open `https://sandify-api.sandip2312.workers.dev/api/health` -> should return `{"ok":true,"service":"sandify-api","version":"v5.6.0","status":"operational"}`.
3. Upload/commit `public`, `android-apk`, `scripts`, `.github/workflows/build-apk.yml`, and `PRODUCTION_RELEASE_CHECKLIST.md` to GitHub (`https://github.com/Sandip2312/sandify`).
4. Confirm Cloudflare Pages auto-deploys from `public/` and serves `v5.6.0` with strict `Content-Security-Policy` and `Strict-Transport-Security` headers.

## 4. Signed Android APK Production Release (GitHub Actions)
1. Ensure the 4 Android signing secrets exist in **GitHub Repo -> Settings -> Secrets -> Actions**:
   - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
   - *(See `android-apk/README_ANDROID_RELEASE.md` for one-time keystore creation commands.)*
2. Run **GitHub Actions -> Build Sandify Android APK -> Run workflow**:
   - `build_type`: `release`
   - `version_name`: `5.6.0`
   - `version_code`: `560`
3. From the completed workflow summary, copy the real **SHA-256 Checksum** and exact **APK Size** into **Admin Portal (`/ops-portal-9x4k/`) -> APK & App Settings -> Save All Settings Live**.

## 5. Post-Deploy Live Smoke Tests (5-Minute Verification)
- [ ] **Homepage & Categories:** All 10 categories (Hindi, Punjabi, Bhojpuri, Gujarati, English, Devotional, Romantic, Sad, Workout, Relaxation) load cleanly with shimmer skeletons and zero console errors.
- [ ] **Player & DSP:** Play a track -> test Pause/Resume, Seek, 3-state Repeat (`Off -> All -> One`), 5-Band Equalizer presets, Crossfade, Queue Up/Down/Remove, and Local Audio file playback.
- [ ] **Official Integrations:** Test YouTube search (visible official YouTube player + Watch on YouTube link), Spotify OAuth/CSV import (Open in Spotify links), and `/dmca.html` form submission.
- [ ] **Auth & DPDP:** Test new user signup (PBKDF2-100k), existing user login (transparent PBKDF2 migration), and DPDP Clear Local Data / Delete Account.
- [ ] **Admin RBAC Portal (`/ops-portal-9x4k/`):** Login via MFA OTP -> verify real D1 KPIs (DAU, MAU, Top Songs, Top Artists, API Health), approve/reject a song, add a managed catalog item, review a DMCA claim, and test creating a `moderator` or `analyst` role.
- [ ] **Android Physical Device:** Install signed `Sandify.apk` -> test Back-button exit guard (1st press toast, 2nd press Yes/No modal), headphones/Bluetooth disconnect auto-pause, Airplane Mode offline playback, and native Share sheet.

-- ============================================================================
-- Sandify Phase 6 — Cloudflare D1 Safe Idempotent Migration (007_phase6_ecosystem)
-- Preserves ALL 15 existing tables and ALL 21 existing indexes without modification!
--
-- IMPORTANT: Take a backup BEFORE running on production:
--   npx wrangler d1 export sandify-db --remote --output=backup-pre-phase6.sql
--
-- Apply ONLY on development/staging first, then production with explicit approval:
--   npx wrangler d1 execute sandify-db --remote --file=docs/migrations/007_phase6_ecosystem.sql
-- ============================================================================

-- 6.1 Password Reset OTPs (OTP stored strictly as PBKDF2/SHA-256 hash — NEVER plaintext!)
CREATE TABLE IF NOT EXISTS password_reset_otps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  otp_salt TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TEXT NOT NULL,
  used_at TEXT DEFAULT NULL,
  request_ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pwd_otp_email ON password_reset_otps(email, created_at DESC);

-- 6.2 Extended User Profiles & Preferences
CREATE TABLE IF NOT EXISTS user_profiles (
  email TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  preferred_lang TEXT NOT NULL DEFAULT 'auto',
  ai_voice_gender TEXT NOT NULL DEFAULT 'female',
  history_consent INTEGER NOT NULL DEFAULT 0,
  cloud_sync_enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- 6.2B User Login History (Security Audit Trail)
CREATE TABLE IF NOT EXISTS user_login_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  device_type TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'success',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_hist_email ON user_login_history(email, created_at DESC);

-- 6.3 Optional Cloud Sync Snapshots (Consent-Gated, Per-User Isolated)
CREATE TABLE IF NOT EXISTS user_cloud_sync (
  email TEXT PRIMARY KEY,
  sync_version INTEGER NOT NULL DEFAULT 1,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 6.4 Shareable Playlists (Public / Private / Expiring / Revocable)
CREATE TABLE IF NOT EXISTS shared_playlists (
  share_id TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL,
  playlist_id TEXT NOT NULL,
  title TEXT NOT NULL,
  privacy TEXT NOT NULL DEFAULT 'private', -- 'private' | 'public'
  tracks_json TEXT NOT NULL,
  expires_at TEXT DEFAULT NULL,
  revoked_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shared_pl_owner ON shared_playlists(owner_email, updated_at DESC);

-- 6.5 Collaborative Playlists (Owner / Collaborator / Viewer RBAC)
CREATE TABLE IF NOT EXISTS playlist_collaborators (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  share_id TEXT NOT NULL,
  invitee_email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer', -- 'owner' | 'collaborator' | 'viewer'
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'accepted' | 'rejected' | 'removed'
  invited_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(share_id, invitee_email)
);
CREATE INDEX IF NOT EXISTS idx_pl_collab_email ON playlist_collaborators(invitee_email, status);

-- 6.6 Artist Hub & Copyright Verification Submissions
CREATE TABLE IF NOT EXISTS artist_submissions (
  id TEXT PRIMARY KEY,
  submitter_email TEXT NOT NULL,
  artist_name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'Hindi',
  genre TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  social_url TEXT NOT NULL DEFAULT '',
  ownership_confirmed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected' | 'suspended'
  verified_badge INTEGER NOT NULL DEFAULT 0,
  admin_reason TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_artist_sub_status ON artist_submissions(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_artist_sub_email ON artist_submissions(submitter_email);

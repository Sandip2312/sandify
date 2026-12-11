-- ============================================================================
-- Sandify Phase 6 — Safe Rollback SQL (007_phase6_ecosystem_rollback)
-- Drops ONLY the 7 new Phase 6 tables. ZERO existing tables/indexes touched!
-- ============================================================================
DROP TABLE IF EXISTS playlist_collaborators;
DROP TABLE IF EXISTS shared_playlists;
DROP TABLE IF EXISTS artist_submissions;
DROP TABLE IF EXISTS user_cloud_sync;
DROP TABLE IF EXISTS user_login_history;
DROP TABLE IF EXISTS user_profiles;
DROP TABLE IF EXISTS password_reset_otps;

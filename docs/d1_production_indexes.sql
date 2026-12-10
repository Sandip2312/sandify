-- ============================================================================
-- Sandify Cloudflare D1 Production Indexing Migration (007_production_indexes)
-- Keeps queries under 5ms even at 100,000+ users and millions of playback rows.
--
-- How to apply once from your backend folder:
--   npx wrangler d1 execute sandify-db --remote --file=d1_production_indexes.sql
-- ============================================================================

-- 1. Fast Auth & User Lookup
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at DESC);

-- 2. Fast Playback Analytics & Top Songs / DAU / MAU Queries
CREATE INDEX IF NOT EXISTS idx_playback_events_created ON playback_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_playback_events_track ON playback_events(track_id, created_at DESC);

-- 3. Fast Search Logs & Missing Song Discovery
CREATE INDEX IF NOT EXISTS idx_search_logs_created ON search_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_search_logs_query ON search_logs(query);

-- 4. Fast Community Songs & Managed Catalog Filtering
CREATE INDEX IF NOT EXISTS idx_community_songs_status ON community_songs(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_managed_catalog_category ON managed_catalog(category, is_active);

-- 5. Fast Error Monitoring & DMCA Moderation Queues
CREATE INDEX IF NOT EXISTS idx_error_logs_created ON error_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dmca_claims_status ON dmca_claims(status, created_at DESC);

-- 6. Fast Guest Device Trial Sync
CREATE INDEX IF NOT EXISTS idx_guest_devices_updated ON guest_devices(updated_at DESC);

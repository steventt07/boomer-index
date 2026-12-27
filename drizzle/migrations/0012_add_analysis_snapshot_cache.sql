CREATE TABLE public.analysis_snapshot_cache (
  id text PRIMARY KEY,
  revision text NOT NULL,
  payload text NOT NULL,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT analysis_snapshot_cache_id_check CHECK (id = 'current'),
  CONSTRAINT analysis_snapshot_cache_revision_check CHECK (revision ~ '^[0-9a-f]{64}$'),
  CONSTRAINT analysis_snapshot_cache_payload_bytes_check CHECK (octet_length(payload) BETWEEN 1 AND 4194304)
);

REVOKE ALL ON TABLE public.analysis_snapshot_cache FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.analysis_snapshot_cache TO service_role;

ALTER TABLE public.analysis_snapshot_cache ENABLE ROW LEVEL SECURITY;
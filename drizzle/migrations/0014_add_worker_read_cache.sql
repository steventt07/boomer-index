CREATE TABLE public.worker_read_cache (
  bucket text NOT NULL CONSTRAINT worker_read_cache_bucket_check CHECK (bucket IN ('analysis', 'company', 'history')),
  slot integer NOT NULL CONSTRAINT worker_read_cache_slot_check CHECK (slot BETWEEN 0 AND 255),
  build text NOT NULL CONSTRAINT worker_read_cache_build_check CHECK (build ~ '^[0-9a-f]{64}$'),
  revision text NOT NULL CONSTRAINT worker_read_cache_revision_check CHECK (revision ~ '^[0-9a-f]{64}$'),
  checksum text NOT NULL CONSTRAINT worker_read_cache_checksum_check CHECK (checksum ~ '^[0-9a-f]{64}$'),
  payload text NOT NULL CONSTRAINT worker_read_cache_payload_bytes_check CHECK (octet_length(payload) BETWEEN 1 AND 4194304),
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bucket, slot)
);

REVOKE ALL ON TABLE public.worker_read_cache FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.worker_read_cache TO service_role;
ALTER TABLE public.worker_read_cache ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.worker_cache_revision(p_bucket text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_bucket IN ('analysis', 'company', 'history') THEN
      pg_catalog.encode(
        pg_catalog.sha256(
          pg_catalog.convert_to(
            pg_catalog.jsonb_build_array(
              p_bucket,
              ((pg_catalog.now() AT TIME ZONE 'UTC')::date)::text,
              (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(l.domain, l.xmin::text) ORDER BY l.domain)
                 FROM public.lookups l),
              CASE WHEN p_bucket IN ('analysis', 'company') THEN
                (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(f.id::text, f.xmin::text) ORDER BY f.id)
                   FROM public.feed_items f)
              END,
              CASE WHEN p_bucket = 'company' THEN
                (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(b.domain, b.xmin::text) ORDER BY b.domain)
                   FROM public.brand_logos b)
              END,
              CASE WHEN p_bucket = 'company' THEN
                (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(s.domain, s.xmin::text) ORDER BY s.domain)
                   FROM public.subprocessor_lists s)
              END,
              CASE WHEN p_bucket = 'history' THEN
                (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(h.domain, h.snapshot_date::text, h.xmin::text) ORDER BY h.domain, h.snapshot_date)
                   FROM public.score_history h)
              END,
              CASE WHEN p_bucket = 'history' THEN
                (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(m.key, m.xmin::text) ORDER BY m.key)
                   FROM public.methodology_annotations m)
              END
            )::text,
            'UTF8'
          )
        ),
        'hex'
      )
    ELSE NULL
  END
$$;

REVOKE ALL ON FUNCTION public.worker_cache_revision(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.worker_cache_revision(text) TO service_role;

CREATE VIEW public.verified_worker_read_cache
WITH (security_invoker = true) AS
SELECT c.bucket, c.slot, c.build, c.revision, c.checksum, c.payload, c.refreshed_at
FROM public.worker_read_cache c
WHERE c.revision = public.worker_cache_revision(c.bucket)
  AND (c.refreshed_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date;

REVOKE ALL ON TABLE public.verified_worker_read_cache FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.verified_worker_read_cache TO service_role;

NOTIFY pgrst, 'reload schema';
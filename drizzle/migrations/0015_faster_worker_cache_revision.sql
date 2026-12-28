CREATE OR REPLACE FUNCTION public.worker_cache_revision(p_bucket text)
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
              'r2',
              p_bucket,
              ((pg_catalog.now() AT TIME ZONE 'UTC')::date)::text,
              (SELECT pg_catalog.string_agg(pg_catalog.octet_length(l.domain::text)::text || ':' || l.domain::text || ':' || l.xmin::text, ';' ORDER BY l.domain)
                 FROM public.lookups l),
              CASE WHEN p_bucket IN ('analysis', 'company') THEN
                (SELECT pg_catalog.string_agg(pg_catalog.octet_length(f.id::text)::text || ':' || f.id::text || ':' || f.xmin::text, ';' ORDER BY f.id)
                   FROM public.feed_items f)
              END,
              CASE WHEN p_bucket = 'company' THEN
                (SELECT pg_catalog.string_agg(pg_catalog.octet_length(b.domain::text)::text || ':' || b.domain::text || ':' || b.xmin::text, ';' ORDER BY b.domain)
                   FROM public.brand_logos b)
              END,
              CASE WHEN p_bucket = 'company' THEN
                (SELECT pg_catalog.string_agg(pg_catalog.octet_length(s.domain::text)::text || ':' || s.domain::text || ':' || s.xmin::text, ';' ORDER BY s.domain)
                   FROM public.subprocessor_lists s)
              END,
              CASE WHEN p_bucket = 'history' THEN
                (SELECT pg_catalog.string_agg(pg_catalog.octet_length(h.domain::text)::text || ':' || h.domain::text || ':' || (h.snapshot_date - date '2000-01-01')::text || ':' || h.xmin::text, ';' ORDER BY h.domain, h.snapshot_date)
                   FROM public.score_history h)
              END,
              CASE WHEN p_bucket = 'history' THEN
                (SELECT pg_catalog.string_agg(pg_catalog.octet_length(m.key::text)::text || ':' || m.key::text || ':' || m.xmin::text, ';' ORDER BY m.key)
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
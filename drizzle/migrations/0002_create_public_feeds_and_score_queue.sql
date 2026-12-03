CREATE TABLE public.feed_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  company_name text NOT NULL,
  domain text,
  headline text NOT NULL,
  cve_id text UNIQUE,
  product text,
  published_on date NOT NULL,
  source_url text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.feed_items TO service_role;
ALTER TABLE public.feed_items ENABLE ROW LEVEL SECURITY;
CREATE INDEX feed_items_published_on_idx ON public.feed_items (published_on DESC);
CREATE INDEX feed_items_domain_idx ON public.feed_items (domain) WHERE domain IS NOT NULL;

CREATE TABLE public.score_queue (
  domain text PRIMARY KEY,
  company_name text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.score_queue TO service_role;
ALTER TABLE public.score_queue ENABLE ROW LEVEL SECURITY;
CREATE INDEX score_queue_status_created_idx ON public.score_queue (status, created_at);

CREATE TABLE public.feed_state (
  id text PRIMARY KEY,
  last_ingest_at timestamptz,
  last_success_at timestamptz,
  last_item_count integer,
  last_company_count integer,
  last_skipped_count integer,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.feed_state TO service_role;
ALTER TABLE public.feed_state ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.auto_score_daily (
  day date PRIMARY KEY,
  scored_count integer NOT NULL DEFAULT 0,
  stopped_at timestamptz,
  stop_reason text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.auto_score_daily TO service_role;
ALTER TABLE public.auto_score_daily ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.job_leases (
  name text PRIMARY KEY,
  owner uuid NOT NULL,
  lease_until timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.job_leases TO service_role;
ALTER TABLE public.job_leases ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.acquire_job_lease(p_name text, p_owner uuid, p_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.job_leases (name, owner, lease_until)
  VALUES (p_name, p_owner, now() + make_interval(secs => p_seconds))
  ON CONFLICT (name) DO UPDATE
    SET owner = EXCLUDED.owner,
        lease_until = EXCLUDED.lease_until,
        updated_at = now()
    WHERE public.job_leases.lease_until < now();
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_job_lease(p_name text, p_owner uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.job_leases
  SET lease_until = now(), updated_at = now()
  WHERE name = p_name AND owner = p_owner;
$$;

CREATE OR REPLACE FUNCTION public.claim_auto_score_slot(p_day date, p_cap integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.auto_score_daily (day)
  VALUES (p_day)
  ON CONFLICT (day) DO NOTHING;

  UPDATE public.auto_score_daily
  SET scored_count = scored_count + 1, updated_at = now()
  WHERE day = p_day
    AND stopped_at IS NULL
    AND scored_count < GREATEST(p_cap, 0);
  RETURN FOUND;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.acquire_job_lease(text, uuid, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.release_job_lease(text, uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_auto_score_slot(date, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_job_lease(text, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_job_lease(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_auto_score_slot(date, integer) TO service_role;
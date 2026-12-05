CREATE TABLE public.subprocessor_lists (
  domain text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('found', 'not_found', 'error')),
  source_url text,
  vendors jsonb NOT NULL DEFAULT '[]'::jsonb,
  vendor_count integer NOT NULL DEFAULT 0,
  method text CHECK (method IN ('html', 'scrape')),
  credits numeric NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  error text,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON TABLE public.subprocessor_lists TO service_role;
REVOKE ALL ON TABLE public.subprocessor_lists FROM anon, authenticated;
ALTER TABLE public.subprocessor_lists ENABLE ROW LEVEL SECURITY;
CREATE INDEX subprocessor_lists_fetched_at_idx ON public.subprocessor_lists (fetched_at);
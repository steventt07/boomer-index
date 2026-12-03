CREATE TABLE public.lookups (
  domain text PRIMARY KEY,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.lookups TO service_role;
ALTER TABLE public.lookups ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.lookup_aliases (
  input text PRIMARY KEY,
  domain text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.lookup_aliases TO service_role;
ALTER TABLE public.lookup_aliases ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.lookup_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ip text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lookup_log_ip_created_idx ON public.lookup_log (ip, created_at DESC);
CREATE INDEX lookup_log_created_idx ON public.lookup_log (created_at DESC);
GRANT ALL ON public.lookup_log TO service_role;
ALTER TABLE public.lookup_log ENABLE ROW LEVEL SECURITY;
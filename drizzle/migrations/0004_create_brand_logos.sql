CREATE TABLE public.brand_logos (
  domain text PRIMARY KEY,
  logo text,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.brand_logos TO service_role;
ALTER TABLE public.brand_logos ENABLE ROW LEVEL SECURITY;
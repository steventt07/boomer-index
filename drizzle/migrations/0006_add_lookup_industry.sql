ALTER TABLE public.lookups
  ADD COLUMN industry text,
  ADD COLUMN industry_raw text,
  ADD COLUMN industry_checked_at timestamptz;
CREATE INDEX lookups_industry_idx ON public.lookups (industry);
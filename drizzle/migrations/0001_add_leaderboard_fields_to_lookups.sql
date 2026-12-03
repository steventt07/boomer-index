ALTER TABLE public.lookups
  ADD COLUMN name text,
  ADD COLUMN logo text,
  ADD COLUMN score integer,
  ADD COLUMN incomplete boolean,
  ADD COLUMN scored_at timestamptz;

UPDATE public.lookups
SET
  name = NULLIF(result #>> '{company,name}', ''),
  logo = NULLIF(result #>> '{company,logo}', ''),
  score = CASE
    WHEN jsonb_typeof(result -> 'score') = 'number' THEN round((result ->> 'score')::numeric)::integer
    ELSE NULL
  END,
  incomplete = CASE
    WHEN jsonb_typeof(result -> 'incomplete') = 'boolean' THEN (result ->> 'incomplete')::boolean
    ELSE true
  END,
  scored_at = created_at;

CREATE INDEX lookups_complete_score_asc_idx
  ON public.lookups (score ASC, scored_at DESC)
  WHERE incomplete = false AND score IS NOT NULL;

CREATE INDEX lookups_complete_score_desc_idx
  ON public.lookups (score DESC, scored_at DESC)
  WHERE incomplete = false AND score IS NOT NULL;

CREATE INDEX lookups_scored_at_idx
  ON public.lookups (scored_at DESC);
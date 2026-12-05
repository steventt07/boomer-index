CREATE OR REPLACE FUNCTION public.set_lookup_industry(p_domain text, p_industry text DEFAULT NULL, p_raw text DEFAULT NULL, p_checked_at timestamptz DEFAULT now(), p_checked_only boolean DEFAULT false)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE changed integer;
BEGIN
  IF p_checked_only THEN
    UPDATE public.lookups SET industry_checked_at = p_checked_at
    WHERE domain = p_domain AND industry_checked_at IS NULL AND industry_raw IS NOT NULL;
  ELSE
    UPDATE public.lookups SET
      industry = p_industry,
      industry_raw = p_raw,
      industry_checked_at = p_checked_at,
      result = jsonb_set(result, '{industry}', coalesce(to_jsonb(p_industry), 'null'::jsonb), true)
    WHERE domain = p_domain AND industry_checked_at IS NULL AND industry_raw IS NULL;
  END IF;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed > 0;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.set_lookup_industry(text, text, text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_lookup_industry(text, text, text, timestamptz, boolean) TO service_role;
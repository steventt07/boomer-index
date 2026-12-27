REVOKE ALL ON TABLE public.analysis_snapshot_cache FROM service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.analysis_snapshot_cache TO service_role;
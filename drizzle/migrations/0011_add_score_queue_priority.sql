ALTER TABLE public.score_queue ADD COLUMN IF NOT EXISTS priority smallint NOT NULL DEFAULT 100;

CREATE INDEX IF NOT EXISTS score_queue_status_priority_created_idx ON public.score_queue (status, priority, created_at);
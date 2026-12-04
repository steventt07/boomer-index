CREATE TABLE public.feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message text NOT NULL CHECK (char_length(message) BETWEEN 5 AND 2000),
  email text CHECK (email IS NULL OR char_length(email) <= 200),
  ip text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','done','rejected')),
  bot_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.feedback TO service_role;
ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;
CREATE INDEX feedback_status_created_idx ON public.feedback (status, created_at);
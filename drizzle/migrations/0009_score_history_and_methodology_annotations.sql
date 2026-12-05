create table public.score_history (
  domain text not null,
  snapshot_date date not null,
  score integer,
  incomplete boolean not null default false,
  security integer,
  agentic integer,
  deployment integer,
  vulnerabilities integer,
  reliability integer,
  weights jsonb not null,
  source text not null check (source in ('scored','snapshot','seed')),
  method_version text not null,
  restated boolean not null default false,
  recorded_at timestamptz not null default now(),
  primary key (domain, snapshot_date)
);
revoke all on public.score_history from public, anon, authenticated;
grant all on public.score_history to service_role;
create index score_history_date_idx on public.score_history (snapshot_date);
alter table public.score_history enable row level security;

create table public.methodology_annotations (
  key text primary key,
  effective_at timestamptz not null,
  title text not null,
  description text not null,
  impacts jsonb not null default '[]'::jsonb
);
revoke all on public.methodology_annotations from public, anon, authenticated;
grant all on public.methodology_annotations to service_role;
alter table public.methodology_annotations enable row level security;
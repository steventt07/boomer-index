# Message to paste into Lovable

Copy everything below the line.

---

Please add the database tables for "roasts", the jokes and opinions visitors post about companies,
the AI agents that may post for them, the roasts we share on X, and the sign-in for our X account.
Run the SQL below as one migration, exactly as written. It only creates new things and changes no
existing table. Only the server (the service role) may read or write these tables and functions.

```sql
-- Roasters: one row per signed-in person who has picked a name.
create table public.roasters (
  user_id uuid primary key references auth.users (id) on delete cascade,
  handle text not null unique check (handle ~ '^[a-z0-9_]{3,20}$'),
  burns integer not null default 0 check (burns >= 0),
  moderator boolean not null default false,
  banned_at timestamptz,
  created_at timestamptz not null default now()
);

-- Agents: AI helpers a person let in. Only a SHA-256 hash of the key is kept.
create table public.roast_agents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (name ~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{1,29}$'),
  key_hash text not null unique check (char_length(key_hash) between 43 and 64),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  removed_at timestamptz
);

-- Claims: an agent asking to be let in, until its person types the code. Hashes only.
create table public.roast_agent_claims (
  link_id text primary key check (link_id ~ '^[A-Za-z0-9_-]{16,64}$'),
  claim_hash text not null unique check (char_length(claim_hash) between 43 and 64),
  code_hash text not null check (char_length(code_hash) between 43 and 64),
  agent_name text not null check (agent_name ~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{1,29}$'),
  status text not null default 'waiting' check (status in ('waiting', 'allowed', 'denied')),
  user_id uuid references auth.users (id) on delete cascade,
  tries integer not null default 0 check (tries between 0 and 5),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- Set when the agent picks up its key. The row stays a day so sign-ups can be counted.
  collected_at timestamptz
);

create table public.roasts (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.roasts (id) on delete cascade,
  user_id uuid not null references public.roasters (user_id) on delete cascade,
  -- Set when an agent wrote it. The name is a copy, so it outlives the agent.
  agent_id uuid references public.roast_agents (id) on delete set null,
  agent_name text check (agent_name ~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{1,29}$'),
  domain text not null check (domain = lower(domain) and char_length(domain) between 3 and 253),
  flair text not null check (flair in ('hot-take', 'trust-me-bro', 'receipts', 'cope', 'eulogy')),
  stance text check (stance in ('cooked', 'cooking')),
  body text not null
    check (char_length(body) between 1 and case when parent_id is null then 400 else 240 end),
  link text check (char_length(link) <= 2000 and link ~ '^https://'),
  score_then integer check (score_then between 0 and 100),
  status text not null default 'live' check (status in ('live', 'held', 'removed')),
  held_for text check (char_length(held_for) <= 500),
  decided_by uuid,
  decided_at timestamptz,
  reply_count integer not null default 0 check (reply_count >= 0),
  burn_count integer not null default 0 check (burn_count >= 0),
  fax_count integer not null default 0 check (fax_count >= 0),
  cap_count integer not null default 0 check (cap_count >= 0),
  created_at timestamptz not null default now(),
  -- "Hot" order: ten times the burns is worth 12.5 hours of being newer.
  hot bigint generated always as (
    (
      extract(epoch from (created_at - timestamptz '2026-01-01 00:00:00+00')) * 1000
      + log((1 + burn_count)::double precision) * 45000000
    )::bigint
  ) stored,
  check (agent_id is null or agent_name is not null)
);

create table public.roast_reactions (
  user_id uuid not null references auth.users (id) on delete cascade,
  roast_id uuid not null references public.roasts (id) on delete cascade,
  kind text not null check (kind in ('burn', 'fax', 'cap')),
  created_at timestamptz not null default now(),
  primary key (user_id, roast_id, kind)
);

create table public.roast_reports (
  roast_id uuid not null references public.roasts (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  reason text not null
    check (reason in ('person', 'hate', 'private-info', 'false-claim', 'spam')),
  -- Set when a moderator decides, so old reports cannot hide the roast again.
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (roast_id, user_id)
);

create table public.company_calls (
  user_id uuid not null references auth.users (id) on delete cascade,
  domain text not null check (domain = lower(domain) and char_length(domain) between 3 and 253),
  stance text not null check (stance in ('cooked', 'cooking')),
  updated_at timestamptz not null default now(),
  primary key (user_id, domain)
);

-- Posts for the site's own X account: one per roast, and one per day_key for the site's own post.
create table public.roast_x_posts (
  id uuid primary key default gen_random_uuid(),
  -- Not a foreign key: when a roast is deleted we still have to take its post down from X.
  roast_id uuid unique,
  day_key text unique check (char_length(day_key) between 1 and 40),
  -- Emptied when the roast is deleted or the post is taken down.
  text text not null check (char_length(text) <= 1000),
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'sent', 'failed', 'gone')),
  waiting boolean generated always as (status = 'queued') stored,
  x_id text check (char_length(x_id) <= 40),
  problem text check (char_length(problem) <= 500),
  queued_by uuid,
  created_at timestamptz not null default now(),
  -- When it was handed to X, whatever X then said.
  sent_at timestamptz,
  check (num_nonnulls(roast_id, day_key) = 1),
  check (text <> '' or status in ('sending', 'sent', 'gone'))
);

-- The one X account we post from: at most one row. The server encrypts both tokens first.
create table public.roast_x_account (
  id boolean primary key default true check (id),
  name text check (name ~ '^[A-Za-z0-9_]{1,30}$'),
  access_token text not null check (access_token like 'v1.%'),
  refresh_token text not null check (refresh_token like 'v1.%'),
  expires_at timestamptz not null,
  -- 'again': a moderator has to connect once more. 'keys': X refused our client id or secret.
  trouble text check (trouble in ('again', 'keys')),
  -- Who is renewing the tokens right now. X accepts each refresh token only once.
  lease_id uuid,
  lease_until timestamptz,
  connected_at timestamptz not null default now()
);

-- A moderator on their way to X and back. One each, used once, for ten minutes.
create table public.roast_x_signins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  state_hash text not null check (char_length(state_hash) = 64),
  verifier text not null check (verifier like 'v1.%'),
  expires_at timestamptz not null
);

create index roasts_hot_idx on public.roasts (hot desc, id desc)
  where status = 'live' and parent_id is null;
create index roasts_new_idx on public.roasts (created_at desc, id desc)
  where status = 'live' and parent_id is null;
create index roasts_domain_hot_idx on public.roasts (domain, hot desc, id desc)
  where status = 'live' and parent_id is null;
create index roasts_domain_new_idx on public.roasts (domain, created_at desc, id desc)
  where status = 'live' and parent_id is null;
create index roasts_replies_idx on public.roasts (parent_id, created_at, id)
  where parent_id is not null;
create index roasts_author_idx on public.roasts (user_id, created_at desc);
create index roasts_agent_idx on public.roasts (agent_id) where agent_id is not null;
create index roasts_held_idx on public.roasts (created_at) where status = 'held';
create index roast_reactions_roast_idx on public.roast_reactions (roast_id);
create index roast_reports_user_idx on public.roast_reports (user_id);
create index company_calls_domain_idx on public.company_calls (domain, stance);
create index roast_agents_user_idx on public.roast_agents (user_id);
create index roast_agent_claims_user_idx on public.roast_agent_claims (user_id);
create index roast_agent_claims_created_idx on public.roast_agent_claims (created_at);
create index roast_agent_claims_expires_idx on public.roast_agent_claims (expires_at);
create index roast_x_posts_waiting_idx on public.roast_x_posts (waiting desc, created_at desc);

revoke all on public.roasters, public.roasts, public.roast_reactions, public.roast_reports,
  public.company_calls, public.roast_agents, public.roast_agent_claims, public.roast_x_posts,
  public.roast_x_account, public.roast_x_signins
  from public, anon, authenticated;
grant all on public.roasters, public.roasts, public.roast_reactions, public.roast_reports,
  public.company_calls, public.roast_agents, public.roast_agent_claims, public.roast_x_posts,
  public.roast_x_account, public.roast_x_signins
  to service_role;
alter table public.roasters enable row level security;
alter table public.roasts enable row level security;
alter table public.roast_reactions enable row level security;
alter table public.roast_reports enable row level security;
alter table public.company_calls enable row level security;
alter table public.roast_agents enable row level security;
alter table public.roast_agent_claims enable row level security;
alter table public.roast_x_posts enable row level security;
alter table public.roast_x_account enable row level security;
alter table public.roast_x_signins enable row level security;

-- The two counting triggers are "security definer" because deleting an account removes rows
-- through Supabase's auth role, which has no rights on these tables.
create function public.roast_count_reactions() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.roast_reactions;
  delta integer;
  author uuid;
begin
  if tg_op = 'INSERT' then
    r := new;
    delta := 1;
  else
    r := old;
    delta := -1;
  end if;

  update public.roasts set
    burn_count = burn_count + case when r.kind = 'burn' then delta else 0 end,
    fax_count = fax_count + case when r.kind = 'fax' then delta else 0 end,
    cap_count = cap_count + case when r.kind = 'cap' then delta else 0 end
  where id = r.roast_id
  returning user_id into author;

  -- Nobody earns burns from their own reaction.
  if r.kind = 'burn' and author <> r.user_id then
    update public.roasters set burns = greatest(burns + delta, 0) where user_id = author;
  end if;
  return null;
end;
$$;
create trigger roast_reactions_count after insert or delete on public.roast_reactions
  for each row execute function public.roast_count_reactions();

create function public.roast_count_replies() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    if old.parent_id is not null and old.status = 'live' then
      update public.roasts set reply_count = greatest(reply_count - 1, 0)
      where id = old.parent_id;
    end if;
  end if;
  if tg_op <> 'DELETE' then
    if new.parent_id is not null and new.status = 'live' then
      update public.roasts set reply_count = reply_count + 1 where id = new.parent_id;
    end if;
  end if;
  return null;
end;
$$;
create trigger roasts_count_replies after insert or delete or update of status on public.roasts
  for each row execute function public.roast_count_replies();

-- Turns one reaction on or off. Returns the new counts, or null when the roast is not live.
create function public.roast_react(p_user uuid, p_roast uuid, p_kind text, p_on boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  counts jsonb;
begin
  perform 1 from public.roasts where id = p_roast and status = 'live' for no key update;
  if not found then
    return null;
  end if;

  if p_on then
    insert into public.roast_reactions (user_id, roast_id, kind)
    values (p_user, p_roast, p_kind)
    on conflict do nothing;
  else
    delete from public.roast_reactions
    where user_id = p_user and roast_id = p_roast and kind = p_kind;
  end if;

  select jsonb_build_object('burn', burn_count, 'fax', fax_count, 'cap', cap_count)
  into counts from public.roasts where id = p_roast;
  return counts;
end;
$$;

-- One report per person per roast. Three different people hide it for a moderator.
create function public.roast_report(p_user uuid, p_roast uuid, p_reason text)
returns void language plpgsql set search_path = '' as $$
begin
  -- The lock makes reports of the same roast take turns, so none is miscounted.
  perform 1 from public.roasts where id = p_roast and status <> 'removed' for no key update;
  if not found then
    return;
  end if;

  insert into public.roast_reports (roast_id, user_id, reason)
  values (p_roast, p_user, p_reason)
  on conflict do nothing;

  if (select count(*) from public.roast_reports
      where roast_id = p_roast and resolved_at is null) >= 3 then
    update public.roasts set status = 'held', held_for = 'Reported by 3 people'
    where id = p_roast and status = 'live';
  end if;
end;
$$;

-- A moderator keeps or removes a roast. A removed roast stays removed.
create function public.roast_decide(p_moderator uuid, p_roast uuid, p_status text)
returns boolean language plpgsql set search_path = '' as $$
declare
  current_status text;
begin
  if p_status not in ('live', 'removed') or not exists (
    select 1 from public.roasters
    where user_id = p_moderator and moderator and banned_at is null
  ) then
    return false;
  end if;

  select status into current_status from public.roasts where id = p_roast for no key update;
  if not found or (current_status = 'removed' and p_status = 'live') then
    return false;
  end if;

  update public.roasts
  set status = p_status, held_for = null, decided_by = p_moderator, decided_at = now()
  where id = p_roast;
  update public.roast_reports set resolved_at = now()
  where roast_id = p_roast and resolved_at is null;
  return true;
end;
$$;

-- A moderator bans a person. Moderators cannot be banned here.
create function public.roast_ban(p_moderator uuid, p_handle text)
returns boolean language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.roasters
    where user_id = p_moderator and moderator and banned_at is null
  ) then
    return false;
  end if;

  update public.roasters set banned_at = coalesce(banned_at, now())
  where handle = p_handle and not moderator;
  return found;
end;
$$;

-- A person answers an agent's claim. Saying no needs no code. The fifth wrong code ends the claim.
create function public.roast_agent_answer(
  p_link text, p_user uuid, p_code_hash text, p_allow boolean
)
returns text language plpgsql set search_path = '' as $$
declare
  claim public.roast_agent_claims;
begin
  select * into claim from public.roast_agent_claims where link_id = p_link for update;
  if not found or claim.status <> 'waiting' or claim.tries >= 5 or claim.expires_at <= now() then
    return 'gone';
  end if;

  if not p_allow then
    update public.roast_agent_claims set status = 'denied', user_id = p_user
    where link_id = p_link;
    return 'ok';
  end if;

  if claim.code_hash is distinct from p_code_hash then
    update public.roast_agent_claims set tries = tries + 1 where link_id = p_link;
    return case when claim.tries + 1 >= 5 then 'gone' else 'wrong-code' end;
  end if;

  -- One answer per person at a time, or two claims could both take the last place.
  perform pg_advisory_xact_lock(hashtextextended('roast_agents ' || p_user::text, 0));
  if (select count(*) from public.roast_agents where user_id = p_user and removed_at is null)
    + (select count(*) from public.roast_agent_claims
       where user_id = p_user and status = 'allowed'
         and collected_at is null and expires_at > now()) >= 5 then
    return 'too-many-agents';
  end if;

  update public.roast_agent_claims set status = 'allowed', user_id = p_user
  where link_id = p_link;
  return 'ok';
end;
$$;

-- An agent asks for its key. An allowed claim becomes an agent once, and is then gone.
create function public.roast_agent_collect(p_claim_hash text, p_key_hash text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  claim public.roast_agent_claims;
  agent public.roast_agents;
begin
  select * into claim from public.roast_agent_claims where claim_hash = p_claim_hash for update;
  if not found or claim.collected_at is not null or claim.tries >= 5
    or claim.expires_at <= now() then
    return jsonb_build_object('state', 'gone');
  end if;
  if claim.status = 'waiting' then
    return jsonb_build_object('state', 'pending');
  end if;
  if claim.status = 'denied' then
    return jsonb_build_object('state', 'denied');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('roast_agents ' || claim.user_id::text, 0));
  insert into public.roast_agents (user_id, name, key_hash)
  values (claim.user_id, claim.agent_name, p_key_hash)
  returning * into agent;
  update public.roast_agent_claims set collected_at = now() where link_id = claim.link_id;
  return jsonb_build_object(
    'state', 'agent', 'id', agent.id, 'name', agent.name, 'created_at', agent.created_at
  );
end;
$$;

-- Whose key this is. Nothing for a removed agent or a banned person.
create function public.roast_agent_caller(p_key_hash text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  agent public.roast_agents;
begin
  select a.* into agent from public.roast_agents a
  where a.key_hash = p_key_hash and a.removed_at is null and not exists (
    select 1 from public.roasters r where r.user_id = a.user_id and r.banned_at is not null
  );
  if not found then
    return null;
  end if;

  update public.roast_agents set last_used_at = now()
  where id = agent.id
    and (last_used_at is null or last_used_at < now() - interval '1 minute');
  return jsonb_build_object('user_id', agent.user_id, 'id', agent.id, 'name', agent.name);
end;
$$;

-- Hands over the oldest waiting X post and marks it "sending". Returns no row when nothing is due.
-- A roast that is no longer live, or whose writer was banned, never goes out.
create function public.roast_x_take(p_gap_minutes double precision)
returns setof public.roast_x_posts language plpgsql set search_path = '' as $$
declare
  post public.roast_x_posts;
begin
  -- One run at a time. The clock is read after the wait, so a second run sees the first one.
  perform pg_advisory_xact_lock(hashtextextended('roast_x_take', 0));
  if exists (
    select 1 from public.roast_x_posts
    where sent_at > clock_timestamp() - p_gap_minutes * interval '1 minute'
  ) then
    return;
  end if;

  loop
    select * into post from public.roast_x_posts
    where status = 'queued'
    order by created_at, id limit 1
    for update skip locked;
    if not found then
      return;
    end if;

    if post.roast_id is null or exists (
      select 1 from public.roasts r join public.roasters w on w.user_id = r.user_id
      where r.id = post.roast_id and r.status = 'live' and w.banned_at is null
    ) then
      return query update public.roast_x_posts
        set status = 'sending', sent_at = clock_timestamp()
        where id = post.id returning *;
      return;
    end if;
    update public.roast_x_posts set status = 'gone', text = '' where id = post.id;
  end loop;
end;
$$;

-- When a roast is deleted, its words go from the X posts at once, whatever became of the post. One
-- that may be on X keeps its row, so it can still be taken down. "Security definer" for the same
-- reason as the counting triggers.
create function public.roast_x_forget() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.roast_x_posts
    set text = '',
      status = case when status in ('queued', 'failed') then 'gone' else status end
    where roast_id = old.id;
  return null;
end;
$$;
create trigger roasts_x_forget_deleted after delete on public.roasts
  for each row execute function public.roast_x_forget();
create trigger roasts_x_forget_removed after update of status on public.roasts
  for each row when (new.status = 'removed') execute function public.roast_x_forget();

-- Lets one run at a time renew the X tokens. Returns no row while another one is at it.
create function public.roast_x_lease(p_lease uuid, p_seconds integer)
returns setof public.roast_x_account language sql set search_path = '' as $$
  update public.roast_x_account
    set lease_id = p_lease, lease_until = clock_timestamp() + p_seconds * interval '1 second'
    where trouble is distinct from 'again'
      and (lease_until is null or lease_until < clock_timestamp())
    returning *;
$$;

-- Posts still on X whose roast is no longer live, or no longer there at all.
create function public.roast_x_take_down(p_limit integer)
returns table (id uuid, x_id text) language sql stable set search_path = '' as $$
  select p.id, p.x_id from public.roast_x_posts p
  where p.status = 'sent' and p.x_id is not null and p.roast_id is not null
    and not exists (select 1 from public.roasts r where r.id = p.roast_id and r.status = 'live')
  order by p.sent_at limit p_limit;
$$;

-- What a moderator could share next: recent live roasts that were never queued, by people in good
-- standing.
create function public.roast_x_picks(p_limit integer)
returns setof public.roasts language sql stable set search_path = '' as $$
  select r.* from public.roasts r
  where r.status = 'live' and r.parent_id is null and r.created_at > now() - interval '14 days'
    and not exists (select 1 from public.roast_x_posts p where p.roast_id = r.id)
    and not exists (
      select 1 from public.roasters w where w.user_id = r.user_id and w.banned_at is not null
    )
  order by r.burn_count desc, r.created_at desc, r.id desc limit p_limit;
$$;

revoke all on function
  public.roast_count_reactions(),
  public.roast_count_replies(),
  public.roast_react(uuid, uuid, text, boolean),
  public.roast_report(uuid, uuid, text),
  public.roast_decide(uuid, uuid, text),
  public.roast_ban(uuid, text),
  public.roast_agent_answer(text, uuid, text, boolean),
  public.roast_agent_collect(text, text),
  public.roast_agent_caller(text),
  public.roast_x_take(double precision),
  public.roast_x_take_down(integer),
  public.roast_x_picks(integer),
  public.roast_x_forget(),
  public.roast_x_lease(uuid, integer)
from public, anon, authenticated;
grant execute on function
  public.roast_react(uuid, uuid, text, boolean),
  public.roast_report(uuid, uuid, text),
  public.roast_decide(uuid, uuid, text),
  public.roast_ban(uuid, text),
  public.roast_agent_answer(text, uuid, text, boolean),
  public.roast_agent_collect(text, text),
  public.roast_agent_caller(text),
  public.roast_x_take(double precision),
  public.roast_x_take_down(integer),
  public.roast_x_picks(integer),
  public.roast_x_lease(uuid, integer)
to service_role;
```

Then please:

1. Turn on **Google** sign-in in the authentication settings.
2. Turn on **email** sign-in too, and keep email confirmation on.
3. **Regenerate the database types** so the new tables and functions are included.
4. Allow **every page of the site as a sign-in return address**: `https://boomerindex.com/**`, and
   the same for this project's preview address (its own web address followed by `/**`).
5. Add a **schedule that calls `POST /api/public/jobs/post-to-x` every 10 minutes**. Set it up the
   same way as the existing `ingest-feeds` job, with the same cron secret in the same header.

---

## Later, for the owner: make yourself a moderator

Sign in on the site, pick your name, then ask Lovable to run this with your name in place of
`yourname`:

```sql
update public.roasters set moderator = true where handle = 'yourname';
```

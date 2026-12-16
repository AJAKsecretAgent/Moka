-- Moka schema. Run in the Supabase SQL editor or with `supabase db push`.

create extension if not exists postgis;
create extension if not exists vector;

-- `location` is derived from lat/lng by a trigger so the app can read and
-- write plain numbers through PostgREST while SQL keeps the PostGIS index.
create or replace function sync_location() returns trigger
language plpgsql as $$
begin
  if new.lat is null or new.lng is null then
    new.location := null;
  else
    new.location := st_setsrid(st_makepoint(new.lng, new.lat), 4326)::geography;
  end if;
  return new;
end;
$$;

create table users (
  id uuid primary key default gen_random_uuid(),
  channel text not null default 'imessage',      -- imessage | web
  sender_key text unique not null,               -- E.164 phone, or 'web:' + session id
  sender_hash text not null,                     -- hmac(sender_key, MS_HASH_SECRET)
  display_name text,
  kind text check (kind in ('founder','engineer')),
  purposes text[] default '{}',                  -- coffee | cofounder | hiring
  pitch text,                                    -- one line, never a resume
  url text,
  enriched jsonb,                                -- Luxor output
  city text,
  lat double precision,
  lng double precision,
  location geography(point),
  onboarding_step text not null default 'new',   -- new|asked_kind|asked_pitch|asked_oneliner|enriching|ready
  embedding vector(1536),
  opted_in_at timestamptz,                       -- set by markReady()
  last_inbound_at timestamptz,
  linq_chat_id text,                             -- the 1:1 chat with the line
  is_demo boolean not null default false,        -- seeded profiles the browser tester matches against
  created_at timestamptz default now()
);
create trigger users_sync_location before insert or update of lat, lng on users
  for each row execute function sync_location();
create index users_location_idx on users using gist (location);

create table startups (
  id uuid primary key default gen_random_uuid(),
  name text, url text unique, yc_batch text, one_liner text,
  hiring boolean, founders jsonb, city text,
  lat double precision, lng double precision, location geography(point),
  source text, scraped_at timestamptz default now()
);
create trigger startups_sync_location before insert or update of lat, lng on startups
  for each row execute function sync_location();

create table matches (
  id uuid primary key default gen_random_uuid(),
  user_a uuid references users, user_b uuid references users,
  purpose text, score real, rationale_a text, rationale_b text, opener text,
  status text not null default 'proposed',  -- proposed|a_yes|b_yes|grouped|declined|expired|closed
  linq_group_chat_id text,
  poll_closes_at timestamptz,               -- set when the poll is posted, read by the cron
  created_at timestamptz default now()
);
create index matches_user_a_idx on matches (user_a);
create index matches_user_b_idx on matches (user_b);

create table turns (                         -- every inbound/outbound message, both channels
  id bigserial primary key,
  user_id uuid references users,
  channel text, direction text,              -- in | out
  body text, linq_chat_id text, linq_message_id text,
  created_at timestamptz default now()
);
-- Linq delivers webhooks at least once; this makes the inbound insert the dedupe check.
create unique index turns_linq_message_id_key on turns (linq_message_id) where linq_message_id is not null;
create index turns_user_idx on turns (user_id, id);

create table luxor_runs (
  id uuid primary key default gen_random_uuid(),
  kind text,                                 -- enrich | directory
  user_id uuid references users,
  input jsonb, output jsonb,
  sandbox_id text, status text default 'starting',  -- starting|running|done|failed
  error text, started_at timestamptz default now(), finished_at timestamptz,
  duration_ms int
);

create table spots (
  id bigserial primary key, osm_id text unique, name text, kind text,
  lat double precision, lng double precision, location geography(point),
  fetched_at timestamptz default now()
);
create trigger spots_sync_location before insert or update of lat, lng on spots
  for each row execute function sync_location();
create index spots_location_idx on spots using gist (location);

create table send_budget (day date primary key, sent int not null default 0);  -- sum all rows when LINQ_BUDGET_MODE=total

create table rate_limits (                   -- used by /api/brain
  key text not null,                         -- e.g. 'turn:session:<id>' or 'turn:ip:<hashed ip>'
  window_start timestamptz not null,
  count int not null default 0,
  primary key (key, window_start)
);

create table geocache (                      -- Nominatim allows 1 request/second, so cache every lookup
  query text primary key,
  lat double precision, lng double precision, city text,
  found boolean not null default true,
  fetched_at timestamptz default now()
);

-- The app only uses the service role key. RLS with no policies keeps the
-- anon key from reading anything.
alter table users enable row level security;
alter table startups enable row level security;
alter table matches enable row level security;
alter table turns enable row level security;
alter table luxor_runs enable row level security;
alter table spots enable row level security;
alter table send_budget enable row level security;
alter table rate_limits enable row level security;
alter table geocache enable row level security;

-- Matching helper: ready, opted-in people other than me with no existing match
-- to me, nearest in embedding space. Real users must be within p_max_km. Demo
-- profiles skip the distance filter because the app re-anchors them near a
-- browser tester.
create or replace function match_candidates(
  p_me uuid, p_demo boolean, p_max_km double precision default 15, p_limit int default 20
) returns table (
  id uuid, channel text, sender_key text, sender_hash text, display_name text, kind text,
  purposes text[], pitch text, url text, enriched jsonb, city text,
  lat double precision, lng double precision, onboarding_step text, embedding text,
  opted_in_at timestamptz, last_inbound_at timestamptz, linq_chat_id text,
  is_demo boolean, created_at timestamptz
) language sql stable as $$
  select u.id, u.channel, u.sender_key, u.sender_hash, u.display_name, u.kind,
         u.purposes, u.pitch, u.url, u.enriched, u.city,
         u.lat, u.lng, u.onboarding_step, u.embedding::text,
         u.opted_in_at, u.last_inbound_at, u.linq_chat_id, u.is_demo, u.created_at
  from users u
  join users me on me.id = p_me
  where u.id <> me.id
    and u.onboarding_step = 'ready'
    and u.opted_in_at is not null
    and u.is_demo = p_demo
    and (
      p_demo
      or (u.channel = 'imessage' and u.location is not null and me.location is not null
          and st_dwithin(u.location, me.location, p_max_km * 1000))
    )
    and not exists (
      select 1 from matches m
      where (m.user_a = me.id and m.user_b = u.id) or (m.user_a = u.id and m.user_b = me.id)
    )
  order by case when u.embedding is null or me.embedding is null then 2 else u.embedding <=> me.embedding end
  limit p_limit;
$$;

-- Atomically takes one message from the Linq budget. Returns false, and
-- changes nothing, when `sent` has already reached p_limit.
create or replace function reserve_send(p_mode text, p_limit int) returns boolean
language plpgsql as $$
declare
  used int;
begin
  perform pg_advisory_xact_lock(hashtext('moka_send_budget'));
  if p_mode = 'daily' then
    select coalesce(sum(sent), 0) into used from send_budget where day = (now() at time zone 'utc')::date;
  else
    select coalesce(sum(sent), 0) into used from send_budget;
  end if;
  if used >= p_limit then
    return false;
  end if;
  insert into send_budget (day, sent) values ((now() at time zone 'utc')::date, 1)
    on conflict (day) do update set sent = send_budget.sent + 1;
  return true;
end;
$$;

create or replace function budget_totals() returns table (sent_today int, sent_total int)
language sql stable as $$
  select
    coalesce((select sent from send_budget where day = (now() at time zone 'utc')::date), 0)::int,
    coalesce((select sum(sent) from send_budget), 0)::int;
$$;

-- Counts one hit in a fixed window and returns the new count.
create or replace function rate_limit_hit(p_key text, p_window timestamptz) returns int
language sql as $$
  insert into rate_limits (key, window_start, count) values (p_key, p_window, 1)
  on conflict (key, window_start) do update set count = rate_limits.count + 1
  returning count;
$$;

create or replace function spots_near(
  p_lat double precision, p_lng double precision, p_radius_m double precision, p_fresh_after timestamptz
) returns table (osm_id text, name text, kind text, lat double precision, lng double precision)
language sql stable as $$
  select s.osm_id, s.name, s.kind, s.lat, s.lng
  from spots s
  where s.fetched_at >= p_fresh_after
    and st_dwithin(s.location, st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography, p_radius_m);
$$;

-- Functions are callable through PostgREST by default; keep them service-role only.
revoke execute on function match_candidates(uuid, boolean, double precision, int) from public, anon, authenticated;
revoke execute on function reserve_send(text, int) from public, anon, authenticated;
revoke execute on function budget_totals() from public, anon, authenticated;
revoke execute on function rate_limit_hit(text, timestamptz) from public, anon, authenticated;
revoke execute on function spots_near(double precision, double precision, double precision, timestamptz) from public, anon, authenticated;
grant execute on function match_candidates(uuid, boolean, double precision, int) to service_role;
grant execute on function reserve_send(text, int) to service_role;
grant execute on function budget_totals() to service_role;
grant execute on function rate_limit_hit(text, timestamptz) to service_role;
grant execute on function spots_near(double precision, double precision, double precision, timestamptz) to service_role;

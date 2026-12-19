-- Builder map: pins for founders who have not joined yet, invites by email,
-- claim or remove.
--
-- A prospect is a demo profile made from a real company's public yc-oss
-- listing (lib/crowd.ts). Its row here holds what must never be shown: the
-- company's name, site, published contact address and claim code. The map
-- shows such a pin as "founder" and nothing else.
--
-- Status:
--   new         on the map, never emailed
--   emailing    an email is being sent right now (the transition from `new`
--               is a single UPDATE, so two invites cannot send two emails)
--   emailed     on the map, emailed once, waiting for "START <code>"
--   no_address  the site publishes no address on its own domain: off the map
--   claimed     someone texted the code: the pin became their real profile
--   removed     they asked to be removed: off the map for good, never emailed again
-- `removed` and `claimed` rows are kept so the seed script never puts the pin back.

create table prospects (
  user_id uuid primary key references users,
  slug text not null unique,
  company text,
  website text,
  contact_email text,
  status text not null default 'new'
    check (status in ('new', 'emailing', 'emailed', 'no_address', 'claimed', 'removed')),
  claim_code text unique,
  emailed_at timestamptz,
  claimed_by uuid references users,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index prospects_claimed_by_idx on prospects (claimed_by) where claimed_by is not null;

-- "Invite for coffee" from the map. `target` is a member or a prospect's pin;
-- when a prospect claims its pin, its waiting invites move to the new member.
create table invites (
  id uuid primary key default gen_random_uuid(),
  inviter uuid not null references users,
  target uuid not null references users,
  status text not null default 'waiting' check (status in ('waiting', 'matched', 'dropped')),
  created_at timestamptz not null default now(),
  unique (inviter, target)
);
create index invites_waiting_idx on invites (target, created_at) where status = 'waiting';

alter table prospects enable row level security;
alter table invites enable row level security;

-- The pins: real members who are founders or engineers, and prospects that
-- can still be invited. Rounded to ~1 km. Fake demo profiles (the browser
-- tester's pool) have no prospect row, so they never reach the map.
create function map_points() returns table (id uuid, lat double precision, lng double precision, kind text)
language sql stable as $$
  select u.id,
         round(u.lat::numeric, 2)::double precision,
         round(u.lng::numeric, 2)::double precision,
         case when u.is_demo then 'founder' else u.kind end
  from users u
  left join prospects p on p.user_id = u.id
  where u.opted_in_at is not null
    and u.lat is not null and u.lng is not null
    and u.channel = 'imessage'
    and (
      (not u.is_demo and u.kind in ('founder', 'engineer'))
      or (u.is_demo and p.status in ('new', 'emailing', 'emailed'))
    )
  order by u.is_demo, u.created_at desc
  limit 3000;
$$;

revoke execute on function map_points() from public, anon, authenticated;
grant execute on function map_points() to service_role;

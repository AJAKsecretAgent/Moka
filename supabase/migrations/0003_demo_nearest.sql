-- Demo candidates are now ordered by distance to the tester first. With the
-- 567-profile demo pool spread over 21 cities, ordering by embedding alone
-- returned look-alikes from other continents. Real candidates are unchanged.

drop function if exists match_candidates(uuid, boolean, double precision, int);

create function match_candidates(
  p_me uuid, p_demo boolean, p_max_km double precision default 15, p_limit int default 20
) returns table (
  id uuid, channel text, sender_key text, sender_hash text, display_name text, kind text,
  purposes text[], pitch text, url text, enriched jsonb, personality jsonb, city text,
  lat double precision, lng double precision, onboarding_step text, embedding text,
  opted_in_at timestamptz, last_inbound_at timestamptz, linq_chat_id text,
  is_demo boolean, created_at timestamptz
) language sql stable as $$
  select u.id, u.channel, u.sender_key, u.sender_hash, u.display_name, u.kind,
         u.purposes, u.pitch, u.url, u.enriched, u.personality, u.city,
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
  order by
    -- Demo profiles span many cities, so the browser tester gets the nearest ones.
    case when p_demo and u.location is not null and me.location is not null
         then st_distance(u.location, me.location) else 0 end,
    case when u.embedding is null or me.embedding is null then 2 else u.embedding <=> me.embedding end
  limit p_limit;
$$;

revoke execute on function match_candidates(uuid, boolean, double precision, int) from public, anon, authenticated;
grant execute on function match_candidates(uuid, boolean, double precision, int) to service_role;

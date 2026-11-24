-- When a demo expires, its shares are removed from the allowed list and any client left with no live share loses their auth user,
-- so their next code request goes through the Before User Created hook and is refused (see 0011).
create function private.purge_expired_demo_clients() returns void
language plpgsql security definer set search_path = ''
as $$
declare v_e text;
begin
  for v_e in
    with gone as (
      delete from public.demo_shares s using public.demos d
      where d.id = s.demo_id and d.expires_at is not null and d.expires_at <= now()
      returning s.email)
    select distinct email from gone
  loop
    perform private.drop_lapsed_client(v_e);
  end loop;
end $$;
revoke all on function private.purge_expired_demo_clients() from public, anon, authenticated;

-- Run it every 15 minutes where pg_cron exists (Supabase). The test database has no pg_cron, so it is skipped there.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('purge-expired-demo-clients', '*/15 * * * *', 'select private.purge_expired_demo_clients()');
  end if;
end $$;

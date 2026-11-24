-- Removing an email from a demo (or revoking the demo) deletes that client's auth user when no other live share remains.
-- The Before User Created hook only runs for new users, so deleting the user makes the next code request go through the hook and be refused.
-- Clients are the only auth users (crew sign in with tokens), so this cannot remove a crew account.
create function private.drop_lapsed_client(p_email text) returns void
language sql security definer set search_path = ''
as $$
  delete from auth.users u
  where lower(u.email) = lower(p_email)
    and not exists (
      select 1 from public.demo_shares s join public.demos d on d.id = s.demo_id
      where s.email = lower(p_email) and d.revoked_at is null and d.path is not null
        and (d.expires_at is null or d.expires_at > now()))
$$;
revoke all on function private.drop_lapsed_client(text) from public, anon, authenticated;

create or replace function public.crew_unshare_demo(p_token text, p_id text, p_email text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token); v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  if not exists (select 1 from public.demos where id = p_id and crew_id = v_crew) then
    return private.fail('forbidden', 'That demo isn''t yours.');
  end if;
  delete from public.demo_shares where demo_id = p_id and email = v_email;
  perform private.drop_lapsed_client(v_email);
  return jsonb_build_object('ok', true, 'demo', private.demo_json(p_id));
end $$;

create or replace function public.crew_revoke_demo(p_token text, p_id text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token); v_e text;
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  if not exists (select 1 from public.demos where id = p_id and crew_id = v_crew) then
    return private.fail('forbidden', 'That demo isn''t yours.');
  end if;
  update public.demos set revoked_at = coalesce(revoked_at, now()), path = null, updated_at = now() where id = p_id;
  for v_e in select email from public.demo_shares where demo_id = p_id loop
    perform private.drop_lapsed_client(v_e);
  end loop;
  return jsonb_build_object('ok', true, 'demo', private.demo_json(p_id));
end $$;

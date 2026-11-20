-- Client demos: crew upload single-file HTML demos to a private bucket and
-- share them by email. Invited clients log in with an emailed 6-digit code
-- (Supabase Auth OTP) and read only the demos shared with their email.
--
-- Owner dashboard steps after applying this migration:
--   1. Authentication > Hooks > Before User Created: enable, type Postgres,
--      schema public, function hook_before_user_created.
--   2. Authentication > Emails > Templates: in both "Magic Link" and
--      "Confirm signup", send the code as {{ .Token }} instead of
--      {{ .ConfirmationURL }}. Keep Email OTP length at 6.
--
-- shortcut: orphaned demo files are never removed; add a cleanup Edge Function or a dashboard purge when storage use matters.

-- ----------------------------------------------------------------- tables
create table public.demos (
  id         text primary key,
  crew_id    uuid not null references public.crew on delete cascade,
  title      text not null,
  note       text not null default '',
  path       text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz
);
create index demos_crew_idx on public.demos (crew_id);

create table public.demo_shares (
  demo_id    text references public.demos on delete cascade,
  email      text not null check (email = lower(email)),
  created_at timestamptz not null default now(),
  primary key (demo_id, email)
);

create table private.demo_views (
  demo_id    text not null references public.demos on delete cascade,
  email      text not null,
  at         timestamptz not null default now(),
  user_agent text
);
create index demo_views_demo_idx on private.demo_views (demo_id, at desc);

alter table public.demos       enable row level security;
alter table public.demo_shares enable row level security;
alter table private.demo_views enable row level security;

-- ---------------------------------------------------------------- uploads
alter table private.upload_tickets drop constraint upload_tickets_kind_check;
alter table private.upload_tickets add constraint upload_tickets_kind_check check (kind in ('crew', 'product', 'project', 'demo'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('demos', 'demos', false, 10485760, array['text/html'])
on conflict (id) do nothing;

-- Demo tickets must never let HTML into the public media bucket.
create or replace function private.upload_ticket_ok(p_name text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.upload_tickets where path = p_name and expires_at > now() and kind <> 'demo')
$$;

create function private.demo_ticket_ok(p_name text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.upload_tickets where path = p_name and kind = 'demo' and expires_at > now())
$$;

create policy "crew demo uploads" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'demos' and private.demo_ticket_ok(name));

-- ------------------------------------------------------------- crew RPCs
create function private.demo_json(p_id text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', d.id, 'title', d.title, 'note', d.note, 'expires_at', d.expires_at, 'revoked_at', d.revoked_at,
    'created_at', d.created_at, 'updated_at', d.updated_at, 'has_file', d.path is not null,
    'shares', coalesce((select jsonb_agg(s.email order by s.email) from public.demo_shares s where s.demo_id = d.id), '[]'::jsonb),
    'views', coalesce((select jsonb_agg(jsonb_build_object('email', v.email, 'at', v.at) order by v.at desc)
                       from (select email, at from private.demo_views where demo_id = d.id order by at desc limit 20) v), '[]'::jsonb))
  from public.demos d where d.id = p_id
$$;

create function public.crew_list_demos(p_token text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token);
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  return jsonb_build_object('ok', true, 'demos', coalesce((
    select jsonb_agg(private.demo_json(id) order by updated_at desc) from public.demos where crew_id = v_crew), '[]'::jsonb));
end $$;

create function public.crew_demo_upload_ticket(p_token text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token); v_path text;
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  delete from private.upload_tickets where expires_at < now();
  if (select count(*) from private.upload_tickets where crew_id = v_crew) >= 10 then
    return private.fail('invalid', 'Too many uploads at once. Give it a minute.');
  end if;
  v_path := 'demo/' || encode(extensions.gen_random_bytes(12), 'hex') || '.html';
  insert into private.upload_tickets (path, crew_id, kind, expires_at) values (v_path, v_crew, 'demo', now() + interval '5 minutes');
  return jsonb_build_object('ok', true, 'path', v_path);
end $$;

create function public.crew_save_demo(p_token text, p_id text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_crew uuid := private.crew_from_token(p_token);
  v_id text := p_id; d public.demos;
  v_title text := btrim(coalesce(p_data->>'title', ''));
  v_note text := btrim(coalesce(p_data->>'note', ''));
  v_path text := nullif(btrim(coalesce(p_data->>'path', '')), '');
  v_expires timestamptz;
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  if char_length(v_title) not between 1 and 80 then return private.fail('invalid', 'Give the demo a title (80 characters max).'); end if;
  if char_length(v_note) > 500 then return private.fail('invalid', 'Note is too long (500 characters max).'); end if;
  begin
    v_expires := nullif(p_data->>'expires_at', '')::timestamptz;
  exception when others then
    return private.fail('invalid', 'Pick a valid expiry date.');
  end;

  if v_id is not null then
    select * into d from public.demos where id = v_id;
    if not found or d.crew_id <> v_crew then return private.fail('forbidden', 'That demo isn''t yours.'); end if;
    if d.revoked_at is not null then return private.fail('invalid', 'This demo was revoked. Make a new one.'); end if;
  elsif v_path is null then
    return private.fail('invalid', 'Upload the HTML file first.');
  end if;

  if v_path is null or v_path = d.path then
    v_path := d.path;
  elsif v_path !~ '^demo/[0-9a-f]{24}\.html$'
     or not exists (select 1 from private.upload_tickets where path = v_path and crew_id = v_crew and kind = 'demo' and expires_at > now())
     or not exists (select 1 from storage.objects where bucket_id = 'demos' and name = v_path) then
    return private.fail('invalid', 'The file didn''t upload properly. Try again.');
  else
    delete from private.upload_tickets where path = v_path;
  end if;

  if v_id is null then
    v_id := encode(extensions.gen_random_bytes(8), 'hex');
    insert into public.demos (id, crew_id, title, note, path, expires_at) values (v_id, v_crew, v_title, v_note, v_path, v_expires);
  else
    update public.demos set title = v_title, note = v_note, path = v_path, expires_at = v_expires, updated_at = now() where id = v_id;
  end if;
  return jsonb_build_object('ok', true, 'demo', private.demo_json(v_id));
end $$;

create function public.crew_share_demo(p_token text, p_id text, p_email text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token); d public.demos; v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  select * into d from public.demos where id = p_id;
  if not found or d.crew_id <> v_crew then return private.fail('forbidden', 'That demo isn''t yours.'); end if;
  if d.revoked_at is not null then return private.fail('invalid', 'This demo was revoked. Make a new one.'); end if;
  if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return private.fail('invalid', 'That doesn''t look like an email address.');
  end if;
  insert into public.demo_shares (demo_id, email) values (p_id, v_email) on conflict do nothing;
  update public.demos set updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'demo', private.demo_json(p_id));
end $$;

create function public.crew_unshare_demo(p_token text, p_id text, p_email text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token);
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  if not exists (select 1 from public.demos where id = p_id and crew_id = v_crew) then
    return private.fail('forbidden', 'That demo isn''t yours.');
  end if;
  delete from public.demo_shares where demo_id = p_id and email = lower(btrim(coalesce(p_email, '')));
  return jsonb_build_object('ok', true, 'demo', private.demo_json(p_id));
end $$;

create function public.crew_revoke_demo(p_token text, p_id text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token);
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  if not exists (select 1 from public.demos where id = p_id and crew_id = v_crew) then
    return private.fail('forbidden', 'That demo isn''t yours.');
  end if;
  update public.demos set revoked_at = coalesce(revoked_at, now()), path = null, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'demo', private.demo_json(p_id));
end $$;

-- ----------------------------------------------------------------- grants
revoke all on function private.demo_json(text), private.demo_ticket_ok(text) from public, anon, authenticated;
grant execute on function private.demo_ticket_ok(text) to anon, authenticated;

revoke all on function
  public.crew_list_demos(text), public.crew_demo_upload_ticket(text), public.crew_save_demo(text, text, jsonb),
  public.crew_share_demo(text, text, text), public.crew_unshare_demo(text, text, text), public.crew_revoke_demo(text, text)
from public;
grant execute on function
  public.crew_list_demos(text), public.crew_demo_upload_ticket(text), public.crew_save_demo(text, text, jsonb),
  public.crew_share_demo(text, text, text), public.crew_unshare_demo(text, text, text), public.crew_revoke_demo(text, text)
to anon, authenticated;

-- ---------------------------------------------------------- client access
-- Clients are Supabase Auth users; a demo is theirs to read while it is
-- shared with their email, has a file, and is neither revoked nor expired.
create function private.client_demo_ok(p_id text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.demos d
    join public.demo_shares s on s.demo_id = d.id
    where d.id = p_id and d.revoked_at is null and d.path is not null
      and (d.expires_at is null or d.expires_at > now())
      and s.email = lower(auth.jwt()->>'email'))
$$;

create policy "shared client read" on public.demos
  for select to authenticated using (private.client_demo_ok(id));

-- Only the live path is readable, so replaced and revoked files stay hidden.
create policy "shared client read" on storage.objects
  for select to authenticated
  using (bucket_id = 'demos' and exists (
    select 1 from public.demos d where d.path = objects.name and private.client_demo_ok(d.id)));

create function public.client_log_view(p_demo_id text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_agent text;
begin
  if not private.client_demo_ok(p_demo_id) then return private.fail('forbidden', 'That demo isn''t available.'); end if;
  begin
    v_agent := left(nullif(current_setting('request.headers', true), '')::jsonb->>'user-agent', 300);
  exception when others then
    v_agent := null;
  end;
  -- One row per client per demo per 10 minutes, so reloads can't flood the log.
  insert into private.demo_views (demo_id, email, at, user_agent)
  select p_demo_id, lower(auth.jwt()->>'email'), now(), v_agent
  where not exists (select 1 from private.demo_views where demo_id = p_demo_id
    and email = lower(auth.jwt()->>'email') and at > now() - interval '10 minutes');
  return jsonb_build_object('ok', true);
end $$;

-- Before User Created auth hook: only emails with a live share can sign up.
-- The message is generic so it doesn't reveal who has been invited.
create function public.hook_before_user_created(event jsonb) returns jsonb
language sql stable
as $$
  select case when exists (
      select 1 from public.demo_shares s join public.demos d on d.id = s.demo_id
      where s.email = lower(event->'user'->>'email') and d.revoked_at is null and d.path is not null
        and (d.expires_at is null or d.expires_at > now()))
    then '{}'::jsonb
    else jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'We couldn''t send a code to that email.'))
  end
$$;

revoke all on function private.client_demo_ok(text) from public, anon, authenticated;
grant execute on function private.client_demo_ok(text) to authenticated;
revoke all on function public.client_log_view(text) from public, anon;
grant execute on function public.client_log_view(text) to authenticated;
revoke all on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
grant usage on schema public to supabase_auth_admin;
grant select on public.demo_shares, public.demos to supabase_auth_admin;
create policy "auth hook read" on public.demo_shares for select to supabase_auth_admin using (true);
create policy "auth hook read" on public.demos for select to supabase_auth_admin using (true);

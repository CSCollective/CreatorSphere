-- Crew portal: public site content + PIN-gated back door for the crew.
--
-- Public tables are world-readable and have NO write policies. Every write
-- goes through a security-definer RPC that checks a session token issued by
-- crew_set_pin / crew_login. PIN hashes, sessions and upload tickets live in
-- the `private` schema, which the API does not expose.

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;

-- ---------------------------------------------------------------- content
create table public.services (
  id   text primary key,
  name text not null,
  sort int  not null default 0
);

create table public.crew (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  status     text not null default '',
  bio        text not null default '',
  photo_url  text,
  sort       int  not null default 0,
  updated_at timestamptz not null default now()
);

create table public.crew_services (
  crew_id    uuid not null references public.crew on delete cascade,
  service_id text not null references public.services on delete cascade,
  primary key (crew_id, service_id)
);

create table public.products (
  id         text primary key,
  cat        text not null check (cat in ('print','build','soft','music','photo')),
  name       text not null,
  price      text not null,
  blurb      text not null default '',
  photo_url  text,
  sort       int  not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.product_makers (
  product_id text not null references public.products on delete cascade,
  crew_id    uuid not null references public.crew on delete cascade,
  primary key (product_id, crew_id)
);
create index product_makers_crew_idx on public.product_makers (crew_id);
create index crew_services_service_idx on public.crew_services (service_id);

alter table public.services       enable row level security;
alter table public.crew           enable row level security;
alter table public.crew_services  enable row level security;
alter table public.products       enable row level security;
alter table public.product_makers enable row level security;

create policy "public read" on public.services       for select to anon, authenticated using (true);
create policy "public read" on public.crew           for select to anon, authenticated using (true);
create policy "public read" on public.crew_services  for select to anon, authenticated using (true);
create policy "public read" on public.products       for select to anon, authenticated using (true);
create policy "public read" on public.product_makers for select to anon, authenticated using (true);

-- ---------------------------------------------------------------- private
create table private.crew_secrets (
  crew_id         uuid primary key references public.crew on delete cascade,
  pin_hash        text,
  failed_attempts int not null default 0,
  locked_until    timestamptz
);

create table private.crew_sessions (
  token_hash text primary key,
  crew_id    uuid not null references public.crew on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index crew_sessions_crew_idx on private.crew_sessions (crew_id);

create table private.upload_tickets (
  path       text primary key,
  crew_id    uuid not null references public.crew on delete cascade,
  kind       text not null check (kind in ('crew','product')),
  product_id text references public.products on delete cascade,
  expires_at timestamptz not null
);

alter table private.crew_secrets   enable row level security;
alter table private.crew_sessions  enable row level security;
alter table private.upload_tickets enable row level security;

create function private.hash_token(p_token text) returns text
language sql immutable set search_path = ''
as $$ select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') $$;

create function private.crew_from_token(p_token text) returns uuid
language sql stable security definer set search_path = ''
as $$
  select crew_id from private.crew_sessions
  where token_hash = private.hash_token(p_token) and expires_at > now()
$$;

create function private.new_session(p_crew uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from private.crew_sessions where expires_at < now();
  insert into private.crew_sessions (token_hash, crew_id, expires_at)
  values (private.hash_token(v_token), p_crew, now() + interval '12 hours');
  return v_token;
end $$;

create function private.fail(p_error text, p_message text) returns jsonb
language sql immutable set search_path = ''
as $$ select jsonb_build_object('ok', false, 'error', p_error, 'message', p_message) $$;

-- Used by the storage insert policy: an upload is allowed only to a path a
-- logged-in crew member was just issued a ticket for.
create function private.upload_ticket_ok(p_name text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.upload_tickets where path = p_name and expires_at > now())
$$;

-- ------------------------------------------------------------------- auth
create function public.crew_has_pin(p_crew uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.crew_secrets where crew_id = p_crew and pin_hash is not null)
$$;

-- First visit: claims the account. Only works while no PIN is set.
create function public.crew_set_pin(p_crew uuid, p_pin text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.crew where id = p_crew) then
    return private.fail('unknown', 'No such crew member.');
  end if;
  if p_pin is null or p_pin !~ '^\d{6}$' then
    return private.fail('bad_pin', 'Your PIN must be exactly 6 digits.');
  end if;
  insert into private.crew_secrets as s (crew_id, pin_hash)
  values (p_crew, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)))
  on conflict (crew_id) do update set pin_hash = excluded.pin_hash, failed_attempts = 0, locked_until = null
  where s.pin_hash is null;
  if not found then
    return private.fail('pin_exists', 'A PIN is already set for this account.');
  end if;
  return jsonb_build_object('ok', true, 'crew_id', p_crew, 'token', private.new_session(p_crew));
end $$;

-- Wrong PINs are returned (not raised) so the attempt counter is committed.
create function public.crew_login(p_crew uuid, p_pin text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare s private.crew_secrets; v_left int;
begin
  select * into s from private.crew_secrets where crew_id = p_crew for update;
  if not found or s.pin_hash is null then
    return private.fail('no_pin', 'No PIN set yet.');
  end if;
  if s.locked_until is not null and s.locked_until > now() then
    return private.fail('locked', 'Too many wrong PINs. Try again in '
      || ceil(extract(epoch from s.locked_until - now()) / 60)::int || ' min.');
  end if;
  if p_pin is not null and s.pin_hash = extensions.crypt(p_pin, s.pin_hash) then
    update private.crew_secrets set failed_attempts = 0, locked_until = null where crew_id = p_crew;
    return jsonb_build_object('ok', true, 'crew_id', p_crew, 'token', private.new_session(p_crew));
  end if;
  v_left := 4 - s.failed_attempts;
  if v_left <= 0 then
    update private.crew_secrets set failed_attempts = 0, locked_until = now() + interval '15 minutes' where crew_id = p_crew;
    return private.fail('locked', 'Too many wrong PINs. Try again in 15 min.');
  end if;
  update private.crew_secrets set failed_attempts = failed_attempts + 1 where crew_id = p_crew;
  return private.fail('wrong_pin', 'Wrong PIN. ' || v_left || (case when v_left = 1 then ' try' else ' tries' end) || ' left.');
end $$;

create function public.crew_session(p_token text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token);
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  return jsonb_build_object('ok', true, 'crew_id', v_crew);
end $$;

create function public.crew_logout(p_token text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.crew_sessions where token_hash = private.hash_token(p_token);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- profile
create function public.crew_update_profile(p_token text, p_status text, p_bio text, p_services text[]) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token);
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  p_status := btrim(coalesce(p_status, '')); p_bio := btrim(coalesce(p_bio, ''));
  if char_length(p_status) > 40 then return private.fail('invalid', 'Status line is too long (40 characters max).'); end if;
  if char_length(p_bio) > 300 then return private.fail('invalid', 'Description is too long (300 characters max).'); end if;
  update public.crew set status = p_status, bio = p_bio, updated_at = now() where id = v_crew;
  delete from public.crew_services where crew_id = v_crew;
  insert into public.crew_services (crew_id, service_id)
  select v_crew, s.id from public.services s where s.id = any (coalesce(p_services, '{}'));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------- store listings
create function public.crew_save_product(p_token text, p_id text, p_name text, p_price text, p_cat text, p_blurb text, p_makers uuid[]) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token); v_id text := p_id;
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  p_name := btrim(coalesce(p_name, '')); p_price := btrim(coalesce(p_price, '')); p_blurb := btrim(coalesce(p_blurb, ''));
  if char_length(p_name) not between 1 and 60 then return private.fail('invalid', 'Give the listing a name (60 characters max).'); end if;
  if char_length(p_price) > 30 or p_price !~ '\d' then return private.fail('invalid', 'Price needs a number, e.g. £24 or From £120.'); end if;
  if p_cat is null or p_cat not in ('print','build','soft','music','photo') then return private.fail('invalid', 'Pick a category.'); end if;
  if char_length(p_blurb) > 300 then return private.fail('invalid', 'Description is too long (300 characters max).'); end if;

  if v_id is null then
    v_id := nullif(btrim(regexp_replace(lower(p_name), '[^a-z0-9]+', '-', 'g'), '-'), '');
    v_id := left(coalesce(v_id, 'item'), 40) || '-' || encode(extensions.gen_random_bytes(3), 'hex');
    insert into public.products (id, cat, name, price, blurb, sort)
    values (v_id, p_cat, p_name, p_price, p_blurb, (select coalesce(max(sort), 0) + 1 from public.products));
  else
    if not exists (select 1 from public.product_makers where product_id = v_id and crew_id = v_crew) then
      return private.fail('forbidden', 'That listing isn''t yours to edit.');
    end if;
    update public.products set cat = p_cat, name = p_name, price = p_price, blurb = p_blurb, updated_at = now() where id = v_id;
  end if;

  delete from public.product_makers where product_id = v_id;
  insert into public.product_makers (product_id, crew_id)
  select v_id, c.id from public.crew c where c.id = v_crew or c.id = any (coalesce(p_makers, '{}'));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create function public.crew_delete_product(p_token text, p_id text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token);
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  if not exists (select 1 from public.product_makers where product_id = p_id and crew_id = v_crew) then
    return private.fail('forbidden', 'That listing isn''t yours to delete.');
  end if;
  delete from public.products where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- ----------------------------------------------------------------- photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "crew ticket uploads" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'media' and private.upload_ticket_ok(name));

create function public.crew_upload_ticket(p_token text, p_kind text, p_product_id text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token); v_path text;
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  if p_kind = 'product' then
    if not exists (select 1 from public.product_makers where product_id = p_product_id and crew_id = v_crew) then
      return private.fail('forbidden', 'That listing isn''t yours to edit.');
    end if;
  elsif p_kind = 'crew' then
    p_product_id := null;
  else
    return private.fail('invalid', 'Unknown upload type.');
  end if;
  delete from private.upload_tickets where expires_at < now();
  v_path := p_kind || '/' || encode(extensions.gen_random_bytes(12), 'hex') || '.jpg';
  insert into private.upload_tickets (path, crew_id, kind, product_id, expires_at)
  values (v_path, v_crew, p_kind, p_product_id, now() + interval '5 minutes');
  return jsonb_build_object('ok', true, 'path', v_path);
end $$;

create function public.crew_commit_upload(p_token text, p_path text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token); t private.upload_tickets; v_url text;
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  select * into t from private.upload_tickets where path = p_path and crew_id = v_crew;
  if not found then return private.fail('invalid', 'Upload expired. Try again.'); end if;
  if not exists (select 1 from storage.objects where bucket_id = 'media' and name = p_path) then
    return private.fail('invalid', 'The picture didn''t arrive. Try again.');
  end if;
  v_url := 'https://emhtpgfgmtbmscwvpzqq.supabase.co/storage/v1/object/public/media/' || p_path;
  if t.kind = 'crew' then
    update public.crew set photo_url = v_url, updated_at = now() where id = v_crew;
  else
    update public.products set photo_url = v_url, updated_at = now() where id = t.product_id;
  end if;
  delete from private.upload_tickets where path = p_path;
  return jsonb_build_object('ok', true, 'url', v_url);
end $$;

-- ----------------------------------------------------------------- grants
revoke all on all functions in schema private from public, anon, authenticated;
grant usage on schema private to anon, authenticated;
grant execute on function private.upload_ticket_ok(text) to anon, authenticated;

revoke all on function
  public.crew_has_pin(uuid), public.crew_set_pin(uuid, text), public.crew_login(uuid, text),
  public.crew_session(text), public.crew_logout(text),
  public.crew_update_profile(text, text, text, text[]),
  public.crew_save_product(text, text, text, text, text, text, uuid[]),
  public.crew_delete_product(text, text),
  public.crew_upload_ticket(text, text, text), public.crew_commit_upload(text, text)
from public;
grant execute on function
  public.crew_has_pin(uuid), public.crew_set_pin(uuid, text), public.crew_login(uuid, text),
  public.crew_session(text), public.crew_logout(text),
  public.crew_update_profile(text, text, text, text[]),
  public.crew_save_product(text, text, text, text, text, text, uuid[]),
  public.crew_delete_product(text, text),
  public.crew_upload_ticket(text, text, text), public.crew_commit_upload(text, text)
to anon, authenticated;

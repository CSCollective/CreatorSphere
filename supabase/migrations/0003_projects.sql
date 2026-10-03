-- Previous work: projects are tagged with the service categories they belong
-- to and the crew who worked on them. A project shows in the "Previous work"
-- section of every category it is tagged with, and any credited crew member
-- can edit it from the portal.

create table public.projects (
  id         text primary key,
  title      text not null,
  client     text not null default '',
  year       text not null default '',
  blurb      text not null default '',
  image      text,
  published  boolean not null default false,
  sort       int  not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.project_services (
  project_id text not null references public.projects on delete cascade,
  service_id text not null references public.services on delete cascade,
  primary key (project_id, service_id)
);

create table public.project_crew (
  project_id text not null references public.projects on delete cascade,
  crew_id    uuid not null references public.crew on delete cascade,
  primary key (project_id, crew_id)
);
create index project_services_service_idx on public.project_services (service_id);
create index project_crew_crew_idx on public.project_crew (crew_id);

alter table public.projects         enable row level security;
alter table public.project_services enable row level security;
alter table public.project_crew     enable row level security;

create policy "public read published" on public.projects for select to anon, authenticated using (published);
create policy "public read" on public.project_services for select to anon, authenticated using (true);
create policy "public read" on public.project_crew     for select to anon, authenticated using (true);

alter table private.upload_tickets drop constraint upload_tickets_kind_check;
alter table private.upload_tickets add constraint upload_tickets_kind_check check (kind in ('crew', 'product', 'project'));

create function private.project_json(p_id text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id, 'title', p.title, 'client', p.client, 'year', p.year, 'blurb', p.blurb, 'image', p.image, 'published', p.published,
    'services', coalesce((select jsonb_agg(s.service_id) from public.project_services s where s.project_id = p.id), '[]'::jsonb),
    'crew', coalesce((select jsonb_agg(c.crew_id) from public.project_crew c where c.project_id = p.id), '[]'::jsonb))
  from public.projects p where p.id = p_id
$$;

create function public.crew_my_projects(p_token text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token);
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  return jsonb_build_object('ok', true, 'projects', coalesce((
    select jsonb_agg(private.project_json(p.id) order by p.sort)
    from public.projects p join public.project_crew c on c.project_id = p.id and c.crew_id = v_crew), '[]'::jsonb));
end $$;

-- p_data: { title, client, year, blurb, image, services:[service id], crew:[crew uuid] }
-- A draft only needs a title; publishing needs a category, year and description.
create function public.crew_save_project(p_token text, p_id text, p_data jsonb, p_publish boolean) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_crew uuid := private.crew_from_token(p_token);
  v_id text := p_id;
  v_title text := btrim(coalesce(p_data->>'title', ''));
  v_client text := btrim(coalesce(p_data->>'client', ''));
  v_year text := btrim(coalesce(p_data->>'year', ''));
  v_blurb text := btrim(coalesce(p_data->>'blurb', ''));
  v_image text := nullif(p_data->>'image', '');
  v_services text[]; v_people uuid[];
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  p_publish := coalesce(p_publish, false);

  if char_length(v_title) not between 1 and 60 then return private.fail('invalid', 'Give the project a title (60 characters max).'); end if;
  if char_length(v_client) > 60 then return private.fail('invalid', 'Client name is too long (60 characters max).'); end if;
  if v_year <> '' and v_year !~ '^(19|20)\d{2}$' then return private.fail('invalid', 'Year should be four digits, e.g. 2026.'); end if;
  if char_length(v_blurb) > 240 then return private.fail('invalid', 'Description is too long (240 characters max).'); end if;
  if v_image is not null and (
       v_image !~ '^https://emhtpgfgmtbmscwvpzqq\.supabase\.co/storage/v1/object/public/media/project/[0-9a-f]{24}\.jpg$'
       or not exists (select 1 from storage.objects where bucket_id = 'media' and name = 'project/' || right(v_image, 28))) then
    return private.fail('invalid', 'The photo didn''t upload properly. Remove it and add it again.');
  end if;

  select coalesce(array_agg(s.id), '{}') into v_services from public.services s
  where s.id in (select jsonb_array_elements_text(case when jsonb_typeof(p_data->'services') = 'array' then p_data->'services' else '[]'::jsonb end));
  select coalesce(array_agg(c.id), '{}') into v_people from public.crew c
  where c.id = v_crew or c.id::text in (
    select jsonb_array_elements_text(case when jsonb_typeof(p_data->'crew') = 'array' then p_data->'crew' else '[]'::jsonb end));

  if v_id is not null and not exists (select 1 from public.project_crew where project_id = v_id and crew_id = v_crew) then
    return private.fail('forbidden', 'That project isn''t yours to edit.');
  end if;

  if p_publish then
    if cardinality(v_services) = 0 then return private.fail('invalid', 'Pick at least one category before publishing.'); end if;
    if v_year = '' then return private.fail('invalid', 'Add the year before publishing.'); end if;
    if v_blurb = '' then return private.fail('invalid', 'Add a description before publishing.'); end if;
  end if;

  if v_id is null then
    v_id := nullif(btrim(regexp_replace(lower(v_title), '[^a-z0-9]+', '-', 'g'), '-'), '');
    v_id := left(coalesce(v_id, 'project'), 40) || '-' || encode(extensions.gen_random_bytes(3), 'hex');
    insert into public.projects (id, title, client, year, blurb, image, published, sort)
    values (v_id, v_title, v_client, v_year, v_blurb, v_image, p_publish, (select coalesce(min(sort), 0) - 1 from public.projects));
  else
    update public.projects set title = v_title, client = v_client, year = v_year, blurb = v_blurb, image = v_image,
      published = p_publish, updated_at = now()
    where id = v_id;
  end if;

  delete from public.project_services where project_id = v_id;
  insert into public.project_services (project_id, service_id) select v_id, unnest(v_services);
  delete from public.project_crew where project_id = v_id;
  insert into public.project_crew (project_id, crew_id) select v_id, unnest(v_people);
  return jsonb_build_object('ok', true, 'project', private.project_json(v_id));
end $$;

create function public.crew_delete_project(p_token text, p_id text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token);
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  if not exists (select 1 from public.project_crew where project_id = p_id and crew_id = v_crew) then
    return private.fail('forbidden', 'That project isn''t yours to delete.');
  end if;
  delete from public.projects where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.crew_upload_ticket(p_token text, p_kind text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token); v_path text;
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  if p_kind is null or p_kind not in ('crew', 'product', 'project') then return private.fail('invalid', 'Unknown upload type.'); end if;
  delete from private.upload_tickets where expires_at < now();
  if (select count(*) from private.upload_tickets where crew_id = v_crew) >= 10 then
    return private.fail('invalid', 'Too many uploads at once. Give it a minute.');
  end if;
  v_path := p_kind || '/' || encode(extensions.gen_random_bytes(12), 'hex') || '.jpg';
  insert into private.upload_tickets (path, crew_id, kind, expires_at) values (v_path, v_crew, p_kind, now() + interval '5 minutes');
  return jsonb_build_object('ok', true, 'path', v_path);
end $$;

revoke all on function private.project_json(text) from public, anon, authenticated;
revoke all on function public.crew_my_projects(text), public.crew_save_project(text, text, jsonb, boolean), public.crew_delete_project(text, text) from public;
grant execute on function public.crew_my_projects(text), public.crew_save_project(text, text, jsonb, boolean), public.crew_delete_project(text, text) to anon, authenticated;

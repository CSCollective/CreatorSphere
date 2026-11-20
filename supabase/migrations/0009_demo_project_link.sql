-- Demos can belong to one of the crew member's portfolio entries (projects),
-- or stand alone and be attached later. The link is crew-only: it shows in
-- workbench and the crew RPCs, never to clients or on public pages.
--
-- Clients read demos through column grants. client.html selects
-- id,title,note,updated_at, demo.html selects title,path, and the storage
-- policy reads path (and id). All of these stay granted; project_id is not.

alter table public.demos add column project_id text null references public.projects(id) on delete set null;
create index demos_project_idx on public.demos (project_id);

revoke select on public.demos from anon, authenticated;
grant select (id, crew_id, title, note, path, created_at, updated_at, expires_at, revoked_at) on public.demos to anon, authenticated; -- anon keeps 0007's empty result (RLS) instead of an error

create or replace function private.demo_json(p_id text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', d.id, 'title', d.title, 'note', d.note, 'expires_at', d.expires_at, 'revoked_at', d.revoked_at,
    'created_at', d.created_at, 'updated_at', d.updated_at, 'has_file', d.path is not null, 'project_id', d.project_id,
    'shares', coalesce((select jsonb_agg(s.email order by s.email) from public.demo_shares s where s.demo_id = d.id), '[]'::jsonb),
    'views', coalesce((select jsonb_agg(jsonb_build_object('email', v.email, 'at', v.at) order by v.at desc)
                       from (select email, at from private.demo_views where demo_id = d.id order by at desc limit 20) v), '[]'::jsonb))
  from public.demos d where d.id = p_id
$$;

-- True when p_project is null or a portfolio entry the crew member is on.
create function private.demo_project_ok(p_crew uuid, p_project text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_project is null or exists (select 1 from public.project_crew where project_id = p_project and crew_id = p_crew)
$$;

-- Same as 0007, plus p_data.project_id: '' or null detaches, a project id
-- attaches (only the caller's own), and an absent key keeps the link.
create or replace function public.crew_save_demo(p_token text, p_id text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_crew uuid := private.crew_from_token(p_token);
  v_id text := p_id; d public.demos;
  v_title text := btrim(coalesce(p_data->>'title', ''));
  v_note text := btrim(coalesce(p_data->>'note', ''));
  v_path text := nullif(btrim(coalesce(p_data->>'path', '')), '');
  v_has_project boolean := p_data ? 'project_id';
  v_project text := nullif(btrim(coalesce(p_data->>'project_id', '')), '');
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
  if v_has_project and not private.demo_project_ok(v_crew, v_project) then
    return private.fail('forbidden', 'That portfolio entry isn''t yours.');
  end if;

  if v_id is not null then
    select * into d from public.demos where id = v_id;
    if not found or d.crew_id <> v_crew then return private.fail('forbidden', 'That demo isn''t yours.'); end if;
    if d.revoked_at is not null then return private.fail('invalid', 'This demo was revoked. Make a new one.'); end if;
    if not v_has_project then v_project := d.project_id; end if;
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
    insert into public.demos (id, crew_id, title, note, path, expires_at, project_id) values (v_id, v_crew, v_title, v_note, v_path, v_expires, v_project);
  else
    update public.demos set title = v_title, note = v_note, path = v_path, expires_at = v_expires, project_id = v_project, updated_at = now() where id = v_id;
  end if;
  return jsonb_build_object('ok', true, 'demo', private.demo_json(v_id));
end $$;

create function public.crew_link_demo(p_token text, p_id text, p_project_id text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token); d public.demos; v_project text := nullif(btrim(coalesce(p_project_id, '')), '');
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  select * into d from public.demos where id = p_id;
  if not found or d.crew_id <> v_crew then return private.fail('forbidden', 'That demo isn''t yours.'); end if;
  if d.revoked_at is not null then return private.fail('invalid', 'This demo was revoked. Make a new one.'); end if;
  if not private.demo_project_ok(v_crew, v_project) then return private.fail('forbidden', 'That portfolio entry isn''t yours.'); end if;
  update public.demos set project_id = v_project, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'demo', private.demo_json(p_id));
end $$;

revoke all on function private.demo_project_ok(uuid, text) from public, anon, authenticated;
revoke all on function public.crew_link_demo(text, text, text) from public;
grant execute on function public.crew_link_demo(text, text, text) to anon, authenticated;

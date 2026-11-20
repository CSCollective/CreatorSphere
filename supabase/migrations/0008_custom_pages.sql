-- Custom listing and project pages (spec Part 2). Also restores the category-table check that 0005 undid, so 'service' works.
-- custom_html is a whole HTML page that the site renders in a sandboxed srcdoc iframe
-- (demo-frame.js CSDemo.page). Listing pages must carry the data-cs="add-to-cart" and
-- data-cs="price" markers. A save without the custom_html key keeps the page; '' or null clears it.

alter table public.products add column custom_html text
  constraint products_custom_html_size check (octet_length(custom_html) <= 204800);
alter table public.projects add column custom_html text
  constraint projects_custom_html_size check (octet_length(custom_html) <= 204800);

create or replace function private.product_json(p_id text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id, 'cat', p.cat, 'name', p.name, 'price_amount', p.price_amount, 'price_from', p.price_from,
    'digital', p.digital, 'blurb', p.blurb, 'description', p.description, 'specs', p.specs,
    'images', to_jsonb(p.images), 'published', p.published, 'custom_html', p.custom_html,
    'makers', coalesce((select jsonb_agg(m.crew_id) from public.product_makers m where m.product_id = p.id), '[]'::jsonb))
  from public.products p where p.id = p_id
$$;

create or replace function private.project_json(p_id text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id, 'title', p.title, 'client', p.client, 'year', p.year, 'blurb', p.blurb, 'image', p.image, 'published', p.published,
    'custom_html', p.custom_html,
    'services', coalesce((select jsonb_agg(s.service_id) from public.project_services s where s.project_id = p.id), '[]'::jsonb),
    'crew', coalesce((select jsonb_agg(c.crew_id) from public.project_crew c where c.project_id = p.id), '[]'::jsonb))
  from public.projects p where p.id = p_id
$$;

-- Same as 0005 plus custom_html, and the category check reads public.product_categories.
create or replace function public.crew_save_product(p_token text, p_id text, p_data jsonb, p_publish boolean) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_crew uuid := private.crew_from_token(p_token);
  v_id text := p_id; v_was boolean := false; v_img text;
  v_name text := btrim(coalesce(p_data->>'name', ''));
  v_cat text := nullif(p_data->>'cat', '');
  v_blurb text := btrim(coalesce(p_data->>'blurb', ''));
  v_desc text := btrim(coalesce(p_data->>'description', ''));
  v_from boolean := coalesce(p_data->>'price_from', 'false') = 'true';
  v_digital boolean := coalesce(p_data->>'digital', 'false') = 'true';
  v_price text := btrim(coalesce(p_data->>'price_amount', ''));
  v_has boolean := p_data ? 'custom_html';
  v_html text := nullif(btrim(coalesce(p_data->>'custom_html', '')), '');
  v_bare text;
  v_amount numeric; v_specs jsonb; v_images text[]; v_makers uuid[];
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  p_publish := coalesce(p_publish, false);

  if char_length(v_name) not between 1 and 60 then return private.fail('invalid', 'Give the listing a name (60 characters max).'); end if;
  -- 0004 pointed this at the category table; 0005 reverted to a fixed list without 'service'.
  if v_cat is not null and not exists (select 1 from public.product_categories pc where pc.id = v_cat) then return private.fail('invalid', 'Pick a category.'); end if;
  if char_length(v_blurb) > 200 then return private.fail('invalid', 'Short description is too long (200 characters max).'); end if;
  if char_length(v_desc) > 1500 then return private.fail('invalid', 'Full description is too long (1500 characters max).'); end if;

  if v_price <> '' then
    if v_price !~ '^\d{1,6}(\.\d{1,2})?$' then return private.fail('invalid', 'Price must be a number in pounds, e.g. 24 or 4.99.'); end if;
    v_amount := v_price::numeric;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('k', btrim(e->>'k'), 'v', btrim(e->>'v')) order by ord), '[]'::jsonb) into v_specs
  from jsonb_array_elements(case when jsonb_typeof(p_data->'specs') = 'array' then p_data->'specs' else '[]'::jsonb end) with ordinality t(e, ord)
  where btrim(coalesce(e->>'k', '')) <> '' and btrim(coalesce(e->>'v', '')) <> '';
  if jsonb_array_length(v_specs) > 8 then return private.fail('invalid', 'Keep the details table to 8 rows.'); end if;
  if exists (select 1 from jsonb_array_elements(v_specs) e where char_length(e->>'k') > 30 or char_length(e->>'v') > 140) then
    return private.fail('invalid', 'A details row is too long (label 30, value 140 characters max).');
  end if;

  select coalesce(array_agg(x order by ord), '{}') into v_images
  from jsonb_array_elements_text(case when jsonb_typeof(p_data->'images') = 'array' then p_data->'images' else '[]'::jsonb end) with ordinality t(x, ord);
  if cardinality(v_images) > 12 then return private.fail('invalid', 'Twelve photos and videos max.'); end if;
  if (select count(*) from unnest(v_images) u where u ~ '\.(mp4|webm)$') > 4 then return private.fail('invalid', 'Four videos max.'); end if;
  foreach v_img in array v_images loop
    if v_img !~ '^https://emhtpgfgmtbmscwvpzqq\.supabase\.co/storage/v1/object/public/media/product/[0-9a-f]{24}\.(jpg|mp4|webm)$'
       or not exists (select 1 from storage.objects where bucket_id = 'media' and name = substring(v_img from 'media/(product/[^/]+)$')) then
      return private.fail('invalid', 'One of the photos didn''t upload properly. Remove it and add it again.');
    end if;
  end loop;

  if v_html is not null and octet_length(v_html) > 204800 then return private.fail('invalid', 'Custom page is too big (200 KB max).'); end if;
  -- Same rule as the bridge's querySelector('[data-cs="..."]'): exact lowercase value in quotes, not inside a comment.
  -- shortcut: a marker inside a JS string still passes; fine because the native buy bar always sells the item. Parse scripts if that matters.
  v_bare := regexp_replace(v_html, '<!--.*?(-->|$)', '', 'g');
  if v_html is not null and (v_bare !~ '(?<![\w-])data-cs\s*=\s*("add-to-cart"|''add-to-cart'')(?![\w-])'
                          or v_bare !~ '(?<![\w-])data-cs\s*=\s*("price"|''price'')(?![\w-])') then
    return private.fail('invalid', 'A custom listing page needs a data-cs="add-to-cart" button and a data-cs="price" element.');
  end if;

  select coalesce(array_agg(c.id), '{}') into v_makers from public.crew c
  where c.id = v_crew or c.id::text in (
    select jsonb_array_elements_text(case when jsonb_typeof(p_data->'makers') = 'array' then p_data->'makers' else '[]'::jsonb end));

  if v_id is not null then
    if not exists (select 1 from public.product_makers where product_id = v_id and crew_id = v_crew) then
      return private.fail('forbidden', 'That listing isn''t yours to edit.');
    end if;
    select published into v_was from public.products where id = v_id;
  end if;

  if p_publish then
    if v_cat is null then return private.fail('invalid', 'Pick a category before publishing.'); end if;
    if v_amount is null then return private.fail('invalid', 'Set a price before publishing.'); end if;
    if v_blurb = '' then return private.fail('invalid', 'Add a short description before publishing.'); end if;
    if not v_was and cardinality(v_images) = 0 then return private.fail('invalid', 'Add at least one photo before publishing.'); end if;
  end if;

  if v_id is null then
    v_id := nullif(btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), '-'), '');
    v_id := left(coalesce(v_id, 'item'), 40) || '-' || encode(extensions.gen_random_bytes(3), 'hex');
    insert into public.products (id, cat, name, price_amount, price_from, digital, blurb, description, specs, images, custom_html, published, sort)
    values (v_id, v_cat, v_name, v_amount, v_from, v_digital, v_blurb, v_desc, v_specs, v_images, v_html, p_publish,
            (select coalesce(max(sort), 0) + 1 from public.products));
  else
    update public.products set cat = v_cat, name = v_name, price_amount = v_amount, price_from = v_from, digital = v_digital,
      blurb = v_blurb, description = v_desc, specs = v_specs, images = v_images,
      custom_html = case when v_has then v_html else custom_html end, published = p_publish, updated_at = now()
    where id = v_id;
  end if;

  delete from public.product_makers where product_id = v_id;
  insert into public.product_makers (product_id, crew_id) select v_id, unnest(v_makers);
  return jsonb_build_object('ok', true, 'product', private.product_json(v_id));
end $$;

-- Same as 0003 plus custom_html (no markers needed on project pages).
create or replace function public.crew_save_project(p_token text, p_id text, p_data jsonb, p_publish boolean) returns jsonb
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
  v_has boolean := p_data ? 'custom_html';
  v_html text := nullif(btrim(coalesce(p_data->>'custom_html', '')), '');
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
  if v_html is not null and octet_length(v_html) > 204800 then return private.fail('invalid', 'Custom page is too big (200 KB max).'); end if;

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
    insert into public.projects (id, title, client, year, blurb, image, custom_html, published, sort)
    values (v_id, v_title, v_client, v_year, v_blurb, v_image, v_html, p_publish, (select coalesce(min(sort), 0) - 1 from public.projects));
  else
    update public.projects set title = v_title, client = v_client, year = v_year, blurb = v_blurb, image = v_image,
      custom_html = case when v_has then v_html else custom_html end, published = p_publish, updated_at = now()
    where id = v_id;
  end if;

  delete from public.project_services where project_id = v_id;
  insert into public.project_services (project_id, service_id) select v_id, unnest(v_services);
  delete from public.project_crew where project_id = v_id;
  insert into public.project_crew (project_id, crew_id) select v_id, unnest(v_people);
  return jsonb_build_object('ok', true, 'project', private.project_json(v_id));
end $$;

revoke all on function private.product_json(text), private.project_json(text) from public, anon, authenticated;
revoke all on function public.crew_save_product(text, text, jsonb, boolean), public.crew_save_project(text, text, jsonb, boolean) from public;
grant execute on function public.crew_save_product(text, text, jsonb, boolean), public.crew_save_project(text, text, jsonb, boolean) to anon, authenticated;

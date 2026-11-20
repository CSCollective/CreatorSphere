-- Listings: up to 12 photos/videos (max 4 videos, 50 MB each).
-- Files in the bucket are now jpg, mp4 or webm; the ticket picks the extension.

update storage.buckets set file_size_limit = 52428800,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','video/mp4','video/webm']
where id = 'media';

drop function if exists public.crew_upload_ticket(text, text);
drop function if exists public.crew_upload_ticket(text, text, text);
create function public.crew_upload_ticket(p_token text, p_kind text, p_ext text default 'jpg') returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_crew uuid := private.crew_from_token(p_token); v_path text;
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  if p_kind is null or p_kind not in ('crew', 'product', 'project') then return private.fail('invalid', 'Unknown upload type.'); end if;
  if p_ext is null or p_ext not in ('jpg', 'mp4', 'webm') or (p_ext <> 'jpg' and p_kind <> 'product') then return private.fail('invalid', 'Unsupported file type.'); end if;
  delete from private.upload_tickets where expires_at < now();
  if (select count(*) from private.upload_tickets where crew_id = v_crew) >= 10 then
    return private.fail('invalid', 'Too many uploads at once. Give it a minute.');
  end if;
  v_path := p_kind || '/' || encode(extensions.gen_random_bytes(12), 'hex') || '.' || p_ext;
  insert into private.upload_tickets (path, crew_id, kind, expires_at) values (v_path, v_crew, p_kind, now() + interval '5 minutes');
  return jsonb_build_object('ok', true, 'path', v_path);
end $$;
revoke all on function public.crew_upload_ticket(text, text, text) from public;
grant execute on function public.crew_upload_ticket(text, text, text) to anon, authenticated;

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
  v_amount numeric; v_specs jsonb; v_images text[]; v_makers uuid[];
begin
  if v_crew is null then return private.fail('session', 'Your session has ended. Log in again.'); end if;
  p_publish := coalesce(p_publish, false);

  if char_length(v_name) not between 1 and 60 then return private.fail('invalid', 'Give the listing a name (60 characters max).'); end if;
  if v_cat is not null and v_cat not in ('print','build','soft','music','photo') then return private.fail('invalid', 'Pick a category.'); end if;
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
    insert into public.products (id, cat, name, price_amount, price_from, digital, blurb, description, specs, images, published, sort)
    values (v_id, v_cat, v_name, v_amount, v_from, v_digital, v_blurb, v_desc, v_specs, v_images, p_publish,
            (select coalesce(max(sort), 0) + 1 from public.products));
  else
    update public.products set cat = v_cat, name = v_name, price_amount = v_amount, price_from = v_from, digital = v_digital,
      blurb = v_blurb, description = v_desc, specs = v_specs, images = v_images, published = p_publish, updated_at = now()
    where id = v_id;
  end if;

  delete from public.product_makers where product_id = v_id;
  insert into public.product_makers (product_id, crew_id) select v_id, unnest(v_makers);
  return jsonb_build_object('ok', true, 'product', private.product_json(v_id));
end $$;

revoke all on function public.crew_save_product(text, text, jsonb, boolean) from public; 
grant execute on function public.crew_save_product(text, text, jsonb, boolean) to anon, authenticated;

-- Removes the 200 KB cap on custom pages (0008) so pages can embed full-resolution images.
alter table public.products drop constraint products_custom_html_size;
alter table public.projects drop constraint projects_custom_html_size;

-- Strip the size check out of the two save functions without re-pasting their bodies.
do $$
declare f oid; d text;
begin
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('crew_save_product', 'crew_save_project') loop
    d := regexp_replace(pg_get_functiondef(f), '[ \t]*if v_html is not null and octet_length\(v_html\) > 204800 then return private\.fail\(''invalid'', ''Custom page is too big \(200 KB max\)\.''\); end if;', '', 'g');
    if d = pg_get_functiondef(f) then raise exception 'size check not found in function %', f::regproc; end if;
    execute d;
  end loop;
end $$;

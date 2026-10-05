-- Move the remaining hardcoded store/service copy into the database:
--   * each service team's description and four specialities
--   * each crew member's capability tags per service
--   * the store categories (so new ones, like "Services", need no code change)

alter table public.services
  add column blurb text   not null default '',
  add column subs  text[] not null default '{}';

update public.services s set blurb = v.blurb, subs = v.subs
from (values
  ('web',   'Product design and build for apps and sites — from first wireframe to shipped code.', array['UX / UI','Brand systems','Front-end','Prototyping']),
  ('elec',  'Custom PCBs, embedded firmware and hardware prototypes that actually survive the real world.', array['PCB design','Firmware','IoT','Prototyping']),
  ('cad',   'Precision 3D modelling, enclosures and parts ready for print, mill or mould.', array['Mechanical','Enclosures','3D print','Renders']),
  ('photo', 'Product, portrait and event photography with studio lighting or on location.', array['Product','Portrait','Events','Retouching']),
  ('audio', 'We build audio equipment and produce the sound that runs through it.', array['Amps & pedals','Mixing','Mastering','Sound design']),
  ('eng',   'Complete systems, engineered end to end — hardware, firmware and software designed to work as one.', array['Embedded systems','Firmware & software','Integration','Test & validation']),
  ('mkt',   'Launch campaigns, social and brand strategy that get the things we build in front of people.', array['Campaigns','Social','Brand strategy','Content'])
) as v(id, blurb, subs)
where s.id = v.id;

alter table public.crew_services add column capabilities text[] not null default '{}';

create table public.product_categories (
  id    text primary key,
  label text not null,
  hue   int  not null,
  cta   text not null,
  sort  int  not null default 0
);
insert into public.product_categories (id, label, hue, cta, sort) values
  ('print',   '3D printed',     150, 'Add to cart', 1),
  ('build',   'Built to order',  95, 'Order build', 2),
  ('soft',    'Software',        25, 'Download',    3),
  ('music',   'Music',          285, 'Buy',         4),
  ('photo',   'Photography',    210, 'Add to cart', 5),
  ('service', 'Services',        55, 'Book',        6);

alter table public.product_categories enable row level security;
create policy "public read" on public.product_categories for select to anon, authenticated using (true);

alter table public.products drop constraint if exists products_cat_check;
alter table public.products add constraint products_cat_fkey foreign key (cat) references public.product_categories (id);

-- crew_save_product validated the category against a fixed list; point it at the table instead.
do $$
declare d text;
begin
  select pg_get_functiondef('public.crew_save_product(text,text,jsonb,boolean)'::regprocedure) into d;
  if position($q$v_cat not in ('print','build','soft','music','photo')$q$ in d) = 0 then
    raise exception 'crew_save_product: category check not found';
  end if;
  d := replace(d, $q$v_cat not in ('print','build','soft','music','photo')$q$,
                  $q$not exists (select 1 from public.product_categories pc where pc.id = v_cat)$q$);
  execute d;
end $$;

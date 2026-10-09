-- Services are now fully described in the database (short name, colour and
-- header image as well as the copy), so the site builds its service list from
-- this table and a new service needs no code change.

alter table public.services
  add column short       text not null default '',
  add column hue         int  not null default 0,
  add column image       text not null default '',
  add column credit      text not null default '',
  add column credit_href text not null default '';

update public.services s set short = v.short, hue = v.hue, image = v.image, credit = v.credit, credit_href = v.href
from (values
  ('web', 'Web', 25, 'https://images.unsplash.com/photo-1600132806608-231446b2e7af?auto=format&fit=crop&w=1600&q=70', 'Photo by Compagnons on Unsplash', 'https://unsplash.com/@sigmund'),
  ('elec', 'Circuits', 95, 'https://images.unsplash.com/photo-1631376178637-392efc9e356b?auto=format&fit=crop&w=1600&q=70', 'Photo by Vishnu Mohanan on Unsplash', 'https://unsplash.com/@vishnumaiea'),
  ('cad', 'CAD', 150, 'https://images.unsplash.com/photo-1581092580497-e0d23cbdf1dc?auto=format&fit=crop&w=1600&q=70', 'Photo by ThisisEngineering on Unsplash', 'https://unsplash.com/@thisisengineering'),
  ('photo', 'Photo', 210, 'https://images.unsplash.com/photo-1471341971476-ae15ff5dd4ea?auto=format&fit=crop&w=1600&q=70', 'Photo by Alexander Dummer on Unsplash', 'https://unsplash.com/@4dgraphic'),
  ('audio', 'Audio', 285, 'https://images.unsplash.com/32/6Icr9fARMmTjTHqTzK8z_DSC_0123.jpg?auto=format&fit=crop&w=1600&q=70', 'Photo by Drew Patrick Miller on Unsplash', 'https://unsplash.com/@drewpatrickmiller'),
  ('eng', 'Engineering', 340, 'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&w=1600&q=70', 'Photo by Taylor Vick on Unsplash', 'https://unsplash.com/@tvick'),
  ('mkt', 'Marketing', 55, 'https://images.unsplash.com/photo-1533750349088-cd871a92f312?auto=format&fit=crop&w=1600&q=70', 'Photo on Unsplash', 'https://unsplash.com')
) as v(id, short, hue, image, credit, href)
where s.id = v.id;

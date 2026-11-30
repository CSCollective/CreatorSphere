-- Initial site content, copied from the data that was hardcoded in
-- "Creator Sphere.dc.html". Safe to re-run: existing rows are left alone.

insert into public.services (id, name, sort) values
  ('web',   'App & Web Design', 1),
  ('elec',  'Electronics', 2),
  ('cad',   'CAD', 3),
  ('photo', 'Photography', 4),
  ('audio', 'Audio Gear & Production', 5),
  ('eng',   'Systems Engineering', 6),
  ('mkt',   'Marketing', 7)
on conflict do nothing;

insert into public.crew (name, status, bio, photo_url, sort) values
  ('Lukas',    'Cola break',        'Designer-engineer working across web, CAD, audio and systems. Runs on cola and deadlines.', 'assets/crew/lukas.png', 1),
  ('Josh',     'Doomscrolling',     'Independent product designer and CAD modeller — makes sure the parts fit and the pixels line up.', 'assets/crew/josh.png', 2),
  ('Sam',      'Jamming',           'Session guitarist and audio engineer, bringing a musician''s ear to every project.', 'assets/crew/sam.png', 3),
  ('Kylian',   'Soldering',         'Experienced electronics engineer — PCBs, firmware and anything that needs a soldering iron.', 'assets/crew/kylian.png', 4),
  ('Hotshark', 'Shooting everyone', 'Photographer shooting product, portrait and events, in the studio or on location.', 'assets/crew/hotshark.png', 5),
  ('Alex',     'Sax solo',          'Independent producer and saxophonist who records, mixes and masters.', 'assets/crew/alex.png', 6),
  ('Xodosu',   'Nets practice',     'App and web developer who ships fast and debugs faster.', 'assets/crew/xodosu.png', 7),
  ('Squidz',   'Side quest in progress...', 'Marketing specialist helping businesses make sure their public image reflects the quality and value of what they offer.', 'assets/crew/sams.png', 8)
on conflict do nothing;

insert into public.crew_services (crew_id, service_id)
select c.id, v.service_id
from (values
  ('Lukas','web'), ('Josh','web'), ('Xodosu','web'),
  ('Kylian','elec'),
  ('Lukas','cad'), ('Josh','cad'),
  ('Hotshark','photo'),
  ('Alex','audio'), ('Sam','audio'), ('Lukas','audio'),
  ('Lukas','eng'), ('Kylian','eng'), ('Josh','eng'),
  ('Squidz','mkt')
) as v(crew_name, service_id)
join public.crew c on c.name = v.crew_name
on conflict do nothing;

insert into public.products (id, cat, name, price_amount, price_from, digital, blurb, published, sort) values
  ('guitar', 'build', 'Sphere S-1 Guitar', 1450, true, false, 'Custom electric built to your spec — body, pickups and wiring chosen with you, hand-built and set up.', true, 1),
  ('fx', 'build', 'Custom Guitar FX', 120, true, false, 'Send us a circuit or describe the sound you''re chasing — we''ll design, build and box the pedal to make it real.', true, 2),
  ('amp', 'build', 'Stereo Speaker Amplifier', 450, true, false, 'Hand-built stereo power amp for bookshelf and studio speakers, finished in your choice of enclosure.', true, 3),
  ('keys', 'build', 'Bathtub Keyboard', 220, true, false, 'Custom mechanical keyboard with a deep tub-style case — layout, switches and finish built to your spec.', true, 4),
  ('clock', 'build', 'Chess Clock', 95, true, false, 'Tournament-ready digital chess clock with a printed case, tactile buttons and custom time controls.', true, 5),
  ('beat', 'soft', 'Beatmaker', 4.99, false, true, 'Pocket beat-making app — pads, sequencer and a sample library recorded in-house.', true, 6),
  ('riser', 'print', 'Pedal Riser', 28, false, false, 'Modular printed riser that lifts your back row of pedals. Snaps together, no screws.', true, 7),
  ('stand', 'print', 'Headphone Stand', 24, false, false, 'Parametric stand printed in recycled PETG, sized to your headphones.', true, 8),
  ('sessions', 'music', 'Sphere Sessions Vol. 1', 8, false, true, 'Six live-recorded tracks from the studio — guitar, sax and whatever else was lying around.', true, 9),
  ('vinyl', 'music', 'Sessions on Vinyl', 24, false, false, 'Vol. 1 pressed to 12" with a printed sleeve. Limited run.', true, 10),
  ('drums', 'music', 'Tape Drums Sample Pack', 15, false, true, '200 drum one-shots and loops, recorded through a cassette deck for extra grit.', true, 11),
  ('prints', 'photo', 'Makers Print Series', 35, false, false, 'A3 giclée prints from the workshop portrait series, signed and numbered.', true, 12),
  ('zine', 'photo', 'After Hours Zine', 14, false, false, '40-page photo zine of late nights, gigs and builds in progress.', true, 13),
  ('presets', 'photo', 'Studio Preset Pack', 18, false, true, 'Twelve Lightroom presets — the same grades used on our product shoots.', true, 14),
  ('clips', 'print', 'Cable Tamer Clips', 12, false, false, 'Set of ten desk-edge clips that keep leads where you left them.', true, 15),
  ('brackets', 'print', 'Numberplate Shelf Brackets', 18, false, false, 'Pair of printed wall brackets that turn an old numberplate into a floating shelf. Screws included.', true, 16),
  ('skate', 'print', 'Skateboard Wall Hangers', 16, false, false, 'Pair of low-profile printed hooks that display your deck flat on the wall. Fits most board widths.', true, 17)
on conflict do nothing;

insert into public.product_makers (product_id, crew_id)
select v.product_id, c.id
from (values
  ('guitar','Lukas'), ('fx','Kylian'), ('amp','Kylian'), ('keys','Kylian'), ('clock','Kylian'),
  ('beat','Josh'), ('riser','Lukas'), ('stand','Josh'),
  ('sessions','Sam'), ('sessions','Alex'),
  ('vinyl','Sam'), ('vinyl','Alex'), ('vinyl','Lukas'),
  ('drums','Alex'), ('prints','Hotshark'), ('zine','Hotshark'), ('presets','Hotshark'),
  ('clips','Josh'), ('brackets','Lukas'), ('skate','Lukas')
) as v(product_id, crew_name)
join public.crew c on c.name = v.crew_name
on conflict do nothing;

-- Previous work. Each project shows under every category it is tagged with.
insert into public.projects (id, title, client, year, blurb, published, sort) values
  ('w1', 'Loop Transit App', 'Loop Mobility', '2026', 'Real-time transit app with live vehicle tracking and a hardware beacon network.', true, 1),
  ('w2', 'Halftone Records Store', 'Halftone Records', '2025', 'E-commerce site for a vinyl label, with artwork and audio previews shot in-house.', true, 2),
  ('w3', 'Rigger Dashboard', 'Northbeam Events', '2025', 'Load-monitoring dashboard for stage rigging, fed by custom sensors.', true, 3),
  ('e1', 'Pulse Wearable', 'Pulse Labs', '2026', 'Low-power biometric band — PCB, firmware and a machined housing.', true, 4),
  ('e2', 'Fuzz 76 Pedal', 'In-house', '2025', 'Boutique fuzz pedal: circuit, enclosure and launch shoot.', true, 5),
  ('e3', 'Greenhouse Sensor Mesh', 'Verdant Co.', '2024', 'Wireless sensor grid across a 2-acre site with a web control panel.', true, 6),
  ('c1', 'Modular Speaker Cab', 'Oxide Audio', '2026', 'Parametric cabinet system with tuned ports and flat-pack assembly.', true, 7),
  ('c2', 'Drone Camera Gimbal', 'Skyline Film', '2025', 'Lightweight 3-axis gimbal, printed and field-tested on shoots.', true, 8),
  ('c3', 'Test Rig Fixtures', 'Pulse Labs', '2024', 'Pogo-pin test fixtures and jigs for a production line, modelled to machining spec.', true, 9),
  ('p1', 'Fuzz 76 Launch', 'In-house', '2025', 'Studio product series and lifestyle set for our pedal release.', true, 10),
  ('p2', 'Makers Portrait Series', 'Forge Magazine', '2025', 'Twelve portraits of fabricators in their workshops.', true, 11),
  ('p3', 'Build Diary', 'Northbeam Events', '2024', 'Six-month documentary shoot of a control-system build, plus a microsite.', true, 12),
  ('a1', 'Stereo Speaker Amplifier', 'In-house', '2026', 'Hand-built stereo power amp — schematic to enclosure to listening tests.', true, 13),
  ('a2', 'Night Signals EP', 'Mira Kade', '2025', 'Production, mix and master for a five-track electronic EP.', true, 14),
  ('a3', 'Echo Room Installation', 'Tide Gallery', '2024', 'Spatial audio room with 32 custom speakers, networked DSP and a control app.', true, 15),
  ('g1', 'Stage Control System', 'Northbeam Events', '2026', 'Custom lighting and effects controller — hardware, firmware and a live operator app.', true, 16),
  ('g2', 'Fleet Telemetry Platform', 'Loop Mobility', '2025', 'Vehicle trackers, OTA firmware and a cloud backend feeding a real-time dashboard.', true, 17),
  ('g3', 'Automated Test Station', 'Pulse Labs', '2024', 'End-of-line test rig with custom fixtures, test firmware and reporting software.', true, 18),
  ('m1', 'Fuzz 76 Launch Campaign', 'In-house', '2025', 'Teaser drops, creator seeding and a launch-day push for our pedal.', true, 19),
  ('m2', 'Loop Rollout', 'Loop Mobility', '2026', 'City-by-city app launch with street posters and paid social.', true, 20),
  ('m3', 'Northbeam Season Tour', 'Northbeam Events', '2026', 'Ticketing campaign and on-site content for a festival season.', true, 21)
on conflict do nothing;

insert into public.project_services (project_id, service_id) values
  ('w1','web'), ('w1','elec'), ('w2','web'), ('w2','photo'), ('w2','audio'), ('w3','web'),
  ('w3','elec'), ('w3','eng'), ('e1','elec'), ('e1','cad'), ('e1','web'), ('e2','elec'),
  ('e2','audio'), ('e2','cad'), ('e2','photo'), ('e3','elec'), ('e3','web'), ('e3','eng'),
  ('c1','cad'), ('c1','audio'), ('c2','cad'), ('c2','elec'), ('c2','photo'), ('c3','cad'),
  ('c3','eng'), ('c3','elec'), ('p1','photo'), ('p1','audio'), ('p1','mkt'), ('p2','photo'),
  ('p3','photo'), ('p3','eng'), ('p3','web'), ('a1','audio'), ('a1','elec'), ('a1','cad'),
  ('a2','audio'), ('a3','audio'), ('a3','eng'), ('a3','elec'), ('g1','eng'), ('g1','elec'),
  ('g1','web'), ('g2','eng'), ('g2','elec'), ('g2','web'), ('g2','cad'), ('g3','eng'),
  ('g3','elec'), ('g3','cad'), ('m1','mkt'), ('m1','photo'), ('m1','audio'), ('m2','mkt'),
  ('m2','web'), ('m3','mkt'), ('m3','eng'), ('m3','photo')
on conflict do nothing;

-- Placeholder credits: everyone in a tagged service team, so each project has
-- someone who can edit it from the portal. The crew should correct these.
insert into public.project_crew (project_id, crew_id)
select distinct ps.project_id, cs.crew_id
from public.project_services ps join public.crew_services cs on cs.service_id = ps.service_id
where not exists (select 1 from public.project_crew pc where pc.project_id = ps.project_id)
on conflict do nothing;

-- Squidz's crew brief (October 2026).
update public.crew_services cs set capabilities = array['Marketing strategy','Websites & SEO','Branding','Email marketing','Sales materials','B2B marketing']
from public.crew c where c.id = cs.crew_id and c.name = 'Squidz' and cs.service_id = 'mkt';

update public.services set
  blurb = 'Practical, results-focused marketing — combining strategy, websites, SEO, email, content and sales materials to help businesses grow.',
  subs = array['Marketing strategy','Websites & SEO','Email marketing','Sales materials']
where id = 'mkt';

insert into public.projects (id, title, client, year, blurb, published, sort) values
  ('vagabond-gym-website', 'Vagabond Gym Website', 'Vagabond Gym', '2025', 'Built Vagabond''s digital presence from launch, quickly reaching #1 in search rankings and converting searches into new members.', true, -1),
  ('cbc-sales-materials', 'CBC Sales Materials', 'Chris Burrows Consulting', '2024', 'Built CBC''s website and sales materials, including presentations used in successful 6-figure US Department of Energy consultancy pitches.', true, 0)
on conflict do nothing;
insert into public.project_services (project_id, service_id) values ('vagabond-gym-website','mkt'), ('cbc-sales-materials','mkt') on conflict do nothing;
insert into public.project_crew (project_id, crew_id)
select v.id, c.id from (values ('vagabond-gym-website'), ('cbc-sales-materials')) v(id), public.crew c where c.name = 'Squidz' on conflict do nothing;

insert into public.products (id, cat, name, price_amount, price_from, digital, blurb, published, sort) values
  ('marketing-health-check', 'service', 'Marketing Health Check', 295, false, true,
   'A practical review of your marketing, identifying what''s working, what isn''t, and where the biggest opportunities lie.', true, 18)
on conflict do nothing;
insert into public.product_makers (product_id, crew_id) select 'marketing-health-check', id from public.crew where name = 'Squidz' on conflict do nothing;

-- Olly joins (October 2026), bringing a new Video service.
insert into public.services (id, name, short, hue, blurb, subs, image, sort) values
  ('video', 'Video', 'Video', 180, 'Creating video projects from the initial idea through to the final edit.',
   array['Live broadcast','Documentary','Music & events','Outdoors & adventure'],
   'https://emhtpgfgmtbmscwvpzqq.supabase.co/storage/v1/object/public/media/service/aef9f6d971e192e147a3451d.jpg', 8)
on conflict do nothing;

insert into public.crew (name, status, bio, photo_url, sort) values
  ('Olly', 'Looking for adventure', 'Camera operator across sports, music and events, providing still and moving imagery and post-production.',
   'https://emhtpgfgmtbmscwvpzqq.supabase.co/storage/v1/object/public/media/crew/4f25012fafc084313f6fdbf3.jpg', 9)
on conflict do nothing;

insert into public.crew_services (crew_id, service_id, capabilities)
select c.id, v.service_id, v.caps from public.crew c,
  (values ('photo', array['Events','Landscapes','Wildlife']), ('video', array['Live','Factual','Scripted'])) v(service_id, caps)
where c.name = 'Olly' on conflict do nothing;

insert into public.projects (id, title, client, year, blurb, image, published, sort) values
  ('silverstone-f1-fan-zone', 'Silverstone F1 Fan Zone', '', '2026', 'Building video walls and operating cameras across the British GP at the fan zone music stage.', null, true, -4),
  ('goodwood', 'Goodwood', '', '2026', 'Capturing content for social media platforms as part of Goodwood''s in-house production team across the Members'' Meeting, Festival of Speed and Revival.', null, true, -3),
  ('queen-of-the-alps', 'Queen of the Alps', '', '2026', 'Shooting producer making a documentary on a unique tradition of Swiss fighting cows.',
   'https://emhtpgfgmtbmscwvpzqq.supabase.co/storage/v1/object/public/media/project/5da5d1711aa40e247621d22f.jpg', true, -2)
on conflict do nothing;
insert into public.project_services (project_id, service_id) values ('silverstone-f1-fan-zone','video'), ('goodwood','video'), ('queen-of-the-alps','video') on conflict do nothing;
insert into public.project_crew (project_id, crew_id)
select v.id, c.id from (values ('silverstone-f1-fan-zone'), ('goodwood'), ('queen-of-the-alps')) v(id), public.crew c where c.name = 'Olly' on conflict do nothing;

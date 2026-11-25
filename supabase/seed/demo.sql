-- Demo church. EVERYTHING HERE IS FAKE: no real Providence people, ever.
-- Emails use example.com and phones use the reserved 555-01xx range.
-- Sign-ins (memberships.user_id) stay null until someone links a test account; see supabase/README.md.
-- The ids match mcp-server/src/store/seed.ts, so the mock board and this seed describe one church.

insert into twohats.churches (id, name, slug) values
  ('00000000-0000-4000-8000-000000000001', 'Grace Fellowship (sample)', 'grace-fellowship-sample');

insert into twohats.people (id, church_id, first_name, last_name, phone, email) values
  ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000001', 'Sam', 'Whitfield', '+19135550100', 'sam@example.com'),
  ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001', 'Dave', 'Turner', '+19135550101', 'dave@example.com'),
  ('00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000001', 'Mike', 'Alvarez', '+19135550102', 'mike@example.com'),
  ('00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000001', 'Ben', 'Okafor', '+19135550103', 'ben@example.com'),
  ('00000000-0000-4000-8000-000000000014', '00000000-0000-4000-8000-000000000001', 'Tom', 'Reyes', '+19135550104', 'tom@example.com');

insert into twohats.memberships (church_id, person_id, role) values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000010', 'leader'),
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000011', 'member'),
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000012', 'member'),
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000013', 'member'),
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000014', 'member');

insert into twohats.teams (id, church_id, name) values
  ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000001', 'Bivo men'),
  ('00000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000001', 'Setup crew');

insert into twohats.team_members (team_id, person_id) values
  ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000011'),
  ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000012'),
  ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000013'),
  ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000014'),
  ('00000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000011'),
  ('00000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000013');

-- One published item for all the men, one for a team, and two drafts (one with no audience yet).
insert into twohats.items (id, church_id, type, title, body, scripture_ref, due_at, status, ai_generated, created_by, approved_by, approved_at) values
  ('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000001', 'devotional', 'The Lord is my shepherd',
   'Read Psalm 23 slowly before work. Where do you need to be led this week?', 'Psalm 23', now() + interval '1 day', 'published', true,
   '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000010', now() - interval '1 day'),
  ('00000000-0000-4000-8000-000000000031', '00000000-0000-4000-8000-000000000001', 'todo', 'Confirm your Saturday setup shift',
   'Reply if you can''t make it.', null, now() + interval '2 days', 'published', false,
   '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000010', now() - interval '1 day');

insert into twohats.items (id, church_id, type, title, body, scripture_ref, status, ai_generated, source_note, created_by) values
  ('00000000-0000-4000-8000-000000000032', '00000000-0000-4000-8000-000000000001', 'devotional', 'Walking through the valley',
   'A short reflection for the men on fear and God''s nearness at work.', 'Psalm 23:4', 'draft', true, 'Drafted in Claude from sample sermon notes',
   '00000000-0000-4000-8000-000000000010'),
  ('00000000-0000-4000-8000-000000000033', '00000000-0000-4000-8000-000000000001', 'announcement', 'Men''s breakfast moves to 8 AM',
   'Same place, one hour later this Saturday.', null, 'draft', true, null,
   '00000000-0000-4000-8000-000000000010');

insert into twohats.item_targets (item_id, all_members) values
  ('00000000-0000-4000-8000-000000000030', true),
  ('00000000-0000-4000-8000-000000000032', true);
insert into twohats.item_targets (item_id, team_id) values
  ('00000000-0000-4000-8000-000000000031', '00000000-0000-4000-8000-000000000021');

insert into twohats.item_events (church_id, item_id, person_id, kind, at) values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000011', 'seen', now() - interval '20 hours'),
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000011', 'done', now() - interval '19 hours'),
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000013', 'seen', now() - interval '6 hours'),
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000031', '00000000-0000-4000-8000-000000000013', 'done', now() - interval '5 hours');

-- Sample households for the fake men. Facts match the sample household and the sample week already in the app.
insert into twohats.households (id, church_id, name, kids, notes) values
  ('00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000001', 'Turner',
   'Owen, born 2013-03-11. Claire, born 2017-09-02.',
   'Wife Laura. The shop is short a man through the end of the year.'),
  ('00000000-0000-4000-8000-000000000041', '00000000-0000-4000-8000-000000000001', 'Okafor',
   null,
   'Grace. The sample week marks twenty years of marriage.');

update twohats.people set
  household_id = '00000000-0000-4000-8000-000000000040',
  last_contact = date '2026-10-15',
  prayer_need = 'Steady joy in his work.'
where id = '00000000-0000-4000-8000-000000000011';

update twohats.people set
  household_id = '00000000-0000-4000-8000-000000000041',
  prayer_need = 'Strength as he prepares to preach.'
where id = '00000000-0000-4000-8000-000000000013';

-- Links the fake 555 numbers already on twohats.people. No new numbers.
insert into twohats.agent_callers (church_id, phone, person_id, email)
select p.church_id, p.phone, p.id, p.email
from twohats.people p
where p.phone is not null;

-- Made-up longer message for the sample board. Not a real man, and not a real meeting.
insert into twohats.inbox_items (church_id, person_id, item_type, kind, summary, body, extracted_text, status, created_at) values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000011', 'voice', 'debrief', 'Meeting debrief',
   'After the Saturday setup meeting we decided to move the work day to the 12th, and Tom will bring the coffee.',
   'After the Saturday setup meeting we decided to move the work day to the 12th, and Tom will bring the coffee.',
   'kept', now() - interval '2 hours'),
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000012', 'voice', 'other', 'Longer message',
   null, null, 'kept', now() - interval '1 hours');


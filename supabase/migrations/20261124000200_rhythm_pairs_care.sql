-- Round 2 of the home base: brother pairs (one brother per man, set by the pastor) and a tiny
-- shepherding log ("who did I care for this week"): a first name or initials, an optional short note.
-- Service role only, like the rest of the home base.

alter table twohats.team_profiles add column brother_id uuid;
alter table twohats.team_profiles
  add constraint team_profiles_brother_fk foreign key (church_id, brother_id) references twohats.people (church_id, id) on delete set null (brother_id);
alter table twohats.team_profiles add constraint team_profiles_brother_not_self check (brother_id is null or brother_id <> person_id);

create table twohats.care_log (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  person_id uuid not null,
  -- A first name or initials only. Never a full name, phone or address.
  who text not null check (char_length(who) between 1 and 24),
  note text check (char_length(note) <= 280),
  day date not null,
  created_at timestamptz not null default now(),
  foreign key (church_id, person_id) references twohats.people (church_id, id) on delete cascade
);
create index care_log_by_man on twohats.care_log (church_id, person_id, day);

alter table twohats.care_log enable row level security;
revoke all on twohats.care_log from anon, authenticated;
grant select, insert, update, delete on twohats.care_log to service_role;

-- Almost Analog agent. Phone numbers are inserted out of band, never in this file.
-- pin_hash, when set, is pbkdf2-sha256$iterations$salt$hash (see call/src/agent/pin.ts).

create table twohats.households (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  name text not null,
  anniversary date,
  kids text,
  notes text,
  created_at timestamptz not null default now(),
  unique (church_id, id)
);

alter table twohats.people
  add column household_id uuid,
  add column birthday date,
  add column last_contact date,
  add column next_follow_up date,
  add column prayer_need text;

alter table twohats.people
  add constraint people_household_fk
  foreign key (church_id, household_id)
  references twohats.households (church_id, id)
  on delete set null;

create index people_household_idx on twohats.people (household_id);

-- Allowlist for the voice agent. service_role only: it holds phone numbers and PIN hashes.
create table twohats.agent_callers (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  phone text not null,
  person_id uuid,
  email text,
  pin_hash text,
  created_at timestamptz not null default now(),
  unique (phone),
  foreign key (church_id, person_id) references twohats.people (church_id, id) on delete cascade
);

alter table twohats.households enable row level security;
alter table twohats.agent_callers enable row level security;

create policy households_leader on twohats.households for all to authenticated
  using (church_id = twohats.my_church() and twohats.is_leader())
  with check (church_id = twohats.my_church() and twohats.is_leader());

grant select, insert, update, delete on twohats.households to authenticated, service_role;

revoke all on twohats.agent_callers from authenticated, anon, public;
grant select, insert, update, delete on twohats.agent_callers to service_role;

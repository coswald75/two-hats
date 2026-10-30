-- Two Hats in its own schema inside the shared ChurchRag project.
create schema if not exists twohats;
grant usage on schema twohats to authenticated, service_role;

-- Two Hats schema (MCP-App-Spec §4). Every tenant table carries church_id.
-- Composite foreign keys on (church_id, ...) make cross-church references impossible,
-- even for the service role the Worker uses.

create table twohats.churches (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text unique not null,
  timezone text not null default 'America/Chicago',
  created_at timestamptz not null default now()
);

create table twohats.people (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  first_name text,
  last_name text,
  phone text,
  email text,
  photo_url text,
  source text not null default 'manual' check (source in ('manual', 'pco', 'csv', 'sheet')),
  external_id text,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  unique (church_id, source, external_id),
  unique (church_id, id)
);

create table twohats.teams (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  name text not null,
  unique (church_id, id)
);

create table twohats.team_members (
  team_id uuid not null references twohats.teams on delete cascade,
  person_id uuid not null references twohats.people on delete cascade,
  primary key (team_id, person_id)
);

create table twohats.memberships (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  person_id uuid not null,
  user_id uuid references auth.users on delete set null,
  role text not null check (role in ('leader', 'member')),
  unique (church_id, person_id),
  -- my_church() assumes one church per sign-in.
  unique (user_id),
  foreign key (church_id, person_id) references twohats.people (church_id, id) on delete cascade
);

create table twohats.episodes (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  title text,
  blocks jsonb,
  script text,
  voice_ids text[],
  audio_path text,
  duration_s int,
  status text not null default 'draft' check (status in ('draft', 'rendering', 'ready', 'failed', 'published')),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (church_id, id),
  foreign key (church_id, created_by) references twohats.people (church_id, id)
);

create table twohats.items (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  type text not null check (type in ('assignment', 'todo', 'devotional', 'podcast', 'announcement')),
  title text not null,
  body text,
  scripture_ref text,
  media_url text,
  episode_id uuid,
  due_at timestamptz,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived', 'discarded')),
  ai_generated boolean not null default true,
  source_note text, -- e.g. "drafted in Claude from Notion page X"
  created_by uuid,
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (church_id, id),
  foreign key (church_id, episode_id) references twohats.episodes (church_id, id),
  foreign key (church_id, created_by) references twohats.people (church_id, id),
  foreign key (church_id, approved_by) references twohats.people (church_id, id)
);

create table twohats.item_targets (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references twohats.items on delete cascade,
  person_id uuid references twohats.people on delete cascade,
  team_id uuid references twohats.teams on delete cascade,
  all_members boolean not null default false,
  -- A row names exactly one audience.
  check (num_nonnulls(person_id, team_id) + all_members::int = 1)
);

create table twohats.item_events (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  item_id uuid not null,
  person_id uuid not null,
  kind text not null check (kind in ('seen', 'done', 'undone', 'reply', 'played')),
  body text,
  at timestamptz not null default now(),
  foreign key (church_id, item_id) references twohats.items (church_id, id) on delete cascade,
  foreign key (church_id, person_id) references twohats.people (church_id, id) on delete cascade
);

-- Final-Build-Plan §4.
create table twohats.call_logs (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  person_id uuid,
  from_phone text,
  channel text not null check (channel in ('call_it_in', 'silver_surfer')),
  recording_path text,
  transcript text,
  summary text,
  status text not null default 'draft' check (status in ('draft', 'approved', 'discarded')),
  shared_with_leaders boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (church_id, person_id) references twohats.people (church_id, id) on delete cascade
);

create table twohats.pastoral_notes (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  person_id uuid not null,
  author_id uuid not null,
  body text not null,
  visibility text not null default 'leaders' check (visibility in ('author', 'leaders')),
  created_at timestamptz not null default now(),
  foreign key (church_id, person_id) references twohats.people (church_id, id) on delete cascade,
  foreign key (church_id, author_id) references twohats.people (church_id, id)
);

create table twohats.imports (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  source text,
  row_count int,
  errors jsonb,
  run_by uuid,
  at timestamptz not null default now(),
  foreign key (church_id, run_by) references twohats.people (church_id, id)
);

create table twohats.audit_log (
  id bigint generated always as identity primary key,
  church_id uuid references twohats.churches on delete cascade,
  actor uuid,
  action text not null,
  target text,
  at timestamptz not null default now()
);

create index on twohats.items (church_id, status);
create index on twohats.item_targets (item_id);
create index on twohats.item_targets (person_id);
create index on twohats.item_targets (team_id);
create index on twohats.item_events (church_id, item_id);
create index on twohats.item_events (person_id);
create index on twohats.memberships (person_id);
create index on twohats.team_members (person_id);

-- Expands item_targets to one row per person. Runs with the caller's rights, so RLS on the
-- underlying tables still applies when a client reads it directly.
create view twohats.v_item_people with (security_invoker = true) as
  select t.item_id, t.person_id
    from twohats.item_targets t
   where t.person_id is not null
  union
  select t.item_id, tm.person_id
    from twohats.item_targets t
    join twohats.team_members tm on tm.team_id = t.team_id
  union
  select t.item_id, m.person_id
    from twohats.item_targets t
    join twohats.items i on i.id = t.item_id
    join twohats.memberships m on m.church_id = i.church_id and m.role = 'member'
   where t.all_members;

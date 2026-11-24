-- The men's home base: roles and last visit, the brotherhood wall, and each man's study marks.
-- Service role only, like bot_settings: the web Worker reads and writes for the signed-in man's church,
-- and every row carries church_id with composite keys, so nothing can point across churches.

create table twohats.team_profiles (
  church_id uuid not null references twohats.churches on delete cascade,
  person_id uuid not null,
  role_title text check (char_length(role_title) <= 80),
  path_week int check (path_week between 1 and 104),
  last_seen_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (church_id, person_id),
  foreign key (church_id, person_id) references twohats.people (church_id, id) on delete cascade
);

create table twohats.brotherhood_posts (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references twohats.churches on delete cascade,
  person_id uuid not null,
  kind text not null check (kind in ('cheer', 'prayer', 'win')),
  body text not null check (char_length(body) between 1 and 1000),
  about_person_id uuid,
  -- A prayer request only the pastor sees.
  pastor_only boolean not null default false,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  unique (church_id, id),
  foreign key (church_id, person_id) references twohats.people (church_id, id) on delete cascade,
  foreign key (church_id, about_person_id) references twohats.people (church_id, id) on delete cascade
);
create index brotherhood_posts_church_created on twohats.brotherhood_posts (church_id, created_at desc);

create table twohats.brotherhood_prayers (
  church_id uuid not null references twohats.churches on delete cascade,
  post_id uuid not null,
  person_id uuid not null,
  at timestamptz not null default now(),
  primary key (post_id, person_id),
  foreign key (church_id, post_id) references twohats.brotherhood_posts (church_id, id) on delete cascade,
  foreign key (church_id, person_id) references twohats.people (church_id, id) on delete cascade
);

-- week:6 done, locus:A-01 known/again, answer:6 a practice answer (shared with the pastor or not).
create table twohats.study_marks (
  church_id uuid not null references twohats.churches on delete cascade,
  person_id uuid not null,
  key text not null check (key ~ '^[a-z]+:[A-Za-z0-9-]{1,20}$'),
  status text not null check (status in ('done', 'known', 'again', 'answer')),
  body text check (char_length(body) <= 6000),
  shared boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (church_id, person_id, key),
  foreign key (church_id, person_id) references twohats.people (church_id, id) on delete cascade
);

alter table twohats.team_profiles enable row level security;
alter table twohats.brotherhood_posts enable row level security;
alter table twohats.brotherhood_prayers enable row level security;
alter table twohats.study_marks enable row level security;

revoke all on twohats.team_profiles, twohats.brotherhood_posts, twohats.brotherhood_prayers, twohats.study_marks from anon, authenticated;
grant select, insert, update, delete on twohats.team_profiles, twohats.brotherhood_posts, twohats.brotherhood_prayers, twohats.study_marks to service_role;

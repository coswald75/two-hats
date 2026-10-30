-- RLS (MCP-App-Spec §4). Leaders get CRUD inside their church; members see only what is theirs.
-- The helpers are security definer so policies can read memberships and targets without recursing.

create function twohats.my_church() returns uuid
  language sql stable security definer set search_path = ''
  as $$ select church_id from twohats.memberships where user_id = auth.uid() $$;

create function twohats.my_person() returns uuid
  language sql stable security definer set search_path = ''
  as $$ select person_id from twohats.memberships where user_id = auth.uid() $$;

create function twohats.is_leader() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from twohats.memberships where user_id = auth.uid() and role = 'leader') $$;

-- True when the caller is in the item's audience and the item is published.
create function twohats.can_see_item(target_item uuid) returns boolean
  language sql stable security definer set search_path = ''
  as $$
    select exists (
      select 1
        from twohats.items i
        join twohats.v_item_people v on v.item_id = i.id
        join twohats.memberships m on m.person_id = v.person_id and m.church_id = i.church_id
       where i.id = target_item and i.status = 'published' and m.user_id = auth.uid()
    )
  $$;

-- True for a leader of the church that owns the row a child table points at.
create function twohats.leads_item(target_item uuid) returns boolean
  language sql stable security definer set search_path = ''
  as $$
    select twohats.is_leader() and exists (
      select 1 from twohats.items where id = target_item and church_id = twohats.my_church()
    )
  $$;

create function twohats.leads_team(target_team uuid) returns boolean
  language sql stable security definer set search_path = ''
  as $$
    select twohats.is_leader() and exists (
      select 1 from twohats.teams where id = target_team and church_id = twohats.my_church()
    )
  $$;

create function twohats.leads_person(target_person uuid) returns boolean
  language sql stable security definer set search_path = ''
  as $$
    select twohats.is_leader() and exists (
      select 1 from twohats.people where id = target_person and church_id = twohats.my_church()
    )
  $$;

revoke execute on all functions in schema twohats from public, anon;
grant execute on all functions in schema twohats to authenticated, service_role;

-- Name and photo of the caller's leaders only. Runs with the owner's rights on purpose: members
-- can't read other people rows directly, and this view exposes no phone or email.
create view twohats.v_directory as
  select p.id, p.church_id, p.first_name, p.last_name, p.photo_url
    from twohats.people p
    join twohats.memberships m on m.person_id = p.id and m.church_id = p.church_id
   where m.role = 'leader' and p.church_id = twohats.my_church();

alter table twohats.churches enable row level security;
alter table twohats.people enable row level security;
alter table twohats.teams enable row level security;
alter table twohats.team_members enable row level security;
alter table twohats.memberships enable row level security;
alter table twohats.episodes enable row level security;
alter table twohats.items enable row level security;
alter table twohats.item_targets enable row level security;
alter table twohats.item_events enable row level security;
alter table twohats.call_logs enable row level security;
alter table twohats.pastoral_notes enable row level security;
alter table twohats.imports enable row level security;
alter table twohats.audit_log enable row level security;

revoke all on all tables in schema twohats from anon, public;
grant select, insert, update, delete on all tables in schema twohats to authenticated, service_role;
grant usage on all sequences in schema twohats to service_role;

-- churches
create policy churches_read on twohats.churches for select to authenticated
  using (id = twohats.my_church());
create policy churches_leader_update on twohats.churches for update to authenticated
  using (id = twohats.my_church() and twohats.is_leader())
  with check (id = twohats.my_church());

-- people
create policy people_leader on twohats.people for all to authenticated
  using (church_id = twohats.my_church() and twohats.is_leader())
  with check (church_id = twohats.my_church() and twohats.is_leader());
create policy people_self on twohats.people for select to authenticated
  using (id = twohats.my_person());

-- teams and team_members: leaders only
create policy teams_leader on twohats.teams for all to authenticated
  using (church_id = twohats.my_church() and twohats.is_leader())
  with check (church_id = twohats.my_church() and twohats.is_leader());
create policy team_members_leader on twohats.team_members for all to authenticated
  using (twohats.leads_team(team_id))
  with check (twohats.leads_team(team_id) and twohats.leads_person(person_id));

-- memberships
create policy memberships_leader on twohats.memberships for all to authenticated
  using (church_id = twohats.my_church() and twohats.is_leader())
  with check (church_id = twohats.my_church() and twohats.is_leader());
create policy memberships_self on twohats.memberships for select to authenticated
  using (user_id = auth.uid());

-- episodes: leaders only (members get audio through signed URLs)
create policy episodes_leader on twohats.episodes for all to authenticated
  using (church_id = twohats.my_church() and twohats.is_leader())
  with check (church_id = twohats.my_church() and twohats.is_leader());

-- items: members never see drafts
create policy items_leader on twohats.items for all to authenticated
  using (church_id = twohats.my_church() and twohats.is_leader())
  with check (church_id = twohats.my_church() and twohats.is_leader());
create policy items_member on twohats.items for select to authenticated
  using (church_id = twohats.my_church() and twohats.can_see_item(id));

-- item_targets: leaders only
create policy item_targets_leader on twohats.item_targets for all to authenticated
  using (twohats.leads_item(item_id))
  with check (
    twohats.leads_item(item_id)
    and (person_id is null or twohats.leads_person(person_id))
    and (team_id is null or twohats.leads_team(team_id))
  );

-- item_events: a man reads and writes only his own rows, on items he can see
create policy item_events_leader on twohats.item_events for all to authenticated
  using (church_id = twohats.my_church() and twohats.is_leader())
  with check (church_id = twohats.my_church() and twohats.is_leader());
create policy item_events_own_read on twohats.item_events for select to authenticated
  using (person_id = twohats.my_person());
create policy item_events_own_insert on twohats.item_events for insert to authenticated
  with check (
    person_id = twohats.my_person()
    and church_id = twohats.my_church()
    and twohats.can_see_item(item_id)
  );

-- call_logs: Final-Build-Plan §6: a man's log reaches leaders only after he approves and shares it
create policy call_logs_own on twohats.call_logs for all to authenticated
  using (person_id = twohats.my_person())
  with check (person_id = twohats.my_person() and church_id = twohats.my_church());
create policy call_logs_leader_read on twohats.call_logs for select to authenticated
  using (
    church_id = twohats.my_church() and twohats.is_leader()
    and status = 'approved' and shared_with_leaders
  );

-- pastoral_notes: leaders only; 'author' notes stay with their author
create policy pastoral_notes_leader on twohats.pastoral_notes for all to authenticated
  using (
    church_id = twohats.my_church() and twohats.is_leader()
    and (visibility = 'leaders' or author_id = twohats.my_person())
  )
  with check (
    church_id = twohats.my_church() and twohats.is_leader()
    and author_id = twohats.my_person()
  );

-- imports: leaders only
create policy imports_leader on twohats.imports for all to authenticated
  using (church_id = twohats.my_church() and twohats.is_leader())
  with check (church_id = twohats.my_church() and twohats.is_leader());

-- audit_log: leaders read; only the service role writes, so the trail can't be edited
create policy audit_log_leader_read on twohats.audit_log for select to authenticated
  using (church_id = twohats.my_church() and twohats.is_leader());
revoke insert, update, delete on twohats.audit_log from authenticated;

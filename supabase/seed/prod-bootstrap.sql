-- Production bootstrap: one church and one leader, no members. This is a TEMPLATE with placeholders.
-- Don't commit real values: paste it into the Supabase SQL editor and fill them in there.
-- First create the leader's sign-in under Authentication → Users → Add user, with the same email.

with church as (
  insert into twohats.churches (name, slug)
  values ('<<CHURCH NAME>>', '<<church-slug>>')
  returning id
), leader as (
  insert into twohats.people (church_id, first_name, last_name, email)
  select id, '<<FIRST>>', '<<LAST>>', '<<LEADER EMAIL>>' from church
  returning id, church_id, email
)
insert into twohats.memberships (church_id, person_id, user_id, role)
select leader.church_id, leader.id, u.id, 'leader'
  from leader
  join auth.users u on u.email = leader.email;

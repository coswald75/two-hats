-- The judge demo line files press-2 messages under this made-up person in Demo Community Church,
-- so they show on the demo Lead tab. Applied 2026-11-26.
insert into twohats.people (id, church_id, first_name, last_name, source, status)
values ('be49e573-0000-4000-8000-0000000000e1', 'be49e573-958e-4d53-a096-f3759b4d611a', 'Demo line', 'caller', 'manual', 'active')
on conflict (id) do nothing;

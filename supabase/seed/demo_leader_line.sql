-- The open demo's Web Bot answers as the signed-in pastor, so the made-up demo leader, Dan Mercer, is on
-- Demo Community Church's call line with his fictional 555 number (the same one the demo line uses).
-- The welcome texts are stamped as sent so nothing is ever texted to it. Applied 2026-11-27.
insert into twohats.agent_callers (church_id, phone, person_id, email, sms_welcome_sent_at)
values ('be49e573-958e-4d53-a096-f3759b4d611a', '+19135550180', 'be49e573-0000-4000-8000-0000000000d1', 'dan@demo.example.com', now())
on conflict (phone) do nothing;

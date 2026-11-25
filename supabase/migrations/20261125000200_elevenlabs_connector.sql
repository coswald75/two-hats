-- ElevenLabs: a per-church API key, sealed like the calendar tokens. The key never
-- goes to the browser. settings holds only the last four characters and the chosen voice.

alter table twohats.connectors drop constraint if exists connectors_provider_check;
alter table twohats.connectors
  add constraint connectors_provider_check
  check (provider in ('google-calendar', 'planning-center', 'elevenlabs'));

alter table twohats.connectors
  add column if not exists settings jsonb not null default '{}'::jsonb;

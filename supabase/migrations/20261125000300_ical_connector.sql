-- Calendar link (iCal): a per-church subscribe URL, sealed like the other connector tokens.
-- The URL (and the token in its path) never goes to the browser. settings holds only the
-- host, a short tail, the main-calendar flag, and refresh metadata.

alter table twohats.connectors drop constraint if exists connectors_provider_check;
alter table twohats.connectors
  add constraint connectors_provider_check
  check (provider in ('google-calendar', 'planning-center', 'elevenlabs', 'ical'));

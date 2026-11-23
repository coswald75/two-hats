-- Church CRM import (Notion) for the Almost Analog agent. Real rows are loaded out of band, never in this repo.
alter table twohats.people add column relationship_note text;

alter table twohats.people drop constraint people_source_check;
alter table twohats.people add constraint people_source_check
  check (source = any (array['manual', 'pco', 'csv', 'sheet', 'notion']));

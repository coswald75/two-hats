-- Connectors: a church's Google Calendar and Planning Center, connected by a leader. The tokens are
-- encrypted by the Worker (AES-GCM, CONNECTOR_KEY) before they get here, and never go to the browser.
-- Service role only.

create table twohats.connectors (
  church_id uuid not null references twohats.churches on delete cascade,
  provider text not null check (provider in ('google-calendar', 'planning-center')),
  account_label text check (char_length(account_label) <= 200),
  token_sealed text not null check (token_sealed like 'v1.%'),
  connected_at timestamptz not null default now(),
  connected_by uuid,
  primary key (church_id, provider)
);

alter table twohats.connectors enable row level security;
revoke all on twohats.connectors from anon, authenticated;
grant select, insert, update, delete on twohats.connectors to service_role;

-- One-time text greeting for a known caller on the Almost Analog line.
-- Null means the three welcome texts have not been sent yet.
alter table twohats.agent_callers
  add column if not exists sms_welcome_sent_at timestamptz;

-- Longer messages left on the call line (press 2). Transcripts stay in inbox_items,
-- which is service_role only. The web worker shows them on the leader Lead tab.
-- Activity counts usage only; it never reads the words.
alter table twohats.inbox_items drop constraint if exists inbox_items_item_type_check;
alter table twohats.inbox_items
  add constraint inbox_items_item_type_check
  check (item_type in ('text', 'media', 'voice'));

-- Realtime for the iPhone This Week list and the board (RLS still filters what each client gets).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table twohats.items, twohats.item_events;
  end if;
end $$;

-- Private audio bucket, foldered by church id. Members get signed URLs from the server only,
-- so they have no policy here.
insert into storage.buckets (id, name, public) values ('twohats-audio', 'twohats-audio', false) on conflict (id) do nothing;

create policy twohats_audio_leader on storage.objects for all to authenticated
  using (
    bucket_id = 'twohats-audio' and twohats.is_leader()
    and (storage.foldername(name))[1] = twohats.my_church()::text
  )
  with check (
    bucket_id = 'twohats-audio' and twohats.is_leader()
    and (storage.foldername(name))[1] = twohats.my_church()::text
  );

-- Realtime for the iPhone This Week list and the board (RLS still filters what each client gets).
alter publication supabase_realtime add table public.items, public.item_events;

-- Private audio bucket, foldered by church id. Members get signed URLs from the server only,
-- so they have no policy here.
insert into storage.buckets (id, name, public) values ('audio', 'audio', false);

create policy audio_leader on storage.objects for all to authenticated
  using (
    bucket_id = 'audio' and public.is_leader()
    and (storage.foldername(name))[1] = public.my_church()::text
  )
  with check (
    bucket_id = 'audio' and public.is_leader()
    and (storage.foldername(name))[1] = public.my_church()::text
  );

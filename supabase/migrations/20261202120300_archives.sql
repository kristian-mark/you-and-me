-- Compressed snapshot kept for 30 days after a pair is dissolved.
-- Storage objects stay until purge_at. Restore reinserts the rows.
-- Safe to run more than once. Does not drop tables or delete rows.

create table if not exists public.app_pair_archives (
  id text primary key,
  pair_id text not null,
  a_user_id text not null,
  b_user_id text not null,
  dissolved_at timestamptz not null,
  purge_at timestamptz not null,
  reason text not null,
  snapshot text not null,
  a_restore_at timestamptz,
  b_restore_at timestamptz,
  restored_at timestamptz,
  purged_at timestamptz,
  constraint app_pair_archives_reason_check check (reason in ('consent', 'auto')),
  constraint app_pair_archives_id_check check (id ~ '^[A-Za-z0-9_-]{1,80}$')
);

create index if not exists app_pair_archives_a_idx
  on public.app_pair_archives (a_user_id, dissolved_at desc);

create index if not exists app_pair_archives_b_idx
  on public.app_pair_archives (b_user_id, dissolved_at desc);

create unique index if not exists app_pair_archives_open_pair_idx
  on public.app_pair_archives (pair_id)
  where restored_at is null and purged_at is null;

do $$
begin
  execute 'alter table public.app_pair_archives enable row level security';
  execute 'alter table public.app_pair_archives force row level security';
  if exists (select 1 from pg_roles where rolname = 'anon')
     and exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all privileges on table public.app_pair_archives from anon, authenticated, public';
  else
    execute 'revoke all privileges on table public.app_pair_archives from public';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update, delete on table public.app_pair_archives to service_role';
  end if;
end $$;

comment on table public.app_pair_archives is
  'Gzip snapshot of a dissolved pair. Purged lazily 30 days later. Both people must restore.';

notify pgrst, 'reload schema';

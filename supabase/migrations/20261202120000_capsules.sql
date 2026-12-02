-- Time capsules for a pair. The body stays in the row, but server functions
-- omit it for the recipient until the open date. The author can always read it.
-- Safe to run more than once. Does not drop tables or delete rows.

create table if not exists public.app_capsules (
  id text primary key,
  pair_id text not null,
  author_user_id text not null,
  title text not null,
  body text not null,
  opens_on date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  constraint app_capsules_title_check check (char_length(title) between 1 and 120),
  constraint app_capsules_body_check check (char_length(body) between 1 and 20000),
  constraint app_capsules_id_check check (id ~ '^[A-Za-z0-9_-]{1,80}$')
);

create index if not exists app_capsules_pair_idx
  on public.app_capsules (pair_id, created_at desc);

do $$
begin
  execute 'alter table public.app_capsules enable row level security';
  execute 'alter table public.app_capsules force row level security';
  if exists (select 1 from pg_roles where rolname = 'anon')
     and exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all privileges on table public.app_capsules from anon, authenticated, public';
  else
    execute 'revoke all privileges on table public.app_capsules from public';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update, delete on table public.app_capsules to service_role';
  end if;
end $$;

comment on table public.app_capsules is
  'Sealed letters. Read and write only through server functions. The recipient does not receive body before opens_on.';

notify pgrst, 'reload schema';

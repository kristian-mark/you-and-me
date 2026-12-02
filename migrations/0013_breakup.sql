-- Two-sided breakup. One pending request per pair. A refusal or a missed
-- 24h deadline is a failed attempt. The third failure dissolves the pair.
-- Notices feed the existing activity bell. Own actions are filtered in the app.
-- Safe to run more than once. Does not drop tables or delete rows.

create table if not exists public.app_breakup_requests (
  id text primary key,
  pair_id text not null,
  requester_id text not null,
  status text not null,
  attempt integer not null,
  created_at timestamptz not null,
  deadline_at timestamptz not null,
  resolved_at timestamptz,
  constraint app_breakup_requests_status_check check (
    status in ('pending', 'confirmed', 'refused', 'expired', 'cancelled')
  ),
  constraint app_breakup_requests_attempt_check check (attempt between 1 and 3),
  constraint app_breakup_requests_id_check check (id ~ '^[A-Za-z0-9_-]{1,80}$')
);

create index if not exists app_breakup_requests_pair_idx
  on public.app_breakup_requests (pair_id, created_at desc);

create unique index if not exists app_breakup_requests_one_pending
  on public.app_breakup_requests (pair_id)
  where status = 'pending';

create table if not exists public.app_pair_notices (
  id text primary key,
  pair_id text not null,
  actor_user_id text not null,
  kind text not null,
  title text not null default '',
  created_at timestamptz not null default now(),
  constraint app_pair_notices_kind_check check (
    kind in (
      'request',
      'refuse',
      'cancel',
      'expire',
      'dissolve',
      'dissolve_auto',
      'restore_ask',
      'restore_done'
    )
  ),
  constraint app_pair_notices_id_check check (id ~ '^[A-Za-z0-9_-]{1,80}$')
);

create index if not exists app_pair_notices_pair_idx
  on public.app_pair_notices (pair_id, created_at desc);

alter table public.app_activity_reads drop constraint if exists app_activity_reads_section_check;
alter table public.app_activity_reads add constraint app_activity_reads_section_check check (
  section in ('tasks', 'calendar', 'wishes', 'album', 'question', 'test', 'pair')
);

do $$
declare t text;
begin
  foreach t in array array['app_breakup_requests', 'app_pair_notices']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    if exists (select 1 from pg_roles where rolname = 'anon')
       and exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke all privileges on table public.%I from anon, authenticated, public', t);
    else
      execute format('revoke all privileges on table public.%I from public', t);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format(
        'grant select, insert, update, delete on table public.%I to service_role',
        t
      );
    end if;
  end loop;
end $$;

comment on table public.app_breakup_requests is
  'Pending and past breakup attempts. Dissolution is decided on the server.';
comment on table public.app_pair_notices is
  'Partner-facing pair events for the activity bell. Kept after a pair is dissolved.';

notify pgrst, 'reload schema';

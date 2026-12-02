-- Shared sections that used to live only on the phone: lists, notes, folders,
-- calendar events, loyalty cards, people, and the couple budget (one row).
-- Votes are separate so a choice can be withheld until both have voted.
-- Wedding plan columns sit on the pair. Together-since is already there.
-- Safe to run more than once. Does not drop tables or delete rows.

create table if not exists public.app_shared_rows (
  pair_id text not null,
  kind text not null,
  id text not null,
  author_user_id text not null,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  primary key (pair_id, kind, id),
  constraint app_shared_rows_kind_check check (
    kind in ('list', 'note', 'folder', 'event', 'card', 'person', 'budget')
  ),
  constraint app_shared_rows_id_check check (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  constraint app_shared_rows_payload_check check (jsonb_typeof(payload) = 'object')
);

create index if not exists app_shared_rows_pair_idx
  on public.app_shared_rows (pair_id, kind, updated_at desc);

create table if not exists public.app_votes (
  id text primary key,
  pair_id text not null,
  author_user_id text not null,
  question text not null,
  options jsonb not null default '[]'::jsonb,
  choices jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  constraint app_votes_question_check check (char_length(question) between 1 and 200),
  constraint app_votes_id_check check (id ~ '^[A-Za-z0-9_-]{1,80}$'),
  constraint app_votes_options_check check (jsonb_typeof(options) = 'array'),
  constraint app_votes_choices_check check (jsonb_typeof(choices) = 'object')
);

create index if not exists app_votes_pair_idx
  on public.app_votes (pair_id, created_at desc);

do $$
begin
  if to_regclass('public.app_pairs') is null then
    return;
  end if;
  execute 'alter table public.app_pairs add column if not exists getting_married boolean not null default false';
  execute 'alter table public.app_pairs add column if not exists wedding_date date';
end $$;

do $$
declare t text;
begin
  foreach t in array array['app_shared_rows', 'app_votes']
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

comment on table public.app_shared_rows is
  'Pair-shared lists, notes, events, cards, people, and budget. Server functions only.';
comment on table public.app_votes is
  'Secret polls. A partner choice is not returned until both people have voted.';

notify pgrst, 'reload schema';

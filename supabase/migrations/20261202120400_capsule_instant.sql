-- Open capsules at the author's local midnight, stored as an absolute instant.
-- Old date-only rows wait until the next UTC midnight so they cannot open early.
-- Restored breakup attempts are archived and no longer count.
-- Safe to run more than once. Does not drop tables or delete rows.

do $$
begin
  if to_regclass('public.app_capsules') is not null then
    execute 'alter table public.app_capsules add column if not exists opens_at timestamptz';
    execute $sql$
      update public.app_capsules
      set opens_at = ((opens_on + 1) :: timestamp at time zone 'UTC')
      where opens_at is null
    $sql$;
    execute $sql$
      comment on column public.app_capsules.opens_at is
        'Absolute instant the recipient may read the body. Null only before this column existed.'
    $sql$;
  end if;
end $$;

do $$
begin
  if to_regclass('public.app_breakup_requests') is null then
    return;
  end if;
  execute 'alter table public.app_breakup_requests drop constraint if exists app_breakup_requests_status_check';
  execute $sql$
    alter table public.app_breakup_requests
      add constraint app_breakup_requests_status_check check (
        status in ('pending', 'confirmed', 'refused', 'expired', 'cancelled', 'archived')
      )
  $sql$;
end $$;

notify pgrst, 'reload schema';

-- HALO: explicit table privileges. Newer Supabase projects don't auto-grant on public tables,
-- so the API roles need these. Row-level security (in the init migration) still decides which
-- rows each person can see or change. Safe to run more than once.
grant usage on schema public to anon, authenticated;

-- profiles: read the roster; only name / title / active are writable (policies limit to self or PM;
-- changing `active` is PM-only, enforced by the trigger in 20261201000000_halo_lock_active.sql)
grant select on public.profiles to authenticated;
revoke insert, update, delete on public.profiles from authenticated;
grant update (name, title, active) on public.profiles to authenticated;

-- app data
grant select, insert, update, delete on
  public.wbs, public.work_packages, public.tasks, public.checkins, public.change_requests,
  public.baselines, public.decisions, public.members, public.outbox, public.settings, public.published
  to authenticated;

-- service_role (the invite-lead Edge Function) skips RLS but still needs table privileges
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
-- and on tables / sequences created later from the SQL editor
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;

-- public page reads only the published snapshot
grant select on public.published to anon;

-- pm_emails stays private: no grants to anon or authenticated
revoke all on public.pm_emails from anon, authenticated;

-- helpers used by policies and the app
grant usage, select on sequence public.cr_seq to authenticated;
grant execute on function public.is_pm() to anon, authenticated;
grant execute on function public.owns_l2(text) to anon, authenticated;
grant execute on function public.next_cr_id() to authenticated;

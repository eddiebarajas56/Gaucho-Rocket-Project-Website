-- HALO: explicit table privileges. Newer Supabase projects don't auto-grant on public tables,
-- so the API roles need these. Row-level security (in the init migration) still decides which
-- rows each person can see or change. Safe to run more than once.
grant usage on schema public to anon, authenticated;

-- profiles: read the roster; only name / title / active are writable (policies limit to self or PM)
grant select on public.profiles to authenticated;
revoke insert, update, delete on public.profiles from authenticated;
grant update (name, title, active) on public.profiles to authenticated;

-- app data
grant select, insert, update, delete on
  public.wbs, public.work_packages, public.tasks, public.checkins, public.change_requests,
  public.baselines, public.decisions, public.members, public.outbox, public.settings, public.published
  to authenticated;

-- public page reads only the published snapshot
grant select on public.published to anon;

-- pm_emails stays private: no grants to anon or authenticated
revoke all on public.pm_emails from anon, authenticated;

-- helpers used by policies and the app
grant usage, select on sequence public.cr_seq to authenticated;
grant execute on function public.is_pm() to anon, authenticated;
grant execute on function public.owns_l2(text) to anon, authenticated;
grant execute on function public.next_cr_id() to authenticated;

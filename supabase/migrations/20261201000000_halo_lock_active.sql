-- HALO: only the PM can activate or deactivate people.
-- Run after the init and grants migrations (SQL Editor -> New query -> paste -> Run). Safe to run more than once.
--
-- Signed-in users may update name / title / active on their own profile row (profiles_update policy), so a
-- deactivated lead could set active back to true. Column grants can't tell the PM from a lead (both are
-- `authenticated`), so this trigger rejects any change to `active` from a browser session that isn't the PM.
-- Server-side callers (service_role, e.g. invite-lead re-inviting someone; the SQL editor) are not affected.

create or replace function public.guard_profile_active() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.active is distinct from old.active
     and current_user in ('anon', 'authenticated')
     and not public.is_pm() then
    raise exception 'Only the PM can activate or deactivate people' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists profiles_guard_active on public.profiles;
create trigger profiles_guard_active before update of active on public.profiles
  for each row execute function public.guard_profile_active();

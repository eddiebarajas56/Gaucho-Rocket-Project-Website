-- HALO team tool: schema, row-level security, PM bootstrap, clean WBS v0.1.
-- Run once in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
--
-- Access model
--   PM (role 'pm')      reads and writes everything.
--   Lead (role 'lead')  reads the plan (needed for gate / impact calculations), writes only rows
--                       in the L2 items they own (check-ins, assignments, proposals, charter sign),
--                       sees only their own check-ins and change requests.
--   Public (anon)       reads only the published snapshot.
-- Rows keep the app record in `data`; l2 / owner / lead_id are copied out so policies can use them.

-- ---------- people ----------
create table if not exists public.pm_emails (email text primary key);
insert into public.pm_emails (email) values ('strattan@ucsb.edu') on conflict do nothing;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  name text not null default '',
  title text not null default '',
  role text not null default 'lead' check (role in ('pm', 'lead')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Every new auth user (invites only; turn off public sign-ups) gets a profile.
-- Role comes from pm_emails, never from user-supplied metadata.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name, title, role)
  values (
    new.id, new.email,
    coalesce(nullif(new.raw_user_meta_data ->> 'name', ''), split_part(new.email, '@', 1)),
    case when exists (select 1 from public.pm_emails p where lower(p.email) = lower(new.email)) then 'Chief engineer / PM' else 'Subteam lead' end,
    case when exists (select 1 from public.pm_emails p where lower(p.email) = lower(new.email)) then 'pm' else 'lead' end
  )
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Backfill in case the PM account was invited before this ran.
insert into public.profiles (id, email, name, title, role)
select u.id, u.email, split_part(u.email, '@', 1),
  case when p.email is not null then 'Chief engineer / PM' else 'Subteam lead' end,
  case when p.email is not null then 'pm' else 'lead' end
from auth.users u left join public.pm_emails p on lower(p.email) = lower(u.email)
on conflict (id) do nothing;

create or replace function public.is_pm() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'pm' and active);
$$;

-- ---------- data tables ----------
create table if not exists public.wbs            (id text primary key, data jsonb not null, l2 text, owner text, updated_at timestamptz not null default now());
create table if not exists public.work_packages  (id text primary key, data jsonb not null, l2 text, updated_at timestamptz not null default now());
create table if not exists public.tasks          (id text primary key, data jsonb not null, l2 text, updated_at timestamptz not null default now());
create table if not exists public.checkins       (id text primary key, data jsonb not null, lead_id uuid, updated_at timestamptz not null default now());
create table if not exists public.change_requests(id text primary key, data jsonb not null, lead_id uuid, updated_at timestamptz not null default now());
create table if not exists public.baselines      (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.decisions      (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.members        (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.outbox         (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.settings       (id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.published      (id int primary key default 1 check (id = 1), data jsonb not null, updated_at timestamptz not null default now());

create or replace function public.owns_l2(x text) returns boolean
language sql stable security definer set search_path = public as $$
  select x is not null and exists (
    select 1 from public.wbs w join public.profiles p on p.id = auth.uid()
    where w.id = x and w.owner = auth.uid()::text and p.active);
$$;

-- Change request numbers come from one sequence so leads never collide.
create sequence if not exists public.cr_seq;
create or replace function public.next_cr_id() returns text
language sql volatile security definer set search_path = public as $$
  select 'CR-' || nextval('public.cr_seq')::text;
$$;
grant execute on function public.next_cr_id() to authenticated;

-- ---------- row-level security ----------
alter table public.pm_emails enable row level security;          -- no policies: invisible to clients
alter table public.profiles enable row level security;
alter table public.wbs enable row level security;
alter table public.work_packages enable row level security;
alter table public.tasks enable row level security;
alter table public.checkins enable row level security;
alter table public.change_requests enable row level security;
alter table public.baselines enable row level security;
alter table public.decisions enable row level security;
alter table public.members enable row level security;
alter table public.outbox enable row level security;
alter table public.settings enable row level security;
alter table public.published enable row level security;

-- profiles: signed-in people see the roster; you can rename yourself; only the PM changes others.
create policy profiles_read on public.profiles for select to authenticated using (true);
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_pm()) with check (id = auth.uid() or public.is_pm());
revoke update on public.profiles from authenticated;
grant update (name, title, active) on public.profiles to authenticated;

-- the plan: wbs / work packages / tasks
do $$ declare t text; begin
  foreach t in array array['wbs', 'work_packages', 'tasks'] loop
    execute format('create policy %1$s_read on public.%1$s for select to authenticated using (true)', t);
    execute format('create policy %1$s_pm on public.%1$s for all to authenticated using (public.is_pm()) with check (public.is_pm())', t);
    execute format('create policy %1$s_lead_insert on public.%1$s for insert to authenticated with check (public.owns_l2(l2) and data ? ''pendingCR'')', t);
    execute format('create policy %1$s_lead_update on public.%1$s for update to authenticated using (public.owns_l2(l2)) with check (public.owns_l2(l2))', t);
    execute format('create policy %1$s_lead_delete on public.%1$s for delete to authenticated using (public.owns_l2(l2) and data ? ''pendingCR'')', t);
  end loop;
end $$;

-- check-ins and change requests: your own, or everything for the PM
create policy checkins_read on public.checkins for select to authenticated using (public.is_pm() or lead_id = auth.uid());
create policy checkins_insert on public.checkins for insert to authenticated with check (public.is_pm() or lead_id = auth.uid());
create policy checkins_pm on public.checkins for all to authenticated using (public.is_pm()) with check (public.is_pm());
create policy crs_read on public.change_requests for select to authenticated using (public.is_pm() or lead_id = auth.uid());
create policy crs_insert on public.change_requests for insert to authenticated with check (public.is_pm() or lead_id = auth.uid());
create policy crs_pm on public.change_requests for all to authenticated using (public.is_pm()) with check (public.is_pm());

-- baselines, decisions, settings: everyone signed in reads, PM writes
create policy baselines_read on public.baselines for select to authenticated using (true);
create policy baselines_pm on public.baselines for all to authenticated using (public.is_pm()) with check (public.is_pm());
create policy decisions_read on public.decisions for select to authenticated using (true);
create policy decisions_pm on public.decisions for all to authenticated using (public.is_pm()) with check (public.is_pm());
create policy settings_read on public.settings for select to authenticated using (true);
create policy settings_pm on public.settings for all to authenticated using (public.is_pm()) with check (public.is_pm());

-- team members (internal profiles, no logins): shared across leads so one person can join several teams
create policy members_read on public.members for select to authenticated using (true);
create policy members_insert on public.members for insert to authenticated with check (true);
create policy members_update on public.members for update to authenticated using (true) with check (true);
create policy members_delete on public.members for delete to authenticated
  using (public.is_pm() or data -> 'teams' ? auth.uid()::text);

-- reminder outbox ("would send" log until real email is wired up)
create policy outbox_read on public.outbox for select to authenticated using (true);
create policy outbox_insert on public.outbox for insert to authenticated with check (true);
create policy outbox_pm on public.outbox for all to authenticated using (public.is_pm()) with check (public.is_pm());

-- published snapshot: the only thing the public can read
create policy published_read on public.published for select to anon, authenticated using (true);
create policy published_pm on public.published for all to authenticated using (public.is_pm()) with check (public.is_pm());

-- live updates between tabs and people
do $$ declare t text; begin
  foreach t in array array['wbs', 'work_packages', 'tasks', 'checkins', 'change_requests', 'baselines', 'decisions', 'members', 'outbox', 'settings', 'published', 'profiles'] loop
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; end;
  end loop;
end $$;

-- Table privileges for the API roles live in 20261129010000_halo_grants.sql (run it after this file).

-- ---------- starting data: settings + clean WBS v0.1 (no owners, no schedule) ----------
insert into public.settings (id, data) values ('config', '{"projectStart": "2026-11-30", "projectEnd": "2027-10-31", "reviewCycleDays": 7, "checkinIntervalDays": 2, "cycleStart": "2026-11-30", "slipThresholdDays": 7, "reminderDaysBefore": 3}'::jsonb) on conflict (id) do nothing;

insert into public.wbs (id, data, l2) values
  ('1', '{"name": "HALO vehicle", "parent": null, "level": 1}'::jsonb, NULL),
  ('1.1', '{"name": "Structures", "parent": "1", "level": 2, "owner": null, "charter": {"scope": "", "deliverables": "", "acceptance": "", "interfaces": "", "version": 1, "signedLead": null, "signedPM": null}}'::jsonb, '1.1'),
  ('1.1.1', '{"name": "Airframe / superstructure", "parent": "1.1", "level": 3}'::jsonb, '1.1'),
  ('1.1.1.1', '{"name": "Aluminum framing rails x4", "parent": "1.1.1", "level": 4}'::jsonb, '1.1'),
  ('1.1.1.2', '{"name": "Fuel truss x4", "parent": "1.1.1", "level": 4}'::jsonb, '1.1'),
  ('1.1.1.3', '{"name": "Oxidizer truss x4", "parent": "1.1.1", "level": 4}'::jsonb, '1.1'),
  ('1.1.1.4', '{"name": "L-brackets x16", "parent": "1.1.1", "level": 4}'::jsonb, '1.1'),
  ('1.1.1.5', '{"name": "Bolts, locknuts, hex screws", "parent": "1.1.1", "level": 4}'::jsonb, '1.1'),
  ('1.1.2', '{"name": "Structural plates & decks", "parent": "1.1", "level": 3}'::jsonb, '1.1'),
  ('1.1.2.1', '{"name": "RCS top plate assembly", "parent": "1.1.2", "level": 4}'::jsonb, '1.1'),
  ('1.1.2.2', '{"name": "RCS base plate assembly", "parent": "1.1.2", "level": 4}'::jsonb, '1.1'),
  ('1.1.2.3', '{"name": "Thrust / TVC base plate", "parent": "1.1.2", "level": 4}'::jsonb, '1.1'),
  ('1.1.2.4', '{"name": "Spacers, Grade 8 screws, locknuts", "parent": "1.1.2", "level": 4}'::jsonb, '1.1'),
  ('1.1.3', '{"name": "Electronics enclosures & mounts", "parent": "1.1", "level": 3}'::jsonb, '1.1'),
  ('1.1.3.1', '{"name": "Avionics enclosure", "parent": "1.1.3", "level": 4}'::jsonb, '1.1'),
  ('1.1.3.2', '{"name": "Component mounts", "parent": "1.1.3", "level": 4}'::jsonb, '1.1'),
  ('1.1.4', '{"name": "Landing legs", "parent": "1.1", "level": 3}'::jsonb, '1.1'),
  ('1.1.4.1', '{"name": "Struts", "parent": "1.1.4", "level": 4}'::jsonb, '1.1'),
  ('1.1.4.2', '{"name": "Damping / shock absorbers", "parent": "1.1.4", "level": 4}'::jsonb, '1.1'),
  ('1.1.4.3', '{"name": "Leg mounts & hinges", "parent": "1.1.4", "level": 4}'::jsonb, '1.1'),
  ('1.1.4.4', '{"name": "Foot pads", "parent": "1.1.4", "level": 4}'::jsonb, '1.1'),
  ('1.2', '{"name": "Propellant tanks", "parent": "1", "level": 2, "owner": null, "charter": {"scope": "", "deliverables": "", "acceptance": "", "interfaces": "", "version": 1, "signedLead": null, "signedPM": null}}'::jsonb, '1.2'),
  ('1.2.1', '{"name": "Fuel tank", "parent": "1.2", "level": 3}'::jsonb, '1.2'),
  ('1.2.1.1', '{"name": "Fuel tank shell, 6061 Al", "parent": "1.2.1", "level": 4}'::jsonb, '1.2'),
  ('1.2.1.2', '{"name": "Top fuel bulkhead subassy", "parent": "1.2.1", "level": 4}'::jsonb, '1.2'),
  ('1.2.1.3', '{"name": "Bottom fuel bulkhead subassy", "parent": "1.2.1", "level": 4}'::jsonb, '1.2'),
  ('1.2.1.4', '{"name": "Bulkhead fasteners x48", "parent": "1.2.1", "level": 4}'::jsonb, '1.2'),
  ('1.2.1.5', '{"name": "Fuel insulating sleeve", "parent": "1.2.1", "level": 4}'::jsonb, '1.2'),
  ('1.2.2', '{"name": "Oxidizer tank (N2O)", "parent": "1.2", "level": 3}'::jsonb, '1.2'),
  ('1.2.2.1', '{"name": "Ox tank shell, 6061 Al", "parent": "1.2.2", "level": 4}'::jsonb, '1.2'),
  ('1.2.2.2', '{"name": "Top ox bulkhead subassy", "parent": "1.2.2", "level": 4}'::jsonb, '1.2'),
  ('1.2.2.3', '{"name": "Bottom ox bulkhead subassy", "parent": "1.2.2", "level": 4}'::jsonb, '1.2'),
  ('1.2.2.4', '{"name": "Bulkhead fasteners x48", "parent": "1.2.2", "level": 4}'::jsonb, '1.2'),
  ('1.2.2.5', '{"name": "Ox insulating sleeve", "parent": "1.2.2", "level": 4}'::jsonb, '1.2'),
  ('1.2.3', '{"name": "Tank pistons", "parent": "1.2", "level": 3}'::jsonb, '1.2'),
  ('1.2.3.1', '{"name": "Piston + seals", "parent": "1.2.3", "level": 4}'::jsonb, '1.2'),
  ('1.2.4', '{"name": "Tank mounts", "parent": "1.2", "level": 3}'::jsonb, '1.2'),
  ('1.2.4.1', '{"name": "Tank-to-truss mounts / rings", "parent": "1.2.4", "level": 4}'::jsonb, '1.2'),
  ('1.3', '{"name": "Fluid systems", "parent": "1", "level": 2, "owner": null, "charter": {"scope": "", "deliverables": "", "acceptance": "", "interfaces": "", "version": 1, "signedLead": null, "signedPM": null}}'::jsonb, '1.3'),
  ('1.3.1', '{"name": "Pressurant system (N2)", "parent": "1.3", "level": 3}'::jsonb, '1.3'),
  ('1.3.1.1', '{"name": "COPVs x3 (4500 psi MEOP)", "parent": "1.3.1", "level": 4}'::jsonb, '1.3'),
  ('1.3.1.2', '{"name": "N2 high-pressure line", "parent": "1.3.1", "level": 4}'::jsonb, '1.3'),
  ('1.3.1.3', '{"name": "Pressure regulator", "parent": "1.3.1", "level": 4}'::jsonb, '1.3'),
  ('1.3.1.4', '{"name": "LP accumulator", "parent": "1.3.1", "level": 4}'::jsonb, '1.3'),
  ('1.3.1.5', '{"name": "Solenoid valves", "parent": "1.3.1", "level": 4}'::jsonb, '1.3'),
  ('1.3.1.6', '{"name": "HP vent solenoid", "parent": "1.3.1", "level": 4}'::jsonb, '1.3'),
  ('1.3.1.7', '{"name": "Check valves, filter, fittings", "parent": "1.3.1", "level": 4}'::jsonb, '1.3'),
  ('1.3.1.8', '{"name": "Relief / KPF fittings", "parent": "1.3.1", "level": 4}'::jsonb, '1.3'),
  ('1.3.1.9', '{"name": "Pressure transmitter", "parent": "1.3.1", "level": 4}'::jsonb, '1.3'),
  ('1.3.1.10', '{"name": "HP fill quick disconnect", "parent": "1.3.1", "level": 4}'::jsonb, '1.3'),
  ('1.3.2', '{"name": "Fuel feed, vent & drain", "parent": "1.3", "level": 3}'::jsonb, '1.3'),
  ('1.3.2.1', '{"name": "Fuel top main", "parent": "1.3.2", "level": 4}'::jsonb, '1.3'),
  ('1.3.2.2', '{"name": "Fuel top vent", "parent": "1.3.2", "level": 4}'::jsonb, '1.3'),
  ('1.3.2.3', '{"name": "Fuel drain", "parent": "1.3.2", "level": 4}'::jsonb, '1.3'),
  ('1.3.2.4', '{"name": "Fuel fill QD", "parent": "1.3.2", "level": 4}'::jsonb, '1.3'),
  ('1.3.2.5', '{"name": "Fuel feed line to engine", "parent": "1.3.2", "level": 4}'::jsonb, '1.3'),
  ('1.3.2.6', '{"name": "Line insulation", "parent": "1.3.2", "level": 4}'::jsonb, '1.3'),
  ('1.3.3', '{"name": "Oxidizer feed, vent & drain", "parent": "1.3", "level": 3}'::jsonb, '1.3'),
  ('1.3.3.1', '{"name": "Ox top main", "parent": "1.3.3", "level": 4}'::jsonb, '1.3'),
  ('1.3.3.2', '{"name": "Ox top vent", "parent": "1.3.3", "level": 4}'::jsonb, '1.3'),
  ('1.3.3.3', '{"name": "Ox drain", "parent": "1.3.3", "level": 4}'::jsonb, '1.3'),
  ('1.3.3.4', '{"name": "N2O fill QD", "parent": "1.3.3", "level": 4}'::jsonb, '1.3'),
  ('1.3.3.5', '{"name": "Ox feed line to engine", "parent": "1.3.3", "level": 4}'::jsonb, '1.3'),
  ('1.4', '{"name": "Propulsion (engine)", "parent": "1", "level": 2, "owner": null, "charter": {"scope": "", "deliverables": "", "acceptance": "", "interfaces": "", "version": 1, "signedLead": null, "signedPM": null}}'::jsonb, '1.4'),
  ('1.4.1', '{"name": "Injector", "parent": "1.4", "level": 3}'::jsonb, '1.4'),
  ('1.4.1.1', '{"name": "Pintle", "parent": "1.4.1", "level": 4}'::jsonb, '1.4'),
  ('1.4.1.2', '{"name": "Film-cooling circuit", "parent": "1.4.1", "level": 4}'::jsonb, '1.4'),
  ('1.4.1.3', '{"name": "Annulus", "parent": "1.4.1", "level": 4}'::jsonb, '1.4'),
  ('1.4.1.4', '{"name": "Injector manifold", "parent": "1.4.1", "level": 4}'::jsonb, '1.4'),
  ('1.4.2', '{"name": "Thrust chamber & nozzle", "parent": "1.4", "level": 3}'::jsonb, '1.4'),
  ('1.4.2.1', '{"name": "Regen-cooled chamber", "parent": "1.4.2", "level": 4}'::jsonb, '1.4'),
  ('1.4.2.2', '{"name": "Nozzle / throat", "parent": "1.4.2", "level": 4}'::jsonb, '1.4'),
  ('1.4.2.3', '{"name": "Chamber material", "parent": "1.4.2", "level": 4}'::jsonb, '1.4'),
  ('1.4.2.4', '{"name": "Seals", "parent": "1.4.2", "level": 4}'::jsonb, '1.4'),
  ('1.4.2.5', '{"name": "Engine body", "parent": "1.4.2", "level": 4}'::jsonb, '1.4'),
  ('1.4.3', '{"name": "Ignition system", "parent": "1.4", "level": 3}'::jsonb, '1.4'),
  ('1.4.3.1', '{"name": "Igniter", "parent": "1.4.3", "level": 4}'::jsonb, '1.4'),
  ('1.4.3.2', '{"name": "Ignition driver / sequencing", "parent": "1.4.3", "level": 4}'::jsonb, '1.4'),
  ('1.5', '{"name": "Flight control actuation", "parent": "1", "level": 2, "owner": null, "charter": {"scope": "", "deliverables": "", "acceptance": "", "interfaces": "", "version": 1, "signedLead": null, "signedPM": null}}'::jsonb, '1.5'),
  ('1.5.1', '{"name": "Thrust vector control (TVC)", "parent": "1.5", "level": 3}'::jsonb, '1.5'),
  ('1.5.1.1', '{"name": "TVC gimbal assembly", "parent": "1.5.1", "level": 4}'::jsonb, '1.5'),
  ('1.5.1.2', '{"name": "TVC linear actuators x2", "parent": "1.5.1", "level": 4}'::jsonb, '1.5'),
  ('1.5.1.3', '{"name": "TVC mounting bands x2", "parent": "1.5.1", "level": 4}'::jsonb, '1.5'),
  ('1.5.1.4', '{"name": "TVC manifold + fittings", "parent": "1.5.1", "level": 4}'::jsonb, '1.5'),
  ('1.5.1.5', '{"name": "Spacers", "parent": "1.5.1", "level": 4}'::jsonb, '1.5'),
  ('1.5.2', '{"name": "Throttle", "parent": "1.5", "level": 3}'::jsonb, '1.5'),
  ('1.5.2.1', '{"name": "Throttle valve + motor / ESC", "parent": "1.5.2", "level": 4}'::jsonb, '1.5'),
  ('1.5.2.2', '{"name": "EPR valve", "parent": "1.5.2", "level": 4}'::jsonb, '1.5'),
  ('1.5.2.3', '{"name": "Stepper / linear actuator", "parent": "1.5.2", "level": 4}'::jsonb, '1.5'),
  ('1.5.3', '{"name": "Roll control system (RCS)", "parent": "1.5", "level": 3}'::jsonb, '1.5'),
  ('1.5.3.1', '{"name": "RCS thruster ring", "parent": "1.5.3", "level": 4}'::jsonb, '1.5'),
  ('1.5.3.2', '{"name": "RCS pneumatic solenoids", "parent": "1.5.3", "level": 4}'::jsonb, '1.5'),
  ('1.5.3.3', '{"name": "Air directional control valves x9", "parent": "1.5.3", "level": 4}'::jsonb, '1.5'),
  ('1.5.3.4', '{"name": "Air actuators for ball valves", "parent": "1.5.3", "level": 4}'::jsonb, '1.5'),
  ('1.6', '{"name": "Avionics", "parent": "1", "level": 2, "owner": null, "charter": {"scope": "", "deliverables": "", "acceptance": "", "interfaces": "", "version": 1, "signedLead": null, "signedPM": null}}'::jsonb, '1.6'),
  ('1.6.1', '{"name": "Primary flight computer (PFC)", "parent": "1.6", "level": 3}'::jsonb, '1.6'),
  ('1.6.1.1', '{"name": "STM32H7 MCU board", "parent": "1.6.1", "level": 4}'::jsonb, '1.6'),
  ('1.6.1.2', '{"name": "VectorNav IMU / AHRS", "parent": "1.6.1", "level": 4}'::jsonb, '1.6'),
  ('1.6.1.3', '{"name": "Barometer", "parent": "1.6.1", "level": 4}'::jsonb, '1.6'),
  ('1.6.1.4', '{"name": "RTK GNSS module", "parent": "1.6.1", "level": 4}'::jsonb, '1.6'),
  ('1.6.1.5', '{"name": "CM5 co-processor", "parent": "1.6.1", "level": 4}'::jsonb, '1.6'),
  ('1.6.1.6', '{"name": "FPGA (TBD)", "parent": "1.6.1", "level": 4}'::jsonb, '1.6'),
  ('1.6.2', '{"name": "Engine control & drivers", "parent": "1.6", "level": 3}'::jsonb, '1.6'),
  ('1.6.2.1', '{"name": "Engine control unit (ECU)", "parent": "1.6.2", "level": 4}'::jsonb, '1.6'),
  ('1.6.2.2', '{"name": "Electronic throttle controller", "parent": "1.6.2", "level": 4}'::jsonb, '1.6'),
  ('1.6.2.3', '{"name": "EPR board", "parent": "1.6.2", "level": 4}'::jsonb, '1.6'),
  ('1.6.2.4', '{"name": "Linear actuator driver", "parent": "1.6.2", "level": 4}'::jsonb, '1.6'),
  ('1.6.2.5', '{"name": "H-bridges, gate drivers", "parent": "1.6.2", "level": 4}'::jsonb, '1.6'),
  ('1.6.2.6', '{"name": "Valve / servo drivers", "parent": "1.6.2", "level": 4}'::jsonb, '1.6'),
  ('1.6.3', '{"name": "Data acquisition & sensors", "parent": "1.6", "level": 3}'::jsonb, '1.6'),
  ('1.6.3.1', '{"name": "DAQ board", "parent": "1.6.3", "level": 4}'::jsonb, '1.6'),
  ('1.6.3.2', '{"name": "Pressure transducers", "parent": "1.6.3", "level": 4}'::jsonb, '1.6'),
  ('1.6.3.3', '{"name": "Thermocouples + amps", "parent": "1.6.3", "level": 4}'::jsonb, '1.6'),
  ('1.6.3.4', '{"name": "Downward LiDAR", "parent": "1.6.3", "level": 4}'::jsonb, '1.6'),
  ('1.6.3.5', '{"name": "Load cell", "parent": "1.6.3", "level": 4}'::jsonb, '1.6'),
  ('1.6.4', '{"name": "Communications", "parent": "1.6", "level": 3}'::jsonb, '1.6'),
  ('1.6.4.1', '{"name": "Comm control module", "parent": "1.6.4", "level": 4}'::jsonb, '1.6'),
  ('1.6.4.2', '{"name": "LoRa transceiver", "parent": "1.6.4", "level": 4}'::jsonb, '1.6'),
  ('1.6.4.3', '{"name": "RTK correction link", "parent": "1.6.4", "level": 4}'::jsonb, '1.6'),
  ('1.6.4.4', '{"name": "Antennas", "parent": "1.6.4", "level": 4}'::jsonb, '1.6'),
  ('1.6.4.5', '{"name": "SD card logger", "parent": "1.6.4", "level": 4}'::jsonb, '1.6'),
  ('1.6.5', '{"name": "Power", "parent": "1.6", "level": 3}'::jsonb, '1.6'),
  ('1.6.5.1', '{"name": "Power distribution unit", "parent": "1.6.5", "level": 4}'::jsonb, '1.6'),
  ('1.6.5.2', '{"name": "Battery + BMS", "parent": "1.6.5", "level": 4}'::jsonb, '1.6'),
  ('1.6.5.3', '{"name": "Regulators", "parent": "1.6.5", "level": 4}'::jsonb, '1.6'),
  ('1.6.6', '{"name": "Harness & data bus", "parent": "1.6", "level": 3}'::jsonb, '1.6'),
  ('1.6.6.1', '{"name": "CAN FD bus", "parent": "1.6.6", "level": 4}'::jsonb, '1.6'),
  ('1.6.6.2', '{"name": "Wiring harness, connectors", "parent": "1.6.6", "level": 4}'::jsonb, '1.6'),
  ('1.6.6.3', '{"name": "EMI shielding", "parent": "1.6.6", "level": 4}'::jsonb, '1.6'),
  ('1.6.7', '{"name": "Flight software", "parent": "1.6", "level": 3}'::jsonb, '1.6'),
  ('1.6.7.1', '{"name": "Zephyr RTOS + BSP", "parent": "1.6.7", "level": 4}'::jsonb, '1.6'),
  ('1.6.7.2', '{"name": "State estimation & navigation", "parent": "1.6.7", "level": 4}'::jsonb, '1.6'),
  ('1.6.7.3', '{"name": "Guidance & control", "parent": "1.6.7", "level": 4}'::jsonb, '1.6'),
  ('1.6.7.4', '{"name": "Mission / landing sequencing", "parent": "1.6.7", "level": 4}'::jsonb, '1.6'),
  ('1.6.7.5', '{"name": "Fault detection & safety", "parent": "1.6.7", "level": 4}'::jsonb, '1.6'),
  ('1.6.7.6', '{"name": "Telemetry & logging", "parent": "1.6.7", "level": 4}'::jsonb, '1.6'),
  ('1.7', '{"name": "Ground support equipment (GSE)", "parent": "1", "level": 2, "owner": null, "charter": {"scope": "", "deliverables": "", "acceptance": "", "interfaces": "", "version": 1, "signedLead": null, "signedPM": null}}'::jsonb, '1.7'),
  ('1.7.1', '{"name": "Ground station", "parent": "1.7", "level": 3}'::jsonb, '1.7'),
  ('1.7.1.1', '{"name": "Command & control software", "parent": "1.7.1", "level": 4}'::jsonb, '1.7'),
  ('1.7.1.2', '{"name": "Telemetry receiver", "parent": "1.7.1", "level": 4}'::jsonb, '1.7'),
  ('1.7.1.3', '{"name": "Directional antenna", "parent": "1.7.1", "level": 4}'::jsonb, '1.7'),
  ('1.7.1.4', '{"name": "RTK base station", "parent": "1.7.1", "level": 4}'::jsonb, '1.7'),
  ('1.7.1.5', '{"name": "Laptop / phone UI", "parent": "1.7.1", "level": 4}'::jsonb, '1.7'),
  ('1.7.2', '{"name": "Fill & pressurization system", "parent": "1.7", "level": 3}'::jsonb, '1.7'),
  ('1.7.2.1', '{"name": "HP N2 / He bottles", "parent": "1.7.2", "level": 4}'::jsonb, '1.7'),
  ('1.7.2.2', '{"name": "N2O supply bottle", "parent": "1.7.2", "level": 4}'::jsonb, '1.7'),
  ('1.7.2.3', '{"name": "Fuel fill source", "parent": "1.7.2", "level": 4}'::jsonb, '1.7'),
  ('1.7.2.4', '{"name": "Fill umbilicals + QDs", "parent": "1.7.2", "level": 4}'::jsonb, '1.7'),
  ('1.7.2.5', '{"name": "Servo fill valves", "parent": "1.7.2", "level": 4}'::jsonb, '1.7'),
  ('1.7.2.6', '{"name": "GSE controller", "parent": "1.7.2", "level": 4}'::jsonb, '1.7'),
  ('1.7.3', '{"name": "Test & launch stand", "parent": "1.7", "level": 3}'::jsonb, '1.7'),
  ('1.7.3.1', '{"name": "Static-fire stand", "parent": "1.7.3", "level": 4}'::jsonb, '1.7'),
  ('1.7.3.2', '{"name": "Load cell mount", "parent": "1.7.3", "level": 4}'::jsonb, '1.7'),
  ('1.7.3.3', '{"name": "Launch / landing pad", "parent": "1.7.3", "level": 4}'::jsonb, '1.7')
on conflict (id) do nothing;

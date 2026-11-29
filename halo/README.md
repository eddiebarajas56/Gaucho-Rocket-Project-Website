# HALO team tool

Plain HTML + ES modules, no build step, backed by Supabase (auth + Postgres with row-level security).
Serve the repo root and open `/halo/`:

    python3 -m http.server 8123   # then http://localhost:8123/halo/

| File | What it is |
|---|---|
| `index.html` | Sign in (email + password), "first time / forgot password" link |
| `set-password.html` | Landing page for invite and reset emails: choose your password |
| `lead.html` | Lead page: owned L2 items + charter, due dates and gates, check-ins, team members and assignments, own slice of the schedule (changes and additions become change requests) |
| `pm.html` | PM console: CR inbox, check-in digest, org chart, baseline & publish, status report draft, full editable schedule, decision log, settings, lead invites |
| `public.html` | L2 rollup of the last published snapshot only (no sign-in) |
| `js/store.js` | The only storage-aware module (Supabase) |
| `js/supabase-config.js` | Project URL + publishable key (safe in the browser; never the secret key) |
| `js/model.js` | Pure logic: 3-point (PERT) durations, finish-to-start forward pass, impact, rollups, reminders |
| `js/schedule.js` | The schedule component (`createSchedule(el, { mode: 'pm' \| 'lead' \| 'public', user, store })`) |
| `js/common.js` | Top bar, auth guard, domain actions (approve CR → new baseline + decision log, publish, check-in, reminders) |
| `../supabase/migrations/` | Tables, row-level security, PM bootstrap (`strattan@ucsb.edu`), clean WBS v0.1 |
| `../supabase/functions/invite-lead/` | Edge Function the PM page calls to email a lead an invite (checks the caller is the PM) |

Roles: the PM reads and writes everything; a lead reads the plan and writes only inside the L2 items they own
(check-ins, assignments, proposals, charter signature); the public reads only the published snapshot.
Lead date changes go through change requests in the app; the database allows leads to edit rows in their own
L2 (needed for check-ins and proposals), so tighten with an RPC later if that matters.

Reminder emails are logged to the `outbox` table as "would send"; real sending is a later Edge Function.

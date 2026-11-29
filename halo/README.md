# HALO team tool (local preview)

Plain HTML + ES modules, no build step. Serve the repo root and open `/halo/`:

    python3 -m http.server 8123   # then http://localhost:8123/halo/

Demo logins (pretend auth, password `halo`): `pm`, `lead1` … `lead5`.

| File | What it is |
|---|---|
| `index.html` | Sign-in |
| `lead.html` | Lead page: owned L2 items + charter, due dates and gates, check-in every N days, own slice of the schedule (drag = draft change request with justification), history |
| `pm.html` | PM console: KPIs, CR inbox (preview / approve / return / reject), check-in digest, baseline & publish, status-report draft, full editable schedule, decision log, settings (cycle, check-in interval, roster, L2 ownership, charters), export / import / reset |
| `public.html` | L2 rollup of the last published snapshot only |
| `js/store.js` | The only storage-aware module (localStorage today). Swap its function bodies for Supabase later; keep the exported async API |
| `js/model.js` | Pure logic: 3-point (PERT) durations, finish-to-start forward pass, impact of a change, rollups |
| `js/seed.js` | WBS v0.1, 5 leads, work packages, gates SRR / PDR / TRR-1 / CDR / TRR-2 / hop, injector test ladder to 3 kN |
| `js/schedule.js` | The schedule component (`createSchedule(el, { mode: 'pm' \| 'lead' \| 'public', user, store })`) |
| `js/common.js` | Top bar, auth guard, domain actions (approve CR → new baseline + decision log, publish, check-in) |

Baselines store their inputs, so approving a CR rebaselines only that change; other drift stays visible as variance.

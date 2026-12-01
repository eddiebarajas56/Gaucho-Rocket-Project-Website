import { store, M, topbar, esc, toast, requireUser, decideCR, newBaseline, publishLatest, crSummary, impactHtml, gateName, runReminders } from './common.js';
import { createSchedule } from './schedule.js';
import { createWbsEditor } from './wbs-editor.js';

const user = await requireUser('pm');
topbar(user, 'pm.html');
const app = document.getElementById('app');
app.innerHTML = `<main class="hx-main">
  <h1 class="hx-h1">PM console</h1>
  <p class="hx-sub">Review cycle, change requests, check-ins and the full editable plan. Leads propose; you decide in writing (Siegel 13.6).</p>
  <div id="kpis"></div>
  <div class="grid g-side"><div id="inbox"></div><div id="digest"></div></div>
  <div id="org" style="margin-top:1rem"></div>
  <div class="grid g2" style="margin-top:1rem"><div id="publish"></div><div id="report"></div></div>
  <div id="sched" style="margin:1rem 0"></div>
  <div class="grid g2"><div id="decisions"></div><div id="settings"></div></div>
  <div id="wbsed" style="margin-top:1rem"></div>
  <div class="grid g3" style="margin-top:1rem" id="later"></div>
</main>`;

await runReminders();
let orgSel = null;
const sched = createSchedule(document.getElementById('sched'), { mode: 'pm', user, store, title: 'Program schedule (editable)' });
createWbsEditor(document.getElementById('wbsed'), { store, toast, user });
let previewing = null;
sched.on('preview', id => { previewing = id; render(); });
let charterSel = '1.1';

async function render() {
  const s = await store.snapshot();
  const today = M.todayDay();
  const cur = M.computeSchedule(s.tasks, {}, s.config.projectStart);
  const leads = s.people.filter(p => p.role === 'lead' && p.active !== false);
  const cks = leads.map(l => ({ l, ...M.checkinStatus(s, l.id, today) }));
  const pending = s.changeRequests.filter(c => c.state === 'submitted');
  const slips = M.baselineGateSlips(s).filter(g => g.slip);
  const latest = s.baselines[s.baselines.length - 1];
  const pubV = s.published ? s.published.baselineVersion : 0;
  const thr = +s.config.slipThresholdDays || 7;

  // KPIs
  document.getElementById('kpis').innerHTML = `<div class="kpis">
    <div class="kpi good"><b>${cks.filter(c => !c.due).length} / ${leads.length}</b><span>leads checked in (every ${s.config.checkinIntervalDays} d)</span></div>
    <div class="kpi ${cks.some(c => c.due) ? 'warn' : ''}"><b>${cks.filter(c => c.due).length}</b><span>check-ins due or missed</span></div>
    <div class="kpi gold"><b>${pending.length}</b><span>change requests pending</span></div>
    <div class="kpi ${slips.length ? 'warn' : 'good'}"><b>${slips.length}</b><span>gates moved vs baseline${latest ? ' v' + latest.version : ' (none yet)'}${slips.length ? ': ' + slips.map(g => `${esc(g.type === 'MS' ? 'hop' : g.type)} ${g.slip > 0 ? '+' : ''}${g.slip}d`).join(', ') : ''}</span></div>
    <div class="kpi ${latest && latest.version > pubV ? 'gold' : 'good'}"><b>v${pubV} → v${latest ? latest.version : 0}</b><span>${!latest ? 'no baseline yet' : latest.version > pubV ? 'unpublished baseline' : 'public is up to date'}</span></div></div>`;

  // CR inbox
  const decided = s.changeRequests.filter(c => c.state !== 'submitted').sort((a, b) => (b.decidedAt || '').localeCompare(a.decidedAt || '')).slice(0, 5);
  document.getElementById('inbox').innerHTML = `<div class="card"><h2>Change request inbox <span class="pill submitted">${pending.length} pending</span></h2>
    ${pending.map(cr => {
      const imp = M.impactOf(s, M.crPatch([cr]), cr.leadId);
      const big = imp.gates.some(g => Math.abs(g.days) >= thr);
      return `<div class="cr${previewing === cr.id ? ' sel' : ''}"><h3>${cr.id} · ${esc(M.personName(s, cr.leadId))}<span class="grow"></span><span class="tiny muted">${M.fmt(cr.createdAt)}</span></h3>
        <div class="small">${crSummary(s, cr)}</div>
        <blockquote><b class="ui small">${esc(M.REASONS[cr.reason] || cr.reason)}:</b> ${esc(cr.justification)}</blockquote>
        ${impactHtml(s, imp)}${big ? `<div class="impact" style="color:var(--risk)"><b>Above ${thr}-day slip threshold:</b> hold an in-person variance review before approving.</div>` : ''}
        <label class="field"><span>Comment (logged with the decision)</span><input type="text" data-comment="${cr.id}" style="width:100%" placeholder="Why approve / what to revise"></label>
        <div class="row"><button class="btn2 sm" data-prev="${cr.id}">${previewing === cr.id ? 'Previewing ✓' : 'Preview on schedule'}</button><span class="grow"></span>
          <button class="btn2 sm primary" data-dec="approved" data-id="${cr.id}">Approve</button>
          <button class="btn2 sm" data-dec="returned" data-id="${cr.id}">Return for revision</button>
          <button class="btn2 sm danger" data-dec="rejected" data-id="${cr.id}">Reject</button></div></div>`;
    }).join('') || '<p class="muted">Inbox zero.</p>'}
    ${decided.length ? `<details><summary class="small ui">Recently decided (${decided.length})</summary>${decided.map(cr => `<p class="small"><span class="pill ${cr.state}">${cr.state}</span> <b>${cr.id}</b> ${esc(M.personName(s, cr.leadId))}: ${esc(cr.justification.slice(0, 90))}… <span class="muted">${esc(cr.comment)}</span></p>`).join('')}</details>` : ''}</div>`;

  // Check-in digest
  document.getElementById('digest').innerHTML = `<div class="card"><h2>Check-in digest <span class="grow"></span><span class="tiny muted">since last review</span></h2>
    <table class="t"><thead><tr><th>Lead</th><th>Owns</th><th>Last</th><th>State</th></tr></thead><tbody>
    ${cks.map(c => {
      const last = c.last;
      const risk = last ? last.items.filter(i => i.status === 'at_risk').length : 0;
      const st = c.missed ? `<span class="pill missed">${c.missed} missed</span>` : c.due ? '<span class="pill at_risk">due today</span>' : '<span class="pill on_track">ok</span>';
      return `<tr><td><b class="ui">${esc(c.l.name)}</b></td><td class="small">${M.ownedL2(s, c.l.id).map(e => e.id).join(', ')}</td><td class="small">${last ? M.fmt(last.at) : 'never'}</td><td>${st}${risk ? ` <span class="pill at_risk">${risk} at risk</span>` : ''}</td></tr>
        ${last ? `<tr><td colspan="4" class="small muted" style="border-top:0;padding-top:0">${last.items.map(i => `${esc(taskName(s, i.taskId))}: <b>${M.STATUS[i.status] || i.status}</b> ${i.pct}%${i.note ? ` (“${esc(i.note)}”)` : ''}`).join(' · ')}${last.note ? `<br>Note: ${esc(last.note)}` : ''}</td></tr>` : ''}`;
    }).join('')}</tbody></table>
    <p class="tiny muted">Missed check-ins are flagged here. Email / Discord nudges are a placeholder for now.</p></div>`;

  // Org chart (Siegel 6.3: org chart = people; the WBS = work)
  const members = s.members || [];
  const pmP = s.people.find(p => p.id === user.id) || user;
  const box = (id, cls, name, sub, extra = '') => `<button class="ob ${cls}${orgSel === id ? ' sel' : ''}" data-person="${id}">${extra}<b>${esc(name)}</b><span>${esc(sub)}</span></button>`;
  const leadCols = leads.map(l => {
    const team = members.filter(m => (m.teams || []).includes(l.id)).sort((a, b) => a.name.localeCompare(b.name));
    return `<li>${box(l.id, 'lead', l.name, M.ownedL2(s, l.id).map(e => e.name.replace(' (engine)', '')).join(' + ') || 'no L2 yet')}
      ${team.length ? `<ul class="org-mem">${team.map(m => `<li>${box(m.id, 'mem', m.name, m.description ? m.description.split(/[.;]/)[0] : '', '')}${(m.teams || []).length > 1 ? '' : ''}</li>`).join('')}</ul>` : '<p class="tiny muted" style="margin-top:.6rem">no members yet</p>'}</li>`;
  }).join('');
  document.getElementById('org').innerHTML = `<div class="card"><h2>Org chart <span class="grow"></span><span class="tiny muted">${leads.length} leads · ${members.length} members · built from the leads' team lists · click anyone</span></h2>
    <div class="org-wrap"><ul class="org"><li>${box(pmP.id, 'pm', pmP.name, pmP.title || 'PM')}<ul class="org-leads">${leadCols}</ul></li></ul></div>
    <div id="org-detail">${orgSel ? personDetail(s, orgSel, cur) : '<p class="small muted org-detail">Click a person to see what is assigned to them. People on more than one team appear under each lead and light up together.</p>'}</div></div>`;
  // badge multi-team members
  document.querySelectorAll('#org .ob.mem').forEach(b => {
    const m = members.find(x => x.id === b.dataset.person);
    if (m && (m.teams || []).length > 1) b.insertAdjacentHTML('beforeend', `<span class="multi">${m.teams.length} teams</span>`);
  });

  // Reminder outbox
  const plan = M.reminderPlan(s).filter(r => r.sendOn <= today + 14);
  const sentKeys = new Set((s.outbox || []).map(e => e.key));

  // Publish
  const pubGates = s.published ? Object.fromEntries(s.published.gates.map(g => [g.id, g.date])) : {};
  const bv = latest ? latest.version : 0;
  const lt = latest ? latest.tasks : {};
  const gatesNow = s.tasks.filter(t => t.milestone).sort((a, b) => cur[a.id].end - cur[b.id].end);
  document.getElementById('publish').innerHTML = `<div class="card"><h2>Baseline & publish</h2>
    ${latest ? `<p class="small">Approved baseline: <b>v${bv}</b> (${M.fmt(latest.at)}, ${esc(latest.note)}). Public shows <b>${pubV ? 'v' + pubV : 'nothing yet'}</b>${s.published ? ` since ${M.fmt(s.published.at)}` : ''}.</p>`
      : `<p class="small">No baseline yet. Build the plan in the schedule below, then save it as baseline v1. Publishing shares that baseline's L2 rollup on the public page.</p>`}
    ${gatesNow.length ? `<table class="t"><thead><tr><th>Gate</th><th>Public</th><th>Baseline${latest ? ' v' + bv : ''}</th><th>Current</th></tr></thead><tbody>
    ${gatesNow.map(g => {
      const b = lt[g.id] ? M.toDay(lt[g.id].end) : null, c = cur[g.id].end, p = pubGates[g.id] ? M.toDay(pubGates[g.id]) : null;
      return `<tr><td>${esc(gateName(s, g.id))} <span class="tiny muted">${esc(g.gateType === 'MS' ? '' : g.name)}</span></td><td>${p ? M.fmt(p) : '–'}</td><td>${b ? M.fmt(b) : '–'}${p && b && b !== p ? ` <b style="color:var(--risk)">${b - p > 0 ? '+' : ''}${b - p}d</b>` : ''}</td><td>${M.fmt(c)}${b && c !== b ? ` <b style="color:var(--risk)">${c - b > 0 ? '+' : ''}${c - b}d</b>` : ''}</td></tr>`;
    }).join('')}</tbody></table>` : '<p class="tiny muted">No gates yet. Add SRR / PDR / CDR / TRR with "+ gate" on the schedule.</p>'}
    <p class="tiny muted">Current = live prediction including your direct edits and lead updates. Approving a CR cuts a new baseline automatically.</p>
    <label class="field"><span>Public note</span><input type="text" id="pubnote" style="width:100%" placeholder="What changed since the last public version"></label>
    <div class="row"><button class="btn2" id="rebase">Save current plan as baseline v${bv + 1}</button>
      <button class="btn2 primary" id="publish-btn" ${latest && bv > pubV ? '' : 'disabled'}>Publish baseline v${bv || 1}</button></div></div>`;

  // Status report (auto-draft)
  const atRisk = s.tasks.filter(t => t.status === 'at_risk');
  const nr = M.nextReview(s, today);
  document.getElementById('report').innerHTML = `<div class="card"><h2>Status report draft <span class="grow"></span><span class="tiny muted">end of cycle · Siegel 11.3.5</span></h2>
    <p class="small"><b class="ui">Next lead review:</b> ${M.fmt(nr, { weekday: 'short', month: 'short', day: 'numeric' })} (every ${s.config.reviewCycleDays} days). Agenda: metrics → schedule → budget → risks → decisions.</p>
    <p class="small"><b class="ui">Key variances:</b> ${slips.length ? slips.map(g => `${esc(g.type === 'MS' ? g.name : g.type)} ${g.slip > 0 ? '+' : ''}${g.slip} d vs baseline`).join('; ') : 'none; all gates holding.'}</p>
    ${(() => { const ms = s.tasks.filter(t => t.milestone && !t.pendingCR); if (!ms.length) return '<p class="small"><b class="ui">Predicted finish:</b> no gates or milestones yet.</p>'; const last = ms.reduce((a, b) => (cur[b.id].end > cur[a.id].end ? b : a)); return `<p class="small"><b class="ui">Predicted ${esc(last.name)}:</b> ${M.fmtY(cur[last.id].end)} (pessimistic chain end ${M.fmt(Math.max(...Object.values(cur).map(x => x.pend)))}).</p>`; })()}
    <p class="small"><b class="ui">At risk:</b> ${atRisk.length ? atRisk.map(t => esc(t.name) + ' (' + esc(M.personName(s, M.ownerOfTask(s, t))) + ')').join(', ') : 'nothing flagged.'}</p>
    <p class="small"><b class="ui">Change requests:</b> ${pending.length} pending, ${s.changeRequests.filter(c => c.state === 'approved').length} approved to date.</p>
    <p class="small"><b class="ui">Check-ins:</b> ${cks.filter(c => c.missed).map(c => esc(c.l.name)).join(', ') || 'no one'} missed at least one.</p>
    <div class="placeholder card" style="padding:.5rem .7rem;margin-top:.5rem"><span class="tag">Placeholder</span><p class="small">Earned value (% complete vs planned), budget and risk sections; export to PDF / email to advisor.</p></div></div>`;

  // Decision log
  document.getElementById('decisions').innerHTML = `<div class="card"><h2>Decision log</h2>
    <form id="decf" class="row" style="margin-bottom:.6rem"><input type="text" name="title" placeholder="Decision" style="flex:1;min-width:10rem" required><input type="text" name="why" placeholder="Rationale" style="flex:2;min-width:10rem"><button class="btn2 sm primary">Log</button></form>
    <ul class="list">${[...s.decisions].sort((a, b) => b.at.localeCompare(a.at)).map(d => `<li class="small"><span class="tiny muted ui">${M.fmtY(d.at)}</span> <b class="ui">${esc(d.title)}</b><br>${esc(d.rationale)} ${(d.links || []).map(l => `<span class="pill returned">${esc(l)}</span>`).join(' ')}</li>`).join('')}</ul></div>`;

  // Settings
  const l2 = s.wbs.filter(w => w.level === 2);
  const ch = (l2.find(w => w.id === charterSel) || l2[0]);
  charterSel = ch.id;
  const c = ch.charter || {};
  document.getElementById('settings').innerHTML = `<div class="card"><h2>Settings <span class="grow"></span><a class="tiny ui" href="#wbsed">WBS structure & phases ↓</a></h2>
    <form id="cfgf"><div class="grid g2" style="gap:.2rem 1rem">
      <label class="field"><span>Review cycle (days)</span><input type="number" min="1" name="reviewCycleDays" value="${s.config.reviewCycleDays}"></label>
      <label class="field"><span>Check-in every (days)</span><input type="number" min="1" name="checkinIntervalDays" value="${s.config.checkinIntervalDays}"></label>
      <label class="field"><span>Slip threshold for in-person review (days)</span><input type="number" min="1" name="slipThresholdDays" value="${s.config.slipThresholdDays}"></label>
      <label class="field"><span>Review cycle starts</span><input type="date" name="cycleStart" value="${s.config.cycleStart}"></label>
      <label class="field"><span>Schedule window start</span><input type="date" name="projectStart" value="${s.config.projectStart}"></label>
      <label class="field"><span>Schedule window end</span><input type="date" name="projectEnd" value="${s.config.projectEnd}"></label>
      <label class="field"><span>Default reminder (days before deadline)</span><input type="number" min="0" name="reminderDaysBefore" value="${s.config.reminderDaysBefore ?? 3}"></label>
    </div><button class="btn2 sm primary">Save settings</button></form>
    <h3 class="card-h" style="margin-top:1rem">Lead roster</h3>
    ${leads.length ? `<table class="t"><thead><tr><th>Name</th><th>Email</th><th></th></tr></thead><tbody>
    ${leads.map(l => `<tr><td><input type="text" value="${esc(l.name)}" data-pname="${l.id}"></td><td class="small">${esc(l.email)}</td><td><button class="btn2 sm danger" data-rmlead="${l.id}">Remove</button></td></tr>`).join('')}
    </tbody></table>` : '<p class="small muted">No leads yet. Invite one below.</p>'}
    <form id="invf" class="member" style="margin-top:.5rem"><div class="k">Invite a lead</div>
      <div class="grid g2" style="gap:.2rem .8rem"><label class="field"><span>Name</span><input type="text" name="name" required></label>
      <label class="field"><span>Email</span><input type="text" name="email" inputmode="email" required></label></div>
      <div class="field"><span>Owns (optional, a lead can own several)</span><div class="row">${l2.map(w => `<label class="tiny"><input type="checkbox" name="l2" value="${w.id}"> ${w.id} ${esc(w.name)}</label>`).join('')}</div></div>
      <div class="row"><button class="btn2 sm primary">Send invite email</button><span class="tiny muted">They get a link from Supabase, sign in from it and choose their own password.</span></div>
      <div class="err" id="inverr"></div></form>
    <h3 class="card-h" style="margin-top:1rem">L2 ownership <span class="tiny muted">a lead can own several</span></h3>
    <table class="t"><tbody>${l2.map(w => `<tr><td>${w.id} ${esc(w.name)}</td><td><select data-own="${w.id}"><option value="">Unassigned</option>${s.people.filter(p => p.active !== false).map(p => `<option value="${p.id}" ${w.owner === p.id ? 'selected' : ''}>${esc(p.name)}${p.role === 'pm' ? ' (PM)' : ''}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>
    <h3 class="card-h" style="margin-top:1rem">Charters (mini-contracts) <span class="grow"></span><select id="chsel">${l2.map(w => `<option value="${w.id}" ${w.id === ch.id ? 'selected' : ''}>${w.id} ${esc(w.name)}</option>`).join('')}</select></h3>
    <form id="chf"><p class="tiny muted">v${c.version || 1} · lead ${c.signedLead ? 'signed ' + M.fmt(c.signedLead) : 'not signed'} · PM ${c.signedPM ? 'signed ' + M.fmt(c.signedPM) : 'not signed'}. Editing makes a new version and asks both of you to sign again.</p>
      ${['scope', 'deliverables', 'acceptance', 'interfaces'].map(k => `<label class="field"><span>${k}</span><textarea name="${k}">${esc(c[k] || '')}</textarea></label>`).join('')}
      <div class="row"><button class="btn2 sm primary">Save as v${(c.version || 1) + 1}</button>${!c.signedPM ? '<button class="btn2 sm" type="button" id="pmsign">Sign as PM</button>' : ''}</div></form>
    <h3 class="card-h" style="margin-top:1rem">Data</h3>
    <div class="row"><button class="btn2 sm" id="exp">Export JSON</button><label class="btn2 sm">Import JSON<input type="file" id="imp" accept="application/json" hidden></label></div>
    <p class="tiny muted">Data lives in Supabase. Export is a backup you can import again later.</p></div>`;

  document.getElementById('later').innerHTML = ['Notifications|Email / Discord nudges when a check-in is due, a CR is decided, or an approved change moves your tasks.',
    'Risk register|Likelihood and impact scored separately, triggers with threshold + lead time, mitigations released from PM reserve (Siegel ch 9).',
    'Status report export|PDF / email of the end-of-cycle status report to the advisor and sponsors.']
    .map(x => { const [h, p] = x.split('|'); return `<div class="card placeholder"><span class="tag">Placeholder</span><h2>${h}</h2><p class="small">${p}</p></div>`; }).join('')
    + `<div class="card" style="grid-column:1/-1"><h2>Reminder outbox <span class="pill returned">would send</span><span class="grow"></span><span class="tiny muted">Supabase email later · default ${s.config.reminderDaysBefore} d before</span></h2>
      <div class="grid g2"><div><p class="k">Sent today or earlier (logged, not emailed)</p><ul class="list">${[...(s.outbox || [])].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8).map(e => `<li class="small"><b class="ui">${esc(e.subject)}</b><br><span class="muted">to ${esc(e.to)} · ${M.fmt(e.at)}</span></li>`).join('') || '<li class="muted small">Nothing yet.</li>'}</ul></div>
      <div><p class="k">Scheduled, next 2 weeks</p><table class="t"><tbody>${plan.filter(r => !sentKeys.has(r.key)).map(r => `<tr><td class="small">${esc(r.task)}</td><td class="small">${esc(r.name)}</td><td class="small">${M.fmt(r.sendOn)}</td></tr>`).join('') || '<tr><td class="muted small">Nothing scheduled.</td></tr>'}</tbody></table></div></div></div>`;

  wire(s, ch);
}

function personDetail(s, id, cur) {
  const today = M.todayDay();
  const row = t => { const o = M.ownerOfTask(s, t); return `<tr><td><b class="ui small">${esc(t.name)}</b>${t.pendingCR ? ' <span class="pill submitted">proposed</span>' : ''}</td><td class="small">${esc(M.taskWbs(s, t))}</td><td class="small">${esc(M.personName(s, o))}</td><td class="small">${M.fmt(cur[t.id].end)}${t.status !== 'done' && cur[t.id].end < today ? ' <b style="color:var(--risk)">late</b>' : ''}</td><td><span class="pill ${t.status}">${M.STATUS[t.status] || t.status}</span></td>`; };
  const m = (s.members || []).find(x => x.id === id);
  if (m) {
    const ts = M.memberTasks(s, m.id).sort((a, b) => cur[a.id].end - cur[b.id].end);
    return `<div class="org-detail"><div class="row"><h3 class="card-h" style="margin:0">${esc(m.name)}</h3><span class="tiny muted">member of ${(m.teams || []).map(t => esc(M.personName(s, t))).join(', ')}'s team${(m.teams || []).length > 1 ? 's' : ''}</span></div>
      <p class="small">${esc(m.description || '')}</p><p class="tiny muted">${esc(m.email || 'no email')}${m.phone ? ' · ' + esc(m.phone) : ''}</p>
      ${ts.length ? `<table class="t"><thead><tr><th>Assigned task</th><th>WBS</th><th>Lead</th><th>Due</th><th>Status</th><th>Reminder</th></tr></thead><tbody>${ts.map(t => { const a = t.assignees.find(x => x.memberId === m.id); return row(t) + `<td class="small">${a.remind ? a.daysBefore + ' d before' : 'off'}</td></tr>`; }).join('')}</tbody></table>` : '<p class="small muted">Nothing assigned yet.</p>'}</div>`;
  }
  const p = s.people.find(x => x.id === id);
  if (!p) return '';
  const l2 = M.ownedL2(s, p.id);
  const ts = s.tasks.filter(t => !t.milestone && M.ownerOfTask(s, t) === p.id && t.status !== 'done').sort((a, b) => cur[a.id].end - cur[b.id].end);
  const team = (s.members || []).filter(m => (m.teams || []).includes(p.id));
  const unassigned = ts.filter(t => !(t.assignees || []).length && cur[t.id].start <= today + 30).length;
  return `<div class="org-detail"><div class="row"><h3 class="card-h" style="margin:0">${esc(p.name)}</h3><span class="tiny muted">${esc(p.title || p.role)}</span></div>
    <p class="small">Owns ${l2.map(e => `<b>${e.id}</b> ${esc(e.name)}`).join(', ') || 'no L2 items'}${p.role === 'lead' ? ` · team of ${team.length}` : ''}${unassigned ? ` · <b style="color:var(--risk)">${unassigned} task${unassigned > 1 ? 's' : ''} starting within 30 days with nobody assigned</b>` : ''}</p>
    <table class="t"><thead><tr><th>Open task</th><th>WBS</th><th>Lead</th><th>Due</th><th>Status</th><th>Assigned</th></tr></thead><tbody>
    ${ts.slice(0, 12).map(t => row(t) + `<td class="small">${(t.assignees || []).map(a => esc((s.members || []).find(m => m.id === a.memberId)?.name || '?')).join(', ') || '<span class="muted">nobody</span>'}</td></tr>`).join('')}</tbody></table>
    ${ts.length > 12 ? `<p class="tiny muted">+ ${ts.length - 12} more later in the plan</p>` : ''}</div>`;
}

function wire(s, ch) {
  document.querySelectorAll('#org [data-person]').forEach(b => {
    b.onclick = () => { orgSel = orgSel === b.dataset.person ? null : b.dataset.person; render(); };
    b.onmouseenter = () => document.querySelectorAll(`#org [data-person="${b.dataset.person}"]`).forEach(x => x.classList.add('hl'));
    b.onmouseleave = () => document.querySelectorAll('#org .hl').forEach(x => x.classList.remove('hl'));
  });
  document.querySelectorAll('[data-prev]').forEach(b => b.onclick = () => { previewing = previewing === b.dataset.prev ? null : b.dataset.prev; sched.preview(previewing); render(); });
  document.querySelectorAll('[data-dec]').forEach(b => b.onclick = async () => {
    const id = b.dataset.id, dec = b.dataset.dec;
    const comment = document.querySelector(`[data-comment="${id}"]`).value.trim();
    if (dec !== 'approved' && !comment) return alert('Add a comment so the lead knows what to change.');
    await decideCR(id, dec, comment, user.id);
    if (previewing === id) { previewing = null; sched.preview(null); }
    toast(`${id} ${dec}${dec === 'approved' ? ': new baseline cut, remember to publish' : ''}`);
  });
  document.getElementById('rebase').onclick = async () => {
    const note = prompt('Baseline note', 'PM replan after review'); if (note === null) return;
    const v = await newBaseline(user.id, note);
    await store.addDecision({ by: user.id, title: `Baseline v${v} saved`, rationale: note, links: ['baseline v' + v] });
    toast(`Baseline v${v} saved`);
  };
  document.getElementById('publish-btn').onclick = async () => {
    await publishLatest(user.id, document.getElementById('pubnote').value.trim());
    toast('Public schedule updated');
  };
  document.getElementById('decf').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    await store.addDecision({ by: user.id, title: fd.get('title'), rationale: fd.get('why') || '', links: [] });
  };
  document.getElementById('cfgf').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    await store.setConfig({ reviewCycleDays: +fd.get('reviewCycleDays'), checkinIntervalDays: +fd.get('checkinIntervalDays'), slipThresholdDays: +fd.get('slipThresholdDays'), cycleStart: fd.get('cycleStart'), reminderDaysBefore: +fd.get('reminderDaysBefore'), projectStart: fd.get('projectStart'), projectEnd: fd.get('projectEnd') });
    sched.refresh(); toast('Settings saved');
  };
  document.querySelectorAll('[data-pname]').forEach(i => i.onchange = async () => { const p = s.people.find(x => x.id === i.dataset.pname); await store.savePerson({ ...p, name: i.value }); });
  document.querySelectorAll('[data-rmlead]').forEach(b => b.onclick = async () => {
    const id = b.dataset.rmlead;
    if (!confirm(`Remove ${M.personName(s, id)}? They can no longer sign in to HALO, and their L2 items go back to you.`)) return;
    for (const w of s.wbs.filter(x => x.owner === id)) await store.saveWbs({ ...w, owner: user.id });
    await store.deletePerson(id);
  });
  document.getElementById('invf').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, fd = new FormData(f), err = document.getElementById('inverr');
    const btn = f.querySelector('button'); btn.disabled = true; err.textContent = 'Sending…';
    try {
      await store.inviteLead({ email: fd.get('email').trim(), name: fd.get('name').trim(), l2s: fd.getAll('l2') });
      toast(`Invite sent to ${fd.get('email').trim()}`);
    } catch (x) { err.textContent = x.message; btn.disabled = false; }
  };
  document.querySelectorAll('[data-own]').forEach(sel => sel.onchange = async () => { const w = s.wbs.find(x => x.id === sel.dataset.own); await store.saveWbs({ ...w, owner: sel.value || null }); });
  document.getElementById('chsel').onchange = e => { charterSel = e.target.value; render(); };
  document.getElementById('chf').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    const c = ch.charter || {};
    await store.saveWbs({ ...ch, charter: { scope: fd.get('scope'), deliverables: fd.get('deliverables'), acceptance: fd.get('acceptance'), interfaces: fd.get('interfaces'), version: (c.version || 1) + 1, signedLead: null, signedPM: null } });
    toast('Charter saved; both signatures reset');
  };
  const ps = document.getElementById('pmsign');
  if (ps) ps.onclick = async () => { await store.saveWbs({ ...ch, charter: { ...ch.charter, signedPM: new Date().toISOString().slice(0, 10) } }); };
  document.getElementById('exp').onclick = async () => {
    const blob = new Blob([await store.exportJSON()], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `halo-data-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  };
  document.getElementById('imp').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { await store.importJSON(await f.text()); toast('Imported'); } catch (err) { alert('Import failed: ' + err.message); }
  };

}
function taskName(s, id) { const t = s.tasks.find(x => x.id === id); return t ? t.name : id; }

store.subscribe(render);
render();

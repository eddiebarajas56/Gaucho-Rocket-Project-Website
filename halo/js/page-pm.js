import { store, M, topbar, esc, toast, requireUser, decideCR, newBaseline, publishLatest, crSummary, impactHtml, gateName } from './common.js';
import { createSchedule } from './schedule.js';

const user = await requireUser('pm');
topbar(user, 'pm.html');
const app = document.getElementById('app');
app.innerHTML = `<main class="hx-main">
  <h1 class="hx-h1">PM console</h1>
  <p class="hx-sub">Review cycle, change requests, check-ins and the full editable plan. Leads propose; you decide in writing (Siegel 13.6).</p>
  <div id="kpis"></div>
  <div class="grid g-side"><div id="inbox"></div><div id="digest"></div></div>
  <div class="grid g2" style="margin-top:1rem"><div id="publish"></div><div id="report"></div></div>
  <div id="sched" style="margin:1rem 0"></div>
  <div class="grid g2"><div id="decisions"></div><div id="settings"></div></div>
  <div class="grid g3" style="margin-top:1rem" id="later"></div>
</main>`;

const sched = createSchedule(document.getElementById('sched'), { mode: 'pm', user, store, title: 'Program schedule (editable)' });
let previewing = null;
sched.on('preview', id => { previewing = id; render(); });
let charterSel = '1.1';

async function render() {
  const s = await store.snapshot();
  const today = M.todayDay();
  const cur = M.computeSchedule(s.tasks, {}, s.config.projectStart);
  const leads = s.people.filter(p => p.role === 'lead');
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
    <div class="kpi ${slips.length ? 'warn' : 'good'}"><b>${slips.length}</b><span>gates moved vs baseline v${latest?.version}${slips.length ? ': ' + slips.map(g => `${esc(g.type === 'MS' ? 'hop' : g.type)} ${g.slip > 0 ? '+' : ''}${g.slip}d`).join(', ') : ''}</span></div>
    <div class="kpi ${latest && latest.version > pubV ? 'gold' : 'good'}"><b>v${pubV} → v${latest?.version}</b><span>${latest && latest.version > pubV ? 'unpublished baseline' : 'public is up to date'}</span></div></div>`;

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

  // Publish
  const pubGates = s.published ? Object.fromEntries(s.published.gates.map(g => [g.id, g.date])) : {};
  document.getElementById('publish').innerHTML = `<div class="card"><h2>Baseline & publish</h2>
    <p class="small">Approved baseline: <b>v${latest.version}</b> (${M.fmt(latest.at)}, ${esc(latest.note)}). Public shows <b>v${pubV}</b>${s.published ? ` since ${M.fmt(s.published.at)}` : ''}.</p>
    <table class="t"><thead><tr><th>Gate</th><th>Public</th><th>Baseline v${latest.version}</th><th>Current</th></tr></thead><tbody>
    ${s.tasks.filter(t => t.milestone).sort((a, b) => cur[a.id].end - cur[b.id].end).map(g => {
      const b = latest.tasks[g.id] ? M.toDay(latest.tasks[g.id].end) : null, c = cur[g.id].end, p = pubGates[g.id] ? M.toDay(pubGates[g.id]) : null;
      return `<tr><td>${esc(gateName(s, g.id))} <span class="tiny muted">${esc(g.gateType === 'MS' ? '' : g.name)}</span></td><td>${p ? M.fmt(p) : '–'}</td><td>${b ? M.fmt(b) : '–'}${p && b && b !== p ? ` <b style="color:var(--risk)">${b - p > 0 ? '+' : ''}${b - p}d</b>` : ''}</td><td>${M.fmt(c)}${b && c !== b ? ` <b style="color:var(--risk)">${c - b > 0 ? '+' : ''}${c - b}d</b>` : ''}</td></tr>`;
    }).join('')}</tbody></table>
    <p class="tiny muted">Current = live prediction including your direct edits and lead updates. Approving a CR cuts a new baseline automatically.</p>
    <label class="field"><span>Public note</span><input type="text" id="pubnote" style="width:100%" placeholder="e.g. Injector design iteration moves engine testing a week"></label>
    <div class="row"><button class="btn2" id="rebase">Save current plan as baseline v${latest.version + 1}</button>
      <button class="btn2 primary" id="publish-btn" ${latest.version > pubV ? '' : 'disabled'}>Publish baseline v${latest.version}</button></div></div>`;

  // Status report (auto-draft)
  const atRisk = s.tasks.filter(t => t.status === 'at_risk');
  const nr = M.nextReview(s, today);
  document.getElementById('report').innerHTML = `<div class="card"><h2>Status report draft <span class="grow"></span><span class="tiny muted">end of cycle · Siegel 11.3.5</span></h2>
    <p class="small"><b class="ui">Next lead review:</b> ${M.fmt(nr, { weekday: 'short', month: 'short', day: 'numeric' })} (every ${s.config.reviewCycleDays} days). Agenda: metrics → schedule → budget → risks → decisions.</p>
    <p class="small"><b class="ui">Key variances:</b> ${slips.length ? slips.map(g => `${esc(g.type === 'MS' ? g.name : g.type)} ${g.slip > 0 ? '+' : ''}${g.slip} d vs baseline`).join('; ') : 'none; all gates holding.'}</p>
    <p class="small"><b class="ui">Predicted first hop:</b> ${M.fmtY(cur['G-HOP'] ? cur['G-HOP'].end : 0)}${cur['G-HOP'] ? ` (pessimistic chain end ${M.fmt(Math.max(...Object.values(cur).map(x => x.pend)))})` : ''}.</p>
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
  document.getElementById('settings').innerHTML = `<div class="card"><h2>Settings</h2>
    <form id="cfgf"><div class="grid g2" style="gap:.2rem 1rem">
      <label class="field"><span>Review cycle (days)</span><input type="number" min="1" name="reviewCycleDays" value="${s.config.reviewCycleDays}"></label>
      <label class="field"><span>Check-in every (days)</span><input type="number" min="1" name="checkinIntervalDays" value="${s.config.checkinIntervalDays}"></label>
      <label class="field"><span>Slip threshold for in-person review (days)</span><input type="number" min="1" name="slipThresholdDays" value="${s.config.slipThresholdDays}"></label>
      <label class="field"><span>Review cycle starts</span><input type="date" name="cycleStart" value="${s.config.cycleStart}"></label>
      <label class="field"><span>Schedule window start</span><input type="date" name="projectStart" value="${s.config.projectStart}"></label>
      <label class="field"><span>Schedule window end</span><input type="date" name="projectEnd" value="${s.config.projectEnd}"></label>
    </div><button class="btn2 sm primary">Save settings</button></form>
    <h3 class="card-h" style="margin-top:1rem">Lead roster</h3>
    <table class="t"><thead><tr><th>Name</th><th>Username</th><th></th></tr></thead><tbody>
    ${leads.map(l => `<tr><td><input type="text" value="${esc(l.name)}" data-pname="${l.id}"></td><td class="small">${esc(l.username)} / halo</td><td><button class="btn2 sm danger" data-rmlead="${l.id}">Remove</button></td></tr>`).join('')}
    </tbody></table><button class="btn2 sm" id="addlead" style="margin-top:.4rem">+ Add lead</button>
    <h3 class="card-h" style="margin-top:1rem">L2 ownership <span class="tiny muted">a lead can own several</span></h3>
    <table class="t"><tbody>${l2.map(w => `<tr><td>${w.id} ${esc(w.name)}</td><td><select data-own="${w.id}">${s.people.map(p => `<option value="${p.id}" ${w.owner === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>
    <h3 class="card-h" style="margin-top:1rem">Charters (mini-contracts) <span class="grow"></span><select id="chsel">${l2.map(w => `<option value="${w.id}" ${w.id === ch.id ? 'selected' : ''}>${w.id} ${esc(w.name)}</option>`).join('')}</select></h3>
    <form id="chf"><p class="tiny muted">v${c.version || 1} · lead ${c.signedLead ? 'signed ' + M.fmt(c.signedLead) : 'not signed'} · PM ${c.signedPM ? 'signed ' + M.fmt(c.signedPM) : 'not signed'}. Editing makes a new version and asks both of you to sign again.</p>
      ${['scope', 'deliverables', 'acceptance', 'interfaces'].map(k => `<label class="field"><span>${k}</span><textarea name="${k}">${esc(c[k] || '')}</textarea></label>`).join('')}
      <div class="row"><button class="btn2 sm primary">Save as v${(c.version || 1) + 1}</button>${!c.signedPM ? '<button class="btn2 sm" type="button" id="pmsign">Sign as PM</button>' : ''}</div></form>
    <h3 class="card-h" style="margin-top:1rem">Data</h3>
    <div class="row"><button class="btn2 sm" id="exp">Export JSON</button><label class="btn2 sm">Import JSON<input type="file" id="imp" accept="application/json" hidden></label><button class="btn2 sm danger" id="reset">Reset demo data</button></div>
    <p class="tiny muted">Everything lives in this browser's localStorage for the preview. The store module is built to swap to Supabase later.</p></div>`;

  document.getElementById('later').innerHTML = ['Notifications|Email / Discord nudges when a check-in is due, a CR is decided, or an approved change moves your tasks.',
    'Risk register|Likelihood and impact scored separately, triggers with threshold + lead time, mitigations released from PM reserve (Siegel ch 9).',
    'Real sign-in|Supabase email + password auth with roles enforced by row rules. This preview uses fake demo passwords.']
    .map(x => { const [h, p] = x.split('|'); return `<div class="card placeholder"><span class="tag">Placeholder</span><h2>${h}</h2><p class="small">${p}</p></div>`; }).join('');

  wire(s, ch);
}

function wire(s, ch) {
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
    await store.setConfig({ reviewCycleDays: +fd.get('reviewCycleDays'), checkinIntervalDays: +fd.get('checkinIntervalDays'), slipThresholdDays: +fd.get('slipThresholdDays'), cycleStart: fd.get('cycleStart'), projectStart: fd.get('projectStart'), projectEnd: fd.get('projectEnd') });
    sched.refresh(); toast('Settings saved');
  };
  document.querySelectorAll('[data-pname]').forEach(i => i.onchange = async () => { const p = s.people.find(x => x.id === i.dataset.pname); await store.savePerson({ ...p, name: i.value }); });
  document.querySelectorAll('[data-rmlead]').forEach(b => b.onclick = async () => {
    const id = b.dataset.rmlead;
    if (!confirm(`Remove ${M.personName(s, id)}? Their L2 items go back to you.`)) return;
    for (const w of s.wbs.filter(x => x.owner === id)) await store.saveWbs({ ...w, owner: user.id });
    await store.deletePerson(id);
  });
  document.getElementById('addlead').onclick = async () => {
    const n = Math.max(0, ...s.people.map(p => +String(p.username).replace(/\D/g, '') || 0)) + 1;
    const name = prompt('Lead name', 'Lead ' + n); if (!name) return;
    await store.savePerson({ id: 'lead' + n, name, title: 'Subteam lead', role: 'lead', username: 'lead' + n, password: 'halo' });
    toast(`Added ${name}: username lead${n}, password halo`);
  };
  document.querySelectorAll('[data-own]').forEach(sel => sel.onchange = async () => { const w = s.wbs.find(x => x.id === sel.dataset.own); await store.saveWbs({ ...w, owner: sel.value }); });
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
  document.getElementById('reset').onclick = async () => { if (confirm('Reset all demo data to the seed?')) { await store.reset(); toast('Demo data reset'); } };
}
function taskName(s, id) { const t = s.tasks.find(x => x.id === id); return t ? t.name : id; }

store.subscribe(render);
render();

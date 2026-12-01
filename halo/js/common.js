// Shared page chrome, auth guard and domain actions built on store.js.
import * as store from './store.js';
import * as M from './model.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);

export async function requireUser(role) {
  const u = await store.currentUser();
  const go = h => { location.href = h; throw new Error('redirect'); };
  if (!u || !u.active) go('index.html');
  if (!u.password_set) go('set-password.html');
  if (role && u.role !== role) go(u.role === 'pm' ? 'pm.html' : 'lead.html');
  return u;
}

export function topbar(user, active) {
  const links = user && user.role === 'pm'
    ? [['pm.html', 'PM console'], ['public.html', 'Public view']]
    : user ? [['lead.html', 'My page'], ['public.html', 'Public view']] : [['public.html', 'Public schedule'], ['index.html', 'Team sign-in']];
  const bar = document.createElement('header');
  bar.className = 'hx-bar';
  bar.innerHTML = `<a class="brand" href="../halo.html" title="Back to the Halo page"><img src="../images/logo1_vert_UCSB_white.png" alt="Gaucho Rocket Project">HALO</a>
    <nav>${links.map(([h, l]) => `<a href="${h}" ${active === h ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
    <span class="who">${user ? `signed in as <b>${esc(user.name)}</b> <button id="signout">Sign out</button>` : ''}</span>`;
  document.body.prepend(bar);
  const so = bar.querySelector('#signout');
  if (so) so.onclick = async () => { await store.signOut(); location.href = 'index.html'; };
}

window.addEventListener('unhandledrejection', e => {
  const m = e.reason && e.reason.message;
  if (m && m !== 'redirect') toast('Could not save: ' + m);
});

export function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

// ---------- domain actions ----------
/** Approve a CR: apply to the plan, cut a new baseline version, log the decision. */
export async function decideCR(crId, decision, comment, pmId) {
  const s = await store.snapshot();
  const cr = s.changeRequests.find(c => c.id === crId);
  if (!cr || cr.state !== 'submitted') return;
  const impact = M.impactOf(s, M.crPatch([cr]), cr.leadId);
  const now = new Date().toISOString();
  await store.saveChangeRequest({ ...cr, state: decision, comment, decidedAt: now, impact: { gates: impact.gates, leads: impact.leads } });
  const verb = { approved: 'approved', returned: 'returned for revision', rejected: 'rejected' }[decision];
  let links = [cr.id];
  const adds = cr.adds || [];
  const recs = a => (s[a.coll] || []).find(x => x.id === a.id);
  if (decision === 'approved') {
    for (const a of adds) { const r = recs(a); if (r) { const { pendingCR, draftBy, ...clean } = r; await store.save(a.coll, clean); } }
  } else if (decision === 'rejected') {
    for (const a of adds.filter(a => a.coll === 'tasks')) await store.deleteTask(a.id);
    for (const a of adds.filter(a => a.coll === 'workPackages')) await store.deleteWorkPackage(a.id);
    for (const a of adds.filter(a => a.coll === 'wbs')) await store.deleteWbs(a.id);
  } else if (decision === 'returned') {
    // back into the lead's draft so they can revise and resubmit
    for (const a of adds) { const r = recs(a); if (r) await store.save(a.coll, { ...r, pendingCR: 'draft' }); }
  }
  if (decision === 'approved') {
    for (const c of cr.changes) {
      const t = s.tasks.find(x => x.id === c.taskId);
      if (t) await store.saveTask({ ...t, start: c.after.start, dur: c.after.dur });
    }
    const v = await newBaseline(pmId, `${cr.id} approved`, [cr.id], M.crPatch([cr]));
    links.push('baseline v' + v);
  }
  const gateTxt = impact.gates.length ? ' Gate impact: ' + impact.gates.map(g => `${gateName(s, g.id)} ${g.days > 0 ? '+' : ''}${g.days} d`).join(', ') + '.' : ' No gate impact.';
  await store.addDecision({ by: pmId, title: `${cr.id} ${verb} (${M.personName(s, cr.leadId)})`, rationale: (comment || 'No comment.') + gateTxt, links });
}

/** New baseline version. With crPatch: previous baseline + the approved change only.
 *  Without: the PM re-baselines to the current plan. */
export async function newBaseline(pmId, note, crIds = [], crPatch = null) {
  const s = await store.snapshot();
  s.tasks = s.tasks.filter(t => !t.pendingCR); // proposals never enter a baseline
  const prev = s.baselines[s.baselines.length - 1];
  const version = (prev?.version || 0) + 1;
  let inputs;
  if (crPatch && prev && prev.inputs) {
    inputs = { ...M.planInputs(s.tasks), ...prev.inputs };
    for (const [id, p] of Object.entries(crPatch)) inputs[id] = { ...inputs[id], ...p };
  } else inputs = M.planInputs(s.tasks);
  const sched = M.scheduleFromInputs(s.tasks, inputs, {}, s.config.projectStart);
  await store.addBaseline({ version, at: new Date().toISOString(), by: pmId, note, crIds, inputs, tasks: M.snapshotTimes(sched) });
  return version;
}

/** Queue every reminder that is due today. Preview: logs "would send" instead of emailing. */
export async function runReminders() {
  const s = await store.snapshot();
  const due = M.dueReminders(s);
  for (const r of due) {
    if (!r.to) continue;
    await store.sendEmail({ key: r.key, to: r.to, memberId: r.memberId, taskId: r.taskId,
      subject: `HALO reminder: "${r.task}" due ${M.fmt(r.due, { weekday: 'short', month: 'short', day: 'numeric' })}`,
      body: `Hi ${r.name},\n\nThis is a reminder that "${r.task}" is due ${M.fmtY(r.due)}. If the date is at risk, tell your lead so they can update the plan.\n\nHALO team tool` });
  }
  return due.length;
}

export async function publishLatest(pmId, note) {
  const s = await store.snapshot();
  const base = s.baselines[s.baselines.length - 1];
  const snap = M.rollupPublic(s, base, new Date().toISOString(), note);
  await store.setPublished(snap);
  await store.addDecision({ by: pmId, title: `Published baseline v${base.version} to the public schedule`, rationale: note || 'Routine publish after review.', links: ['baseline v' + base.version] });
}

export async function submitCheckin(leadId, items, note) {
  const s = await store.snapshot();
  for (const it of items) {
    const t = s.tasks.find(x => x.id === it.taskId);
    if (!t) continue;
    const status = it.status === 'done' ? 'done' : it.status === 'at_risk' ? 'at_risk' : 'in_progress';
    await store.saveTask({ ...t, status, pct: it.status === 'done' ? 100 : Math.max(0, Math.min(100, +it.pct || 0)) });
  }
  await store.addCheckin({ leadId, items, note });
}

export function gateName(s, id) { const t = s.tasks.find(x => x.id === id); return t ? (t.gateType === 'MS' ? t.name : t.gateType) : id; }
export function crSummary(s, cr) {
  return cr.changes.map(c => {
    const t = s.tasks.find(x => x.id === c.taskId);
    const parts = [];
    if ((c.after.start || null) !== (c.before.start || null)) parts.push(`start ${c.before.start ? M.fmt(c.before.start) : 'from links'} → ${c.after.start ? M.fmt(c.after.start) : 'from links'}`);
    if (M.expDur(c.after.dur) !== M.expDur(c.before.dur)) parts.push(`duration ${M.expDur(c.before.dur)} → ${M.expDur(c.after.dur)} d`);
    return `<b>${esc(t ? t.name : c.taskId)}</b>: ${parts.join(', ') || 'estimate spread changed'}`;
  }).concat((cr.adds || []).map(a => {
    const r = (s[a.coll] || []).find(x => x.id === a.id);
    const kind = { wbs: 'component', workPackages: 'work package', tasks: 'task' }[a.coll];
    const where = a.coll === 'wbs' && r ? ` (${esc(r.id)} under ${esc(r.parent)})` : a.coll === 'workPackages' && r ? ` (${esc(M.phaseOf(s.config, r.phase).name)} under ${esc(r.wbsId)})` : '';
    return `<b>Add ${kind}</b>: ${esc(r ? r.name : a.name)}${where}`;
  })).join('<br>');
}
export function impactHtml(s, impact) {
  if (!impact) return '';
  const g = impact.gates.length ? impact.gates.map(x => `<span class="slip">${esc(gateName(s, x.id))} ${x.days > 0 ? '+' : ''}${x.days} d</span>`).join(', ') : 'no gate moves';
  const l = impact.leads.length ? 'touches ' + impact.leads.map(x => esc(M.personName(s, x))).join(', ') : 'no other leads affected';
  return `<div class="impact">Impact: ${g} · ${l}</div>`;
}
export { store, M };

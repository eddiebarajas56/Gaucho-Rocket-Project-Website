import { store, M, topbar, esc, toast, requireUser, submitCheckin, crSummary, impactHtml, gateName, runReminders } from './common.js';
import { createSchedule } from './schedule.js';
import { createWbsEditor } from './wbs-editor.js';

const user = await requireUser('lead');
topbar(user, 'lead.html');
const app = document.getElementById('app');
app.innerHTML = `<main class="hx-main"><div id="top"></div><div id="checkin"></div>
  <div id="sched" style="margin:1rem 0"></div><div id="team" style="margin-bottom:1rem"></div><div id="wbsed" style="margin-bottom:1rem"></div><div id="bottom"></div></main>`;
await runReminders();

const sched = createSchedule(document.getElementById('sched'), { mode: 'lead', user, store, title: 'My part of the schedule' });
sched.on('cr', cr => toast(`${cr.id} sent to the PM for review`));
createWbsEditor(document.getElementById('wbsed'), { store, toast, user });

let showCheckin = false;
let editing = null; // member id being edited, or 'new'
async function render() {
  const s = await store.snapshot();
  const me = s.people.find(p => p.id === user.id);
  const mine = M.ownedL2(s, user.id);
  const cur = M.computeSchedule(s.tasks, {}, s.config.projectStart);
  const today = M.todayDay();
  const myTasks = s.tasks.filter(t => !t.milestone && M.ownerOfTask(s, t) === user.id);
  const active = myTasks.filter(t => t.status !== 'done' && cur[t.id].start <= today + 14).sort((a, b) => cur[a.id].start - cur[b.id].start);
  const ck = M.checkinStatus(s, user.id, today);
  const n = s.config.checkinIntervalDays;

  // gates that my tasks feed (directly or through chains)
  const feeds = new Set();
  const myIds = new Set(myTasks.map(t => t.id));
  const reach = (id, seen = new Set()) => { if (seen.has(id)) return false; seen.add(id); const t = s.tasks.find(x => x.id === id); return ((t && t.deps) || []).some(d => myIds.has(d) || reach(d, seen)); };
  s.tasks.filter(t => t.milestone).forEach(g => { if (reach(g.id)) feeds.add(g.id); });
  const slips = Object.fromEntries(M.baselineGateSlips(s).map(g => [g.id, g.slip]));
  const upcoming = myTasks.filter(t => t.status !== 'done' && cur[t.id].end >= today).sort((a, b) => cur[a.id].end - cur[b.id].end).slice(0, 6);

  document.getElementById('top').innerHTML = `
    <h1 class="hx-h1">${esc(me.name)} · ${mine.map(m => esc(m.name)).join(' + ') || 'no L2 items assigned yet'}</h1>
    <p class="hx-sub">Your WBS items, dates, check-ins and change requests. You can't move the approved plan directly: drag your bars to draft a change, then justify it for the PM.</p>
    ${ck.due ? `<div class="banner"><span>⚠ <b>Check-in due${ck.missed ? ` (${ck.missed} missed)` : ' today'}</b> · every ${n} days · ${active.length} active task${active.length === 1 ? '' : 's'} need a status. Date changes need a justification.</span><span class="grow"></span><button class="btn2 dark" id="start-ck">Start check-in</button></div>`
      : `<div class="banner ok"><span>✓ ${ck.last ? `Checked in ${M.fmt(ck.last.at)}.` : 'No check-ins needed yet.'} Next check-in due <b>${M.fmt(ck.nextDue, { weekday: 'short', month: 'short', day: 'numeric' })}</b>.</span><span class="grow"></span><button class="btn2" id="start-ck">Check in early</button></div>`}
    <div class="grid g3">
      <div class="card"><h2>My responsibilities</h2>
        ${mine.map(el => { const c = el.charter || {}; return `<div style="margin-bottom:.8rem">
          <div class="row"><b class="ui">${el.id} ${esc(el.name)}</b>
          ${c.signedLead && c.signedPM ? `<span class="pill on_track">charter v${c.version} signed</span>` : `<span class="pill at_risk">charter v${c.version || 1} unsigned</span>`}</div>
          <p class="small"><span class="k">Scope</span><br>${esc(c.scope)}</p>
          <p class="small"><span class="k">Deliverables</span><br>${esc(c.deliverables)}</p>
          <p class="small"><span class="k">Acceptance</span><br>${esc(c.acceptance)}</p>
          <p class="small"><span class="k">Interfaces</span><br>${esc(c.interfaces)}</p>
          ${!c.signedLead ? `<button class="btn2 sm primary" data-sign="${el.id}">Sign charter</button> <span class="tiny muted">Negotiated with the PM, not imposed (Siegel 6.1)</span>` : `<p class="tiny muted">Signed by you ${M.fmt(c.signedLead)}${c.signedPM ? `, PM ${M.fmt(c.signedPM)}` : ', waiting on PM'}</p>`}
        </div>`; }).join('') || '<p class="small muted">The PM hasn\'t assigned you any WBS items yet. Once they do, your items, charter and schedule show up here.</p>'}
      </div>
      <div class="card"><h2>Due dates & gates</h2>
        <table class="t"><thead><tr><th>Next deliverables</th><th>Due</th></tr></thead><tbody>
        ${upcoming.map(t => `<tr><td><a href="#sched" data-sel="${t.id}">${esc(t.name)}</a>${t.ladder ? ' <span class="tiny muted">test</span>' : ''}</td><td>${M.fmt(cur[t.id].end)}</td></tr>`).join('')}
        </tbody></table>
        <table class="t" style="margin-top:.8rem"><thead><tr><th>Gates your work feeds</th><th>Date</th></tr></thead><tbody>
        ${s.tasks.filter(t => t.milestone && feeds.has(t.id)).sort((a, b) => cur[a.id].end - cur[b.id].end).map(g => `<tr><td>${esc(g.gateType === 'MS' ? '' : g.gateType + ' ')}${esc(g.name)}</td><td>${M.fmt(cur[g.id].end)}${slips[g.id] ? ` <b style="color:var(--risk)">${slips[g.id] > 0 ? '+' : ''}${slips[g.id]} d</b>` : ''} <span class="tiny muted">(in ${Math.round((cur[g.id].end - today) / 7)} wk)</span></td></tr>`).join('')}
        </tbody></table>
        <p class="tiny muted">Gate dates are outputs of the task network, not inputs (Siegel 11.3.2).</p>
      </div>
      <div class="card"><h2>Review rhythm</h2>
        <p class="small">Next lead review: <b>${M.fmt(M.nextReview(s, today), { weekday: 'short', month: 'short', day: 'numeric' })}</b> (every ${s.config.reviewCycleDays} days).</p>
        <p class="small"><span class="k">Bring to the review</span></p>
        <ol class="small" style="padding-left:1.1rem;margin:.2rem 0">
          <li>Metric / TPM updates (e.g. Cd, Pc stability, mass)</li>
          <li>Remaining 3-point estimates for active tasks</li>
          <li>Variance explanation if a gate moved more than ${s.config.slipThresholdDays} days</li>
          <li>New risks or issues and their triggers</li></ol>
        <div class="placeholder card" style="margin-top:.7rem;padding:.6rem .7rem"><span class="tag">Placeholder</span><p class="small">Metrics / TPM time series and risk register entries for your items will live here.</p></div>
      </div>
    </div>`;

  // check-in form
  const ckEl = document.getElementById('checkin');
  ckEl.innerHTML = showCheckin ? `<form class="card" id="ckf" style="margin-top:1rem"><h2>Check-in · ${M.fmt(today, { weekday: 'long', month: 'short', day: 'numeric' })}<span class="grow"></span><span class="tiny muted">about a minute</span></h2>
    ${active.length ? `<table class="t"><thead><tr><th>Active task</th><th>Dates</th><th>Status</th><th>% done</th><th>Note</th></tr></thead><tbody>
    ${active.map(t => `<tr><td><b class="ui">${esc(t.name)}</b>${t.pass ? `<div class="tiny muted">Pass: ${esc(t.pass)}</div>` : ''}</td><td class="small">${M.fmt(cur[t.id].start)} → ${M.fmt(cur[t.id].end)}</td>
      <td class="small" style="white-space:nowrap">${['on_track', 'at_risk', 'done'].map(k => `<label style="margin-right:.5rem"><input type="radio" name="st-${t.id}" value="${k}" ${(t.status === k || (k === 'on_track' && !['at_risk', 'done'].includes(t.status))) ? 'checked' : ''}> ${M.STATUS[k]}</label>`).join('')}</td>
      <td><input type="number" name="pct-${t.id}" min="0" max="100" value="${t.pct || 0}" style="width:4.5rem"></td>
      <td><input type="text" name="note-${t.id}" placeholder="optional" style="width:100%"></td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">No active tasks in the next two weeks.</p>'}
    <label class="field"><span>Anything the PM should know? (blockers, new risks)</span><textarea name="note"></textarea></label>
    <div class="row"><button class="btn2 primary" type="submit">Submit check-in</button><button class="btn2" type="button" id="ck-cancel">Cancel</button>
    <span class="tiny muted">Need to move dates? Drag your bars below instead; that becomes a change request.</span></div></form>` : '';
  const ckf = document.getElementById('ckf');
  if (ckf) {
    ckf.onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(ckf);
      const items = active.map(t => ({ taskId: t.id, status: fd.get('st-' + t.id), pct: +fd.get('pct-' + t.id), note: fd.get('note-' + t.id) || '' }));
      await submitCheckin(user.id, items, fd.get('note') || '');
      showCheckin = false; render(); toast('Check-in sent to the PM digest');
    };
    document.getElementById('ck-cancel').onclick = () => { showCheckin = false; render(); };
  }

  // team
  const team = (s.members || []).filter(m => (m.teams || []).includes(user.id)).sort((a, b) => a.name.localeCompare(b.name));
  const others = (s.members || []).filter(m => !(m.teams || []).includes(user.id));
  const plan = M.reminderPlan(s).filter(r => team.some(m => m.id === r.memberId) && r.sendOn <= today + 14);
  const sentMine = (s.outbox || []).filter(e => team.some(m => m.id === e.memberId)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);
  const sent = new Set((s.outbox || []).map(e => e.key));
  const form = m => `<form class="member" data-mform="${m ? m.id : 'new'}">
      <div class="grid g2" style="gap:.2rem .8rem">
      <label class="field"><span>Name</span><input type="text" name="name" required value="${esc(m?.name || '')}"></label>
      <label class="field"><span>Email</span><input type="text" name="email" value="${esc(m?.email || '')}" placeholder="for reminders"></label>
      <label class="field"><span>Phone</span><input type="text" name="phone" value="${esc(m?.phone || '')}"></label>
      <label class="field"><span>Description</span><input type="text" name="description" value="${esc(m?.description || '')}" placeholder="role, skills, availability"></label></div>
      <div class="row"><button class="btn2 sm primary">${m ? 'Save' : 'Add to my team'}</button><button class="btn2 sm" type="button" data-mcancel>Cancel</button></div></form>`;
  document.getElementById('team').innerHTML = `<div class="grid g-side">
    <div class="card"><h2>My team <span class="pill returned">${team.length}</span><span class="grow"></span><button class="btn2 sm primary" data-madd>+ Add member</button></h2>
      <p class="small muted">Internal profiles for your subteam (no logins). The PM sees them on the org chart. Assign people to tasks by clicking a bar in your schedule.</p>
      ${editing === 'new' ? form(null) : ''}
      ${team.map(m => editing === m.id ? form(m) : `<div class="member"><div class="row"><b>${esc(m.name)}</b>
          ${(m.teams || []).filter(t => t !== user.id).map(t => `<span class="pill returned">also ${esc(M.personName(s, t))}</span>`).join(' ')}
          <span class="grow"></span><button class="btn2 sm" data-medit="${m.id}">Edit</button><button class="btn2 sm danger" data-mrm="${m.id}">Remove</button></div>
        ${m.description ? `<div class="d">${esc(m.description)}</div>` : ''}
        <div class="tiny muted">${m.email ? esc(m.email) : 'no email (no reminders)'}${m.phone ? ' · ' + esc(m.phone) : ''}</div>
        ${(() => { const ts = M.memberTasks(s, m.id).filter(t => !t.milestone); return ts.length ? `<ul class="tasks">${ts.map(t => { const a = t.assignees.find(x => x.memberId === m.id); return `<li><a href="#sched" data-sel="${t.id}">${esc(t.name)}</a> · due ${M.fmt(cur[t.id].end)} · ${a.remind ? `remind ${a.daysBefore} d before` : 'no reminder'}${t.status === 'done' ? ' · ✓' : ''}</li>`; }).join('')}</ul>` : '<div class="tiny muted">No tasks assigned yet.</div>'; })()}
      </div>`).join('')}
      ${others.length ? `<div class="row" style="margin-top:.5rem"><select id="mexisting"><option value="">Add someone from another team…</option>${others.map(m => `<option value="${m.id}">${esc(m.name)} (${(m.teams || []).map(t => esc(M.personName(s, t))).join(', ')})</option>`).join('')}</select><button class="btn2 sm" id="mexadd">Add</button></div>` : ''}
    </div>
    <div class="card"><h2>Reminders <span class="grow"></span><span class="tiny muted">default ${s.config.reminderDaysBefore} d before</span></h2>
      <p class="small muted">Email reminders for assigned tasks. In this preview nothing is sent: each one is logged as "would send" (Supabase email later).</p>
      <table class="t"><thead><tr><th>Next 2 weeks</th><th>To</th><th>Send</th></tr></thead><tbody>
      ${plan.map(r => `<tr><td class="small">${esc(r.task)} <span class="tiny muted">due ${M.fmt(r.due)}</span></td><td class="small">${esc(r.name)}${r.to ? '' : ' <span class="tiny muted">(no email)</span>'}</td><td class="small">${sent.has(r.key) ? '<span class="pill on_track">would send ✓</span>' : M.fmt(Math.max(r.sendOn, today))}</td></tr>`).join('') || '<tr><td colspan="3" class="muted small">Nothing scheduled.</td></tr>'}
      </tbody></table>
      ${sentMine.length ? `<p class="k" style="margin-top:.7rem">Would-send log</p><ul class="list">${sentMine.map(e => `<li class="small"><b class="ui">${esc(e.subject)}</b><br><span class="muted">to ${esc(e.to)} · ${M.fmt(e.at)}</span></li>`).join('')}</ul>` : ''}
    </div></div>`;

  // history
  const myCk = s.checkins.filter(c => c.leadId === user.id).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  const myCr = s.changeRequests.filter(c => c.leadId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  document.getElementById('bottom').innerHTML = `<div class="grid g2">
    <div class="card"><h2>My change requests</h2>${myCr.length ? myCr.map(cr => `<div class="cr"><h3>${cr.id} <span class="pill ${cr.state}">${cr.state}</span><span class="grow"></span><span class="tiny muted">${M.fmt(cr.createdAt)}</span></h3>
      <div class="small">${crSummary(s, cr)}</div><blockquote>${esc(M.REASONS[cr.reason] || cr.reason)}: ${esc(cr.justification)}</blockquote>
      ${impactHtml(s, cr.impact || M.impactOf(s, M.crPatch([cr]), cr.leadId))}
      ${cr.comment ? `<p class="small"><b>PM:</b> ${esc(cr.comment)}</p>` : ''}</div>`).join('') : '<p class="muted">None yet.</p>'}</div>
    <div class="card"><h2>My check-ins</h2><ul class="list">${myCk.map(c => `<li class="small"><b class="ui">${M.fmt(c.at, { weekday: 'short', month: 'short', day: 'numeric' })}</b> · ${c.items.length} task${c.items.length === 1 ? '' : 's'}
      ${c.items.map(i => `<span class="pill ${i.status}">${esc(nameOf(s, i.taskId))}: ${M.STATUS[i.status] || i.status}</span>`).join(' ')}${c.note ? `<div class="muted">${esc(c.note)}</div>` : ''}</li>`).join('') || '<li class="muted">No check-ins yet.</li>'}</ul></div></div>`;

  const sc = document.getElementById('start-ck');
  if (sc) sc.onclick = () => { showCheckin = true; render().then(() => document.getElementById('ckf')?.scrollIntoView({ behavior: 'smooth' })); };
  document.querySelectorAll('[data-sign]').forEach(b => b.onclick = async () => {
    const el = s.wbs.find(w => w.id === b.dataset.sign);
    await store.saveWbs({ ...el, charter: { ...el.charter, signedLead: new Date().toISOString().slice(0, 10) } });
    toast('Charter signed');
  });
  document.querySelectorAll('[data-sel]').forEach(a => a.onclick = () => sched.select(a.dataset.sel));
  const madd = document.querySelector('[data-madd]'); if (madd) madd.onclick = () => { editing = 'new'; render(); };
  document.querySelectorAll('[data-medit]').forEach(b => b.onclick = () => { editing = b.dataset.medit; render(); });
  document.querySelectorAll('[data-mcancel]').forEach(b => b.onclick = () => { editing = null; render(); });
  document.querySelectorAll('[data-mform]').forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(f), id = f.dataset.mform;
    const prev = id === 'new' ? { teams: [user.id] } : s.members.find(m => m.id === id);
    editing = null;
    await store.saveMember({ ...prev, name: fd.get('name').trim(), email: fd.get('email').trim(), phone: fd.get('phone').trim(), description: fd.get('description').trim(), createdBy: prev.createdBy || user.id });
    toast(id === 'new' ? 'Added to your team' : 'Profile saved');
  });
  document.querySelectorAll('[data-mrm]').forEach(b => b.onclick = async () => {
    const m = s.members.find(x => x.id === b.dataset.mrm);
    const rest = (m.teams || []).filter(t => t !== user.id);
    if (!confirm(rest.length ? `Remove ${m.name} from your team? They stay on ${rest.map(t => M.personName(s, t)).join(', ')}'s team.` : `Remove ${m.name}? Their profile and task assignments are deleted.`)) return;
    if (rest.length) {
      await store.saveMember({ ...m, teams: rest });
      for (const t of s.tasks.filter(t => M.ownerOfTask(s, t) === user.id && (t.assignees || []).some(a => a.memberId === m.id)))
        await store.saveTask({ ...t, assignees: t.assignees.filter(a => a.memberId !== m.id) });
    } else await store.deleteMember(m.id);
  });
  const mex = document.getElementById('mexadd');
  if (mex) mex.onclick = async () => {
    const id = document.getElementById('mexisting').value; if (!id) return;
    const m = s.members.find(x => x.id === id);
    await store.saveMember({ ...m, teams: [...new Set([...(m.teams || []), user.id])] });
    toast(`${m.name} added to your team`);
  };
}
function nameOf(s, id) { const t = s.tasks.find(x => x.id === id); return t ? t.name : id; }
void gateName;
store.subscribe(render);
render();

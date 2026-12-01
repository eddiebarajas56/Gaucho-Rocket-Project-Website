// Pure scheduling / domain logic. No storage here, so it survives a backend swap.
const DAY = 86400000;
export const toDay = s => Math.round(Date.parse(String(s).slice(0, 10) + 'T00:00:00Z') / DAY);
export const fromDay = n => new Date(n * DAY).toISOString().slice(0, 10);
export const todayDay = () => { const d = new Date(); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY); };
export const fmt = (s, opts = { month: 'short', day: 'numeric' }) => {
  const d = typeof s === 'number' ? new Date(s * DAY) : new Date(String(s).slice(0, 10) + 'T00:00:00Z');
  return d.toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
};
export const fmtY = s => fmt(s, { month: 'short', day: 'numeric', year: 'numeric' });

// Siegel ch 7: three-point estimates. Expected value via PERT weights (o + 4m + p) / 6.
export const expDur = d => (d ? Math.max(0, Math.round((+d.o + 4 * +d.m + +d.p) / 6)) : 0);

/**
 * Forward pass over finish-to-start links.
 * patch: { taskId: { start?, dur? } } applied on top of tasks (drafts / pending CRs).
 * Returns { id: { start, end, pend } } in day numbers (pend = end if pessimistic).
 */
export function computeSchedule(tasks, patch = {}, projectStart = '2026-11-02') {
  const byId = new Map(tasks.map(t => [t.id, patch[t.id] ? { ...t, ...patch[t.id] } : t]));
  const out = {};
  const visiting = new Set();
  const p0 = toDay(projectStart);
  function f(id) {
    if (out[id]) return out[id];
    const t = byId.get(id);
    if (!t) return null;
    if (visiting.has(id)) return null; // cycle guard
    visiting.add(id);
    let s = t.start ? toDay(t.start) : -Infinity;
    for (const d of t.deps || []) { const r = f(d); if (r) s = Math.max(s, r.end); }
    if (s === -Infinity) s = p0;
    const e = t.milestone ? 0 : expDur(t.dur);
    const pe = t.milestone ? 0 : +t.dur.p;
    out[id] = { start: s, end: s + e, pend: s + pe };
    visiting.delete(id);
    return out[id];
  }
  for (const t of tasks) f(t.id);
  return out;
}

export function wbsMap(state) { return new Map(state.wbs.map(w => [w.id, w])); }
export function l2Of(wbsId) { return wbsId ? wbsId.split('.').slice(0, 2).join('.') : null; }
export function taskWbs(state, task) {
  if (!task.wpId) return '1';
  const wp = state.workPackages.find(w => w.id === task.wpId);
  return wp ? wp.wbsId : '1';
}
export function ownerOfTask(state, task) {
  const l2 = l2Of(taskWbs(state, task));
  const el = state.wbs.find(w => w.id === l2);
  return el && el.owner ? el.owner : null;
}
export function ownedL2(state, personId) { return state.wbs.filter(w => w.level === 2 && w.owner === personId); }
export function personName(state, id) { if (!id) return 'Unassigned'; const p = state.people.find(x => x.id === id); return p ? p.name : 'Former lead'; }

export function crPatch(crs) {
  const patch = {};
  for (const cr of crs) for (const c of cr.changes) patch[c.taskId] = { ...(patch[c.taskId] || {}), ...c.after };
  return patch;
}

/** Impact of a patch vs the current plan: gate slips and other leads whose tasks move. */
export function impactOf(state, patch, proposerId) {
  const a = computeSchedule(state.tasks, {}, state.config.projectStart);
  const b = computeSchedule(state.tasks, patch, state.config.projectStart);
  const gates = [];
  const leads = new Set();
  const moved = [];
  for (const t of state.tasks) {
    const d = b[t.id].end - a[t.id].end;
    if (!d) continue;
    moved.push({ id: t.id, days: d });
    if (t.milestone) gates.push({ id: t.id, days: d });
    else { const o = ownerOfTask(state, t); if (o !== proposerId) leads.add(o); }
  }
  return { gates, leads: [...leads], moved };
}

export function baselineGateSlips(state) {
  const base = state.baselines[state.baselines.length - 1];
  if (!base) return [];
  const cur = computeSchedule(state.tasks, {}, state.config.projectStart);
  return state.tasks.filter(t => t.milestone).map(t => ({
    id: t.id, name: t.name, type: t.gateType,
    cur: cur[t.id].end, base: base.tasks[t.id] ? toDay(base.tasks[t.id].end) : null,
  })).map(g => ({ ...g, slip: g.base == null ? 0 : g.cur - g.base }));
}

/** Check-in status per lead (Siegel 12.1: short check-ins every couple of days). */
export function checkinStatus(state, leadId, today = todayDay()) {
  const mine = state.checkins.filter(c => c.leadId === leadId).sort((x, y) => y.at.localeCompare(x.at));
  const last = mine[0];
  const n = +state.config.checkinIntervalDays || 2;
  const lastDay = last ? toDay(last.at) : toDay(state.config.projectStart);
  const since = today - lastDay;
  return { last, since, due: since >= n, missed: Math.max(0, Math.floor(since / n) - 1), nextDue: lastDay + n };
}

export function nextReview(state, today = todayDay()) {
  const c0 = toDay(state.config.cycleStart || state.config.projectStart);
  const n = +state.config.reviewCycleDays || 7;
  const k = Math.ceil((today - c0) / n);
  return c0 + Math.max(0, k) * n;
}

/** Public rollup: L2 rows + gates only, from a baseline version. No names, no notes. */
export function rollupPublic(state, baseline, at, note) {
  const rows = state.wbs.filter(w => w.level === 2).map(el => {
    const ts = state.tasks.filter(t => !t.milestone && l2Of(taskWbs(state, t)) === el.id && baseline.tasks[t.id]);
    if (!ts.length) return null;
    let s = Infinity, e = -Infinity, w = 0, done = 0;
    for (const t of ts) {
      const b = baseline.tasks[t.id];
      s = Math.min(s, toDay(b.start)); e = Math.max(e, toDay(b.end));
      const d = Math.max(1, expDur(t.dur)); w += d; done += d * (t.pct || 0) / 100;
    }
    return { id: el.id, name: el.name.replace(' (proposed)', ''), start: fromDay(s), end: fromDay(e), pct: Math.round(100 * done / w) };
  }).filter(Boolean);
  const gates = state.tasks.filter(t => t.milestone && baseline.tasks[t.id]).map(t => ({ id: t.id, type: t.gateType, name: t.name, date: baseline.tasks[t.id].end }));
  return { baselineVersion: baseline.version, at, note, rows, gates };
}

export function snapshotTimes(sched) {
  const out = {};
  for (const [id, s] of Object.entries(sched)) out[id] = { start: fromDay(s.start), end: fromDay(s.end) };
  return out;
}

/** Baseline inputs: what the plan WAS (start constraints, 3-pt durations, links), so a CR
 *  approval rebaselines only the approved change and leaves other drift visible as variance. */
export function planInputs(tasks) {
  const o = {};
  for (const t of tasks) o[t.id] = { start: t.start || null, dur: { ...t.dur }, deps: [...(t.deps || [])] };
  return o;
}
export function scheduleFromInputs(tasks, inputs, patch = {}, projectStart) {
  const ts = tasks.map(t => (inputs && inputs[t.id] ? { ...t, ...inputs[t.id] } : t));
  return computeSchedule(ts, patch, projectStart);
}

/** Reminder schedule for every assignment with remind on (Siegel 13.6: write it down, send it out). */
export function reminderPlan(state) {
  const cur = computeSchedule(state.tasks, {}, state.config.projectStart);
  const out = [];
  for (const t of state.tasks) {
    if (t.milestone || t.status === 'done' || t.pendingCR) continue;
    for (const a of t.assignees || []) {
      if (!a.remind) continue;
      const m = (state.members || []).find(x => x.id === a.memberId);
      if (!m) continue;
      const due = cur[t.id].end;
      out.push({ key: `${t.id}|${m.id}|${fromDay(due)}`, taskId: t.id, memberId: m.id, to: m.email, name: m.name, task: t.name, due, sendOn: due - (+a.daysBefore || 0) });
    }
  }
  return out.sort((x, y) => x.sendOn - y.sendOn);
}
export function dueReminders(state, today = todayDay()) {
  const sent = new Set((state.outbox || []).map(e => e.key));
  return reminderPlan(state).filter(r => r.sendOn <= today && r.due >= today && !sent.has(r.key));
}
export function memberTasks(state, memberId) {
  return state.tasks.filter(t => (t.assignees || []).some(a => a.memberId === memberId));
}

// ---------- phases (work package types) ----------
// The PM can rename, recolor, add, reorder and remove these in Settings; they live in config.phases.
// A work package stores the phase id, so renaming a phase never touches work packages.
export const DEFAULT_PHASES = [
  { id: 'design', name: 'Design', color: '#eda100' }, { id: 'build', name: 'Build', color: '#2a5d8f' },
  { id: 'test', name: 'Test', color: '#e34948' }, { id: 'integrate', name: 'Integrate', color: '#1baf7a' }];
const HEX = /^#[0-9a-f]{6}$/i;
export const phasesOf = config => (config && Array.isArray(config.phases) && config.phases.length ? config.phases : DEFAULT_PHASES)
  .map(p => ({ ...p, color: HEX.test(p.color) ? p.color : '#5b6875' }));
export const phaseOf = (config, id) => phasesOf(config).find(p => p.id === id) || { id, name: id || 'no phase', color: '#5b6875' };
/** Text colour for a phase colour: white unless the background is too light for it. */
export function inkOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#fff';
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const n = parseInt(m[1], 16), L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return 1.05 / (L + 0.05) >= 2.5 ? '#fff' : '#0a1a2b';
}

// ---------- WBS numbering ----------
// A WBS number is the element's id ("1.3.2"); children extend the parent's number. These return
// { moves: { oldId: newId } } for store.renumberWbs, which rewrites each moved subtree in one pass.
const segs = id => id.split('.');
const parentOf = id => segs(id).slice(0, -1).join('.');
const lastNum = id => +segs(id).pop();
const withNum = (parent, n) => parent + '.' + n;
export const normalizeWbsNumber = s => String(s || '').trim().replace(/\s+/g, '').split('.').map(x => (/^\d+$/.test(x) ? String(+x) : x)).join('.');
export function wbsChildren(wbs, parentId) { return wbs.filter(w => w.parent === parentId).sort((a, b) => lastNum(a.id) - lastNum(b.id)); }

/** Move element `id` to number `to`. Free number: it just moves. Number in use under the same parent:
 *  the elements in between slide up or down one (a reorder). In use under another parent: it is
 *  inserted there and the elements from that number on slide down one. */
export function wbsMovePlan(wbs, id, to) {
  to = normalizeWbsNumber(to);
  if (to === id) return { moves: {} };
  if (id === '1') return { error: 'The top level (1) keeps its number.' };
  if (!/^\d+(\.\d+)+$/.test(to)) return { error: 'Use numbers separated by dots, like 1.3 or 1.3.2.' };
  if (segs(to)[0] !== '1') return { error: 'Every element sits under 1.' };
  if (segs(to).some(x => +x < 1)) return { error: 'Numbers start at 1.' };
  const parent = parentOf(to);
  if (parent === id || parent.startsWith(id + '.')) return { error: 'An element cannot go under itself.' };
  if (!wbs.some(w => w.id === parent)) return { error: `There is no element ${parent} to put it under.` };
  const taken = wbs.find(w => w.id === to);
  if (!taken) return { moves: { [id]: to } };
  const moves = { [id]: to };
  const n = lastNum(to), sibs = wbsChildren(wbs, parent).filter(w => w.id !== id);
  if (parent === parentOf(id)) {
    const k = lastNum(id);
    for (const s of sibs) { const m = lastNum(s.id); if (n < k && m >= n && m < k) moves[s.id] = withNum(parent, m + 1); if (n > k && m > k && m <= n) moves[s.id] = withNum(parent, m - 1); }
  } else {
    for (const s of sibs) { const m = lastNum(s.id); if (m >= n) moves[s.id] = withNum(parent, m + 1); }
  }
  return { moves };
}
/** Make room for a new element at `to`: elements from that number on slide down one. */
export function wbsInsertPlan(wbs, to) {
  to = normalizeWbsNumber(to);
  if (!/^\d+(\.\d+)+$/.test(to) || segs(to).some(x => +x < 1)) return { error: 'Use numbers separated by dots, like 1.3.2.' };
  const parent = parentOf(to);
  if (!wbs.some(w => w.id === parent)) return { error: `There is no element ${parent} to put it under.` };
  const moves = {}, n = lastNum(to);
  if (wbs.some(w => w.id === to)) for (const s of wbsChildren(wbs, parent)) { const m = lastNum(s.id); if (m >= n) moves[s.id] = withNum(parent, m + 1); }
  return { moves, id: to, parent };
}
/** Swap an element with the sibling just above (dir -1) or below (dir 1); numbers trade places. */
export function wbsSwapPlan(wbs, id, dir) {
  const sibs = wbsChildren(wbs, parentOf(id)), i = sibs.findIndex(w => w.id === id), o = sibs[i + dir];
  return o ? { moves: { [id]: o.id, [o.id]: id } } : { moves: {} };
}
/** Renumber the children of `parentId` 1, 2, 3… in their current order. */
export function wbsCloseGapsPlan(wbs, parentId) {
  const moves = {};
  wbsChildren(wbs, parentId).forEach((w, i) => { const to = withNum(parentId, i + 1); if (to !== w.id) moves[w.id] = to; });
  return { moves };
}
export const wbsHasGaps = (wbs, parentId) => wbsChildren(wbs, parentId).some((w, i) => lastNum(w.id) !== i + 1);
export const REASONS = { design: 'Design change', supplier: 'Supplier / lead time', test: 'Test result', people: 'People / availability', scope: 'Scope change', other: 'Other' };
export const STATUS = { not_started: 'Not started', in_progress: 'In progress', on_track: 'On track', at_risk: 'At risk', done: 'Done' };

// HALO data layer on Supabase. The ONLY file that knows where data lives.
// Tables (see supabase/migrations): profiles, wbs, work_packages, tasks, checkins, change_requests,
// baselines, decisions, members, outbox, settings, published. Each row keeps the app record in
// `data`; l2 / owner / lead_id are copied out for row-level security.
// Pages call snapshot() for a full in-memory copy (what this user may read) and the save / delete
// helpers below; every write goes to Supabase and the cache, and realtime keeps other tabs in sync.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './supabase-config.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: true, detectSessionInUrl: true } });

const TABLE = { wbs: 'wbs', workPackages: 'work_packages', tasks: 'tasks', checkins: 'checkins', changeRequests: 'change_requests', baselines: 'baselines', decisions: 'decisions', members: 'members', outbox: 'outbox' };
const COLL = Object.fromEntries(Object.entries(TABLE).map(([c, t]) => [t, c]));
const PREFIX = { wbs: 'W', workPackages: 'wp', tasks: 'T', checkins: 'CK', changeRequests: 'CR', baselines: 'B', decisions: 'D', members: 'M', outbox: 'E' };
const DEFAULT_CONFIG = { projectStart: '2026-11-30', projectEnd: '2027-10-31', reviewCycleDays: 7, checkinIntervalDays: 2, cycleStart: '2026-11-30', slipThresholdDays: 7, reminderDaysBefore: 3 };

let cache = null, loading = null;
const subs = new Set();
let notifyQueued = false;
const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));
const l2Of = id => (id ? String(id).split('.').slice(0, 2).join('.') : null);
const byWbsId = (a, b) => { const x = a.id.split('.').map(Number), y = b.id.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };

function fail(error, what) { if (error) { console.error(what, error); throw new Error(`${what}: ${error.message}`); } }
function queueNotify() {
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => { notifyQueued = false; subs.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); });
}

// ---------- loading ----------
async function fetchTable(coll) {
  const { data, error } = await sb.from(TABLE[coll]).select('id, data');
  fail(error, 'Load ' + coll);
  const rows = data.map(r => ({ ...r.data, id: r.id }));
  if (coll === 'wbs') rows.sort(byWbsId);
  if (coll === 'baselines') rows.sort((a, b) => a.version - b.version);
  return rows;
}
async function fetchPeople() {
  const { data, error } = await sb.from('profiles').select('id, email, name, title, role, active');
  fail(error, 'Load people');
  return data.map(p => ({ ...p, username: p.email })).sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'pm' ? -1 : 1));
}
async function fetchAll() {
  const c = { config: { ...DEFAULT_CONFIG }, people: [], published: null };
  for (const coll of Object.keys(TABLE)) c[coll] = [];
  const pub = await sb.from('published').select('data').eq('id', 1).maybeSingle();
  c.published = pub.data ? pub.data.data : null;
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return c;
  const colls = Object.keys(TABLE);
  const [rows, people, cfg] = await Promise.all([Promise.all(colls.map(fetchTable)), fetchPeople(), sb.from('settings').select('data').eq('id', 'config').maybeSingle()]);
  colls.forEach((coll, i) => { c[coll] = rows[i]; });
  c.people = people;
  if (cfg.data) c.config = { ...DEFAULT_CONFIG, ...cfg.data.data };
  return c;
}
async function db() {
  if (cache) return cache;
  if (!loading) loading = fetchAll().then(c => { cache = c; loading = null; ensureRealtime(); return c; }, e => { loading = null; throw e; });
  return loading;
}

// ---------- realtime ----------
let channel = null;
const pending = new Set();
let refetchTimer = null;
function ensureRealtime() {
  if (channel) return;
  channel = sb.channel('halo-db').on('postgres_changes', { event: '*', schema: 'public' }, payload => {
    pending.add(payload.table);
    clearTimeout(refetchTimer);
    refetchTimer = setTimeout(refetchPending, 250);
  }).subscribe();
}
async function refetchPending() {
  if (!cache) return;
  const tables = [...pending]; pending.clear();
  for (const t of tables) {
    try {
      if (COLL[t]) cache[COLL[t]] = await fetchTable(COLL[t]);
      else if (t === 'profiles') cache.people = await fetchPeople();
      else if (t === 'settings') { const r = await sb.from('settings').select('data').eq('id', 'config').maybeSingle(); if (r.data) cache.config = { ...DEFAULT_CONFIG, ...r.data.data }; }
      else if (t === 'published') { const r = await sb.from('published').select('data').eq('id', 1).maybeSingle(); cache.published = r.data ? r.data.data : null; }
    } catch (e) { console.error(e); }
  }
  queueNotify();
}

// ---------- row mapping for RLS columns ----------
function rowFor(coll, rec) {
  const { id, ...data } = rec;
  const row = { id, data, updated_at: new Date().toISOString() };
  if (coll === 'wbs') { row.l2 = rec.level >= 2 ? l2Of(id) : null; row.owner = rec.level === 2 ? (rec.owner || null) : null; }
  if (coll === 'workPackages') row.l2 = l2Of(rec.wbsId);
  if (coll === 'tasks') { const wp = rec.wpId && cache.workPackages.find(w => w.id === rec.wpId); row.l2 = wp ? l2Of(wp.wbsId) : null; }
  if (coll === 'checkins' || coll === 'changeRequests') row.lead_id = rec.leadId || null;
  return row;
}
async function newId(coll) {
  if (coll === 'changeRequests') { const { data, error } = await sb.rpc('next_cr_id'); fail(error, 'New CR id'); return data; }
  return PREFIX[coll] + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// ---------- whole document ----------
/** Everything this user may read, as a deep copy. Pages render from this. */
export async function snapshot() {
  const c = clone(await db());
  // A lead may delete a task that someone else's task or a gate links to but can't edit that other row,
  // so drop links to tasks that no longer exist (the next save of that row cleans it in the database).
  const ids = new Set(c.tasks.map(t => t.id));
  for (const t of c.tasks) if ((t.deps || []).some(d => !ids.has(d))) t.deps = t.deps.filter(d => ids.has(d));
  return c;
}
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
export async function exportJSON() { const d = await db(); return JSON.stringify(d, null, 2); }
/** PM only: upsert a previously exported file. */
export async function importJSON(text) {
  const data = JSON.parse(text);
  await db();
  for (const coll of Object.keys(TABLE)) if (Array.isArray(data[coll])) await saveMany(coll, data[coll]);
  if (data.config) await setConfig(data.config);
  if (data.published) await setPublished(data.published);
}

// ---------- generic collections ----------
export async function list(coll, filter) { const d = await db(); return clone(filter ? d[coll].filter(filter) : d[coll]); }
export async function get(coll, id) { const d = await db(); return clone(d[coll].find(r => r.id === id) || null); }
/** Insert or update by id. Returns the saved record. */
export async function save(coll, rec) {
  const d = await db();
  const r = clone(rec);
  if (!r.id) r.id = await newId(coll);
  const { error } = await sb.from(TABLE[coll]).upsert(rowFor(coll, r));
  fail(error, 'Save ' + coll);
  const i = d[coll].findIndex(x => x.id === r.id);
  if (i >= 0) d[coll][i] = r; else d[coll].push(r);
  if (coll === 'wbs') d.wbs.sort(byWbsId);
  queueNotify();
  return clone(r);
}
export async function saveMany(coll, recs) {
  if (!recs.length) return [];
  const d = await db();
  const rs = [];
  for (const rec of recs) { const r = clone(rec); if (!r.id) r.id = await newId(coll); rs.push(r); }
  const { error } = await sb.from(TABLE[coll]).upsert(rs.map(r => rowFor(coll, r)));
  fail(error, 'Save ' + coll);
  for (const r of rs) { const i = d[coll].findIndex(x => x.id === r.id); if (i >= 0) d[coll][i] = r; else d[coll].push(r); }
  queueNotify();
  return clone(rs);
}
async function removeIds(coll, ids) {
  if (!ids.length) return;
  const d = await db();
  // Row-level security turns a forbidden delete into "0 rows", not an error, so ask which rows went.
  const { data, error } = await sb.from(TABLE[coll]).delete().in('id', ids).select('id');
  fail(error, 'Delete ' + coll);
  const gone = new Set((data || []).map(r => r.id));
  d[coll] = d[coll].filter(x => !gone.has(x.id));
  queueNotify();
  if (gone.size < ids.length) throw new Error(`Delete ${coll}: not allowed for ${ids.length - gone.size} of ${ids.length} rows`);
}
export async function remove(coll, id) { return removeIds(coll, [id]); }

async function dropTaskLinks(ids) {
  const d = await db();
  const gone = new Set(ids);
  const touched = d.tasks.filter(t => (t.deps || []).some(x => gone.has(x))).map(t => ({ ...t, deps: t.deps.filter(x => !gone.has(x)) }));
  for (const t of touched) { try { await save('tasks', t); } catch (e) { console.warn('Could not unlink', t.id, e.message); } }
}

// Named shortcuts
export const listTasks = () => list('tasks');
export const saveTask = t => save('tasks', t);
export async function deleteTask(id) { await removeIds('tasks', [id]); await dropTaskLinks([id]); }
export const saveWbs = w => save('wbs', w);
/** Removes the element, its descendants, their work packages and tasks. */
export async function deleteWbs(id) {
  const d = await db();
  const els = d.wbs.filter(w => w.id === id || w.id.startsWith(id + '.')).map(w => w.id);
  const wps = d.workPackages.filter(w => els.includes(w.wbsId)).map(w => w.id);
  const tasks = d.tasks.filter(t => wps.includes(t.wpId)).map(t => t.id);
  await removeIds('tasks', tasks); await removeIds('workPackages', wps); await removeIds('wbs', els);
  await dropTaskLinks(tasks);
}
/**
 * Renumber WBS elements. moves = { oldId: newId }; each moved element takes its whole subtree along
 * (1.3 -> 1.4 also turns 1.3.2.1 into 1.4.2.1). Swaps and shifts are fine in one call: every moved
 * row is written under its new id first, then the ids nobody uses any more are deleted. Work
 * packages follow their element, tasks get the new L2 for row-level security, and pending change
 * requests that add an element keep pointing at it. Refuses to overwrite an element it isn't moving.
 */
export async function renumberWbs(moves) {
  try { return await renumberWbsSteps(moves); } catch (e) {
    // No transactions from the browser: if a step was refused, reload so the page shows what is really stored.
    cache = null; await db(); queueNotify();
    throw e;
  }
}
async function renumberWbsSteps(moves) {
  const d = await db();
  const keys = Object.keys(moves).filter(k => moves[k] !== k).sort((a, b) => b.length - a.length);
  if (!keys.length) return {};
  const mapId = id => { if (id == null) return id; for (const k of keys) if (id === k || id.startsWith(k + '.')) return moves[k] + id.slice(k.length); return id; };
  const moved = d.wbs.filter(w => mapId(w.id) !== w.id);
  const movedIds = new Set(moved.map(w => w.id));
  const next = moved.map(w => {
    const id = mapId(w.id), parts = id.split('.');
    const r = { ...clone(w), id, parent: parts.slice(0, -1).join('.') || null, level: parts.length };
    if (r.level === 2) { if (r.owner === undefined) r.owner = null; if (!r.charter) r.charter = { scope: '', deliverables: '', acceptance: '', interfaces: '', version: 1, signedLead: null, signedPM: null }; }
    return r;
  });
  const newIds = new Set(next.map(w => w.id));
  if (newIds.size !== next.length) throw new Error('Renumber: two elements would get the same number');
  const clash = d.wbs.find(w => newIds.has(w.id) && !movedIds.has(w.id));
  if (clash) throw new Error(`Renumber: ${clash.id} ${clash.name} is already there`);
  const { error } = await sb.from('wbs').upsert(next.map(r => rowFor('wbs', r)));
  fail(error, 'Renumber wbs');
  d.wbs = d.wbs.filter(w => !movedIds.has(w.id)).concat(next).sort(byWbsId);
  const oldL2 = new Map(d.workPackages.map(w => [w.id, l2Of(w.wbsId)]));
  await saveMany('workPackages', d.workPackages.filter(w => mapId(w.wbsId) !== w.wbsId).map(w => ({ ...w, wbsId: mapId(w.wbsId) })));
  const l2Moved = new Set(d.workPackages.filter(w => oldL2.get(w.id) !== l2Of(w.wbsId)).map(w => w.id));
  await saveMany('tasks', d.tasks.filter(t => l2Moved.has(t.wpId)));
  try { // only the PM may edit change requests; the lead editor never renumbers additions waiting in one
    await saveMany('changeRequests', d.changeRequests.filter(cr => (cr.adds || []).some(a => a.coll === 'wbs' && mapId(a.id) !== a.id))
      .map(cr => ({ ...cr, adds: cr.adds.map(a => (a.coll === 'wbs' ? { ...a, id: mapId(a.id) } : a)) })));
  } catch (e) { console.warn('Renumber: could not update change requests', e.message); }
  await removeIds('wbs', moved.map(w => w.id).filter(id => !newIds.has(id)));
  queueNotify();
  return Object.fromEntries(moved.map(w => [w.id, mapId(w.id)]));
}
export const saveWorkPackage = w => save('workPackages', w);
export async function deleteWorkPackage(id) {
  const d = await db();
  const tasks = d.tasks.filter(t => t.wpId === id).map(t => t.id);
  await removeIds('tasks', tasks); await removeIds('workPackages', [id]);
  await dropTaskLinks(tasks);
}
export const addCheckin = c => save('checkins', { at: new Date().toISOString(), ...c });
export const saveChangeRequest = cr => save('changeRequests', cr);
export const addBaseline = b => save('baselines', { ...b, id: b.id || 'B-v' + b.version });
export const addDecision = dcn => save('decisions', { at: new Date().toISOString(), ...dcn });
export const saveMember = m => save('members', m);
export async function deleteMember(id) {
  const d = await db();
  await removeIds('members', [id]);
  for (const t of d.tasks.filter(t => (t.assignees || []).some(a => a.memberId === id))) {
    try { await save('tasks', { ...t, assignees: t.assignees.filter(a => a.memberId !== id) }); } catch (e) { console.warn('Could not unassign on', t.id, e.message); }
  }
}

// ---------- people (profiles) ----------
export async function savePerson(p) {
  const { error } = await sb.from('profiles').update({ name: p.name, title: p.title || '' }).eq('id', p.id);
  fail(error, 'Save person');
  const d = await db(); const i = d.people.findIndex(x => x.id === p.id); if (i >= 0) d.people[i] = { ...d.people[i], name: p.name, title: p.title || d.people[i].title };
  queueNotify();
}
/** Leads can't be deleted from the browser (that needs the service key); they are deactivated. */
export async function deletePerson(id) {
  const { error } = await sb.from('profiles').update({ active: false }).eq('id', id);
  fail(error, 'Deactivate person');
  const d = await db(); const p = d.people.find(x => x.id === id); if (p) p.active = false;
  queueNotify();
}
/** PM only. Runs the invite-lead Edge Function, which emails a Supabase invite link. */
export async function inviteLead({ email, name, l2s }) {
  const redirectTo = new URL('set-password.html', location.href).href;
  const { data, error } = await sb.functions.invoke('invite-lead', { body: { email, name, l2s, redirectTo } });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); if (j.error) msg = j.error; } catch { /* keep generic */ }
    throw new Error(msg);
  }
  cache = null; await db(); queueNotify();
  return data;
}

// ---------- email (reminders) ----------
// Preview: nothing is emailed; each message is logged to `outbox` as "would send".
// Later: an Edge Function (or a database webhook on outbox inserts) sends it.
export async function sendEmail(msg) {
  return save('outbox', { ...msg, status: 'would_send', at: new Date().toISOString() });
}

// ---------- singletons ----------
export async function getConfig() { return clone((await db()).config); }
export async function setConfig(patch) {
  const d = await db();
  const next = { ...d.config, ...patch };
  const { error } = await sb.from('settings').upsert({ id: 'config', data: next, updated_at: new Date().toISOString() });
  fail(error, 'Save settings');
  d.config = next; queueNotify();
  return clone(next);
}
export async function getPublished() { return clone((await db()).published); }
export async function setPublished(snap) {
  const { error } = await sb.from('published').upsert({ id: 1, data: snap, updated_at: new Date().toISOString() });
  fail(error, 'Publish');
  (await db()).published = clone(snap); queueNotify();
}

// ---------- auth ----------
export async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email: String(email).trim().toLowerCase(), password });
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Wrong email or password' : error.message);
  // A password sign-in means they already chose a password (e.g. account created in the dashboard).
  const { data: { user } } = await sb.auth.getUser();
  if (user && !user.user_metadata?.password_set) await sb.auth.updateUser({ data: { password_set: true } });
  cache = null;
  return currentUser();
}
export async function signOut() { await sb.auth.signOut(); cache = null; }
/** Signed-in user's profile, or null. password_set is false until they choose a password. */
export async function currentUser() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const { data: p, error } = await sb.from('profiles').select('id, email, name, title, role, active').eq('id', session.user.id).maybeSingle();
  if (error || !p) return null;
  return { ...p, username: p.email, password_set: !!session.user.user_metadata?.password_set };
}
/** Session from an invite / reset link (parsed from the URL by supabase-js). */
export async function waitForSession(ms = 4000) {
  const { data: { session } } = await sb.auth.getSession();
  if (session) return session;
  return new Promise(resolve => {
    const t = setTimeout(() => { sub.subscription.unsubscribe(); resolve(null); }, ms);
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => { if (s) { clearTimeout(t); sub.subscription.unsubscribe(); resolve(s); } });
  });
}
export async function setPassword(password) {
  const { error } = await sb.auth.updateUser({ password, data: { password_set: true } });
  if (error) throw new Error(error.message);
}
/** Emails a link that signs the person in and opens the set-password page. */
export async function sendPasswordLink(email) {
  const { error } = await sb.auth.resetPasswordForEmail(String(email).trim().toLowerCase(), { redirectTo: new URL('set-password.html', location.href).href });
  if (error) throw new Error(error.message);
}

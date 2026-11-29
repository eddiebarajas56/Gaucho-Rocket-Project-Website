// HALO data layer. The ONLY file that knows where data lives.
// Today: one JSON document in localStorage. Later: swap the bodies of these
// functions for Supabase calls (one table per collection, auth via supabase.auth)
// and keep the same exported async API. Nothing else in /halo/ touches storage.
//
// Collections: people, members, wbs, workPackages, tasks, checkins, changeRequests, baselines, decisions, outbox
// Singletons:  config, published
import { buildSeed } from './seed.js';

const KEY = 'halo.pm.v1';
const SESSION = 'halo.session.v1';
const COLLECTIONS = ['people', 'members', 'wbs', 'workPackages', 'tasks', 'checkins', 'changeRequests', 'baselines', 'decisions', 'outbox'];
const PREFIX = { members: 'M', outbox: 'E', people: 'P', wbs: 'W', workPackages: 'wp', tasks: 'T', checkins: 'CK', changeRequests: 'CR', baselines: 'B', decisions: 'D' };

let cache = null;
const subs = new Set();
let notifyQueued = false;
const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));

function db() {
  if (!cache) {
    const raw = localStorage.getItem(KEY);
    cache = raw ? migrate(JSON.parse(raw)) : buildSeed();
    persist(false);
  }
  return cache;
}
// v1 -> v2: team members, task assignees, reminder outbox.
function migrate(d) {
  if ((d.schemaVersion || 1) >= 2) return d;
  const seed = buildSeed();
  d.members = d.members || seed.members;
  d.outbox = d.outbox || [];
  const byId = new Map(seed.tasks.map(t => [t.id, t]));
  d.tasks.forEach(t => { if (!t.assignees) t.assignees = byId.get(t.id)?.assignees || []; });
  if (d.config.reminderDaysBefore == null) d.config.reminderDaysBefore = 3;
  d.schemaVersion = 2;
  return d;
}
function persist(notify = true) {
  localStorage.setItem(KEY, JSON.stringify(cache));
  if (notify) queueNotify();
}
function queueNotify() {
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => { notifyQueued = false; subs.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); });
}
// Other tabs (e.g. PM in one tab, lead in another) see changes live.
window.addEventListener('storage', e => { if (e.key === KEY) { cache = null; queueNotify(); } });

function newId(coll) {
  const d = db();
  if (coll === 'changeRequests') {
    const n = d.changeRequests.reduce((m, c) => Math.max(m, +String(c.id).replace(/\D/g, '') || 0), 0);
    return 'CR-' + (n + 1);
  }
  if (coll === 'decisions') return 'D-' + (d.decisions.length + 1);
  return PREFIX[coll] + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// ---- whole-document ---------------------------------------------------------
/** Everything at once, as a deep copy. Pages render from this. */
export async function snapshot() { return clone(db()); }
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
export async function reset() { cache = buildSeed(); persist(); }
export async function exportJSON() { return JSON.stringify(db(), null, 2); }
export async function importJSON(text) {
  const data = JSON.parse(text);
  for (const c of ['people', 'wbs', 'workPackages', 'tasks']) if (!Array.isArray(data[c])) throw new Error('Missing collection: ' + c);
  if (!data.config) throw new Error('Missing config');
  for (const c of COLLECTIONS) if (!Array.isArray(data[c])) data[c] = [];
  cache = migrate(data); persist();
}

// ---- generic collections ----------------------------------------------------
export async function list(coll, filter) {
  const rows = db()[coll] || [];
  return clone(filter ? rows.filter(filter) : rows);
}
export async function get(coll, id) { return clone((db()[coll] || []).find(r => r.id === id) || null); }
/** Insert or update by id. Returns the saved row. */
export async function save(coll, row) {
  const d = db();
  const r = clone(row);
  if (!r.id) r.id = newId(coll);
  const i = d[coll].findIndex(x => x.id === r.id);
  if (i >= 0) d[coll][i] = r; else d[coll].push(r);
  persist();
  return clone(r);
}
export async function saveMany(coll, rows) { const out = []; for (const r of rows) out.push(await save(coll, r)); return out; }
export async function remove(coll, id) {
  const d = db();
  d[coll] = d[coll].filter(x => x.id !== id);
  persist();
}

// Named shortcuts (what a Supabase version would map to tables)
export const listTasks = () => list('tasks');
export const saveTask = t => save('tasks', t);
export const deleteTask = async id => {
  const d = db();
  d.tasks = d.tasks.filter(t => t.id !== id);
  d.tasks.forEach(t => { t.deps = (t.deps || []).filter(x => x !== id); });
  persist();
};
export const saveWbs = w => save('wbs', w);
export const deleteWbs = async id => {
  // Removes the element, its descendants, their work packages and tasks.
  const d = db();
  const gone = new Set(d.wbs.filter(w => w.id === id || w.id.startsWith(id + '.')).map(w => w.id));
  const wps = new Set(d.workPackages.filter(w => gone.has(w.wbsId)).map(w => w.id));
  const tasks = new Set(d.tasks.filter(t => wps.has(t.wpId)).map(t => t.id));
  d.wbs = d.wbs.filter(w => !gone.has(w.id));
  d.workPackages = d.workPackages.filter(w => !wps.has(w.id));
  d.tasks = d.tasks.filter(t => !tasks.has(t.id));
  d.tasks.forEach(t => { t.deps = (t.deps || []).filter(x => !tasks.has(x)); });
  persist();
};
export const saveWorkPackage = w => save('workPackages', w);
export const deleteWorkPackage = async id => {
  const d = db();
  const tasks = new Set(d.tasks.filter(t => t.wpId === id).map(t => t.id));
  d.workPackages = d.workPackages.filter(w => w.id !== id);
  d.tasks = d.tasks.filter(t => !tasks.has(t.id));
  d.tasks.forEach(t => { t.deps = (t.deps || []).filter(x => !tasks.has(x)); });
  persist();
};
export const addCheckin = c => save('checkins', { at: new Date().toISOString(), ...c });
export const saveChangeRequest = cr => save('changeRequests', cr);
export const addBaseline = b => save('baselines', { ...b, id: b.id || 'B-v' + b.version });
export const addDecision = dcn => save('decisions', { at: new Date().toISOString(), ...dcn });
export const savePerson = p => save('people', p);
export const deletePerson = id => remove('people', id);

export const saveMember = m => save('members', m);
export const deleteMember = async id => {
  const d = db();
  d.members = d.members.filter(m => m.id !== id);
  d.tasks.forEach(t => { t.assignees = (t.assignees || []).filter(a => a.memberId !== id); });
  persist();
};

// ---- email (reminders) ------------------------------------------------------
// Preview: nothing leaves the browser; the message is logged to `outbox` as "would send".
// Supabase swap: insert into an `outbox` table and let an Edge Function send it, e.g.
//   await supabase.functions.invoke('send-reminder', { body: msg })
export async function sendEmail(msg) {
  return save('outbox', { ...msg, status: 'would_send', at: new Date().toISOString() });
}

// ---- singletons -------------------------------------------------------------
export async function getConfig() { return clone(db().config); }
export async function setConfig(patch) { Object.assign(db().config, patch); persist(); return clone(db().config); }
export async function getPublished() { return clone(db().published); }
export async function setPublished(snap) { db().published = clone(snap); persist(); }

// ---- auth (demo only: plaintext demo passwords, sessionStorage) --------------
// Supabase swap: supabase.auth.signInWithPassword + a role column on people.
export async function signIn(username, password) {
  const u = db().people.find(p => p.username === String(username).trim().toLowerCase() && p.password === password);
  if (!u) throw new Error('Wrong username or password');
  sessionStorage.setItem(SESSION, u.id);
  return publicUser(u);
}
export async function signOut() { sessionStorage.removeItem(SESSION); }
export async function currentUser() {
  const id = sessionStorage.getItem(SESSION);
  const u = id && db().people.find(p => p.id === id);
  return u ? publicUser(u) : null;
}
function publicUser(u) { const { password, ...rest } = u; return clone(rest); }

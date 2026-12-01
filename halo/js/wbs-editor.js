// Edit the WBS structure down to work packages (component × phase), and the phase list.
// createWbsEditor(el, { store, toast, user })
//   PM: the whole tree plus the phase list (PM settings).
//   Lead: only the L2 items they own, everything inside them (not the L2's own number, not other L2s,
//   not the phase list). Database rules enforce the same (supabase/migrations/*_halo_lead_wbs_edit.sql).
//   Each element: number (changing it moves the element and its subtree; others slide to make room),
//   name, ↑ ↓ (swap numbers), + element, + work package, renumber children 1, 2, 3…, delete.
//   Each work package: phase (dropdown), name, delete. Phases: name, colour, order, add, delete.
// Owns its own render + store subscription so the PM page re-rendering never eats what you're typing.
import * as M from './model.js';
import { formDialog, workPackageDialog } from './dialog.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LEVEL = { 1: 'vehicle', 2: 'subsystem', 3: 'component', 4: 'part' };
const levelName = n => LEVEL[n] || 'sub-part';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function createWbsEditor(el, { store, toast = () => {}, user = null }) {
  const lead = !!user && user.role !== 'pm';
  const ui = { open: new Set(['1']), init: false, find: '' };
  let s = null, deferred = false;

  async function refresh() {
    const snap = await store.snapshot();
    // a lead's unsubmitted additions stay private to them (a lead sees their own drafts)
    const draft = x => x.pendingCR === 'draft' && (!user || x.draftBy !== user.id);
    snap.takenIds = new Set(snap.wbs.map(w => w.id));
    snap.wbs = snap.wbs.filter(x => !draft(x));
    snap.workPackages = snap.workPackages.filter(x => !draft(x));
    snap.tasks = snap.tasks.filter(x => !draft(x));
    snap.owned = new Set(lead ? M.ownedL2(snap, user.id).map(w => w.id) : []);
    s = snap;
    if (!ui.init) { ui.init = true; s.wbs.filter(w => w.level === 2 || (lead && w.level === 3 && s.owned.has(M.l2Of(w.id)))).forEach(w => ui.open.add(w.id)); }
    if (typing()) { deferred = true; return; }
    render();
  }
  // Don't redraw under someone mid-edit; catch up when they leave the field.
  function typing() { const a = document.activeElement; return !!(a && el.contains(a) && a.matches('input[type=text]') && a.value !== a.defaultValue); }

  // ---------- render ----------
  function render() {
    const a = document.activeElement, focusKey = a && el.contains(a) ? a.dataset.key : null;
    const sc0 = el.querySelector('.we-tree'), scroll = sc0 ? sc0.scrollTop : 0;
    deferred = false;
    const phases = M.phasesOf(s.config);
    const kids = {};
    for (const w of s.wbs) if (w.parent) (kids[w.parent] = kids[w.parent] || []).push(w);
    for (const k in kids) kids[k].sort((x, y) => +x.id.split('.').pop() - +y.id.split('.').pop());
    const wpBy = {}, tasksBy = {};
    for (const w of s.workPackages) (wpBy[w.wbsId] = wpBy[w.wbsId] || []).push(w);
    for (const t of s.tasks) if (t.wpId) tasksBy[t.wpId] = (tasksBy[t.wpId] || 0) + 1;
    const cnt = {};
    const count = id => {
      const own = wpBy[id] || [];
      const c = { els: 0, wps: own.length, tasks: own.reduce((n, w) => n + (tasksBy[w.id] || 0), 0) };
      for (const k of kids[id] || []) { const x = count(k.id); c.els += 1 + x.els; c.wps += x.wps; c.tasks += x.tasks; }
      return (cnt[id] = c);
    };
    count('1');

    // find: matching elements plus their ancestors, everything expanded
    const q = ui.find.trim().toLowerCase();
    let show = null;
    if (q) {
      show = new Set();
      for (const w of s.wbs) if (w.id.startsWith(q) || w.name.toLowerCase().includes(q) || (wpBy[w.id] || []).some(p => p.name.toLowerCase().includes(q))) {
        let id = w.id; while (id) { show.add(id); id = id.includes('.') ? id.split('.').slice(0, -1).join('.') : ''; }
      }
    }

    const rows = [];
    const visit = (w, depth, first, last) => {
      if (show && !show.has(w.id)) return;
      const ch = kids[w.id] || [], wps = wpBy[w.id] || [];
      const open = show ? true : ui.open.has(w.id);
      const c = cnt[w.id];
      const root = w.id === '1';
      const fixed = root || (lead && w.level <= 2); // a lead can rename their L2 but not renumber or delete it
      const meta = `L${w.level} ${levelName(w.level)}${w.level === 2 ? ' · ' + esc(M.personName(s, w.owner)) : ''}`;
      const counts = [c.els && plural(c.els, 'element'), c.wps && `${c.wps} wp`, c.tasks && plural(c.tasks, 'task')].filter(Boolean).join(' · ') || 'empty';
      const countsTip = `Under ${w.id}: ${plural(c.els, 'element')}, ${plural(c.wps, 'work package')}, ${plural(c.tasks, 'task')}`;
      rows.push(`<div class="we-row l${Math.min(w.level, 4)}" style="--d:${depth}">
        <span></span>${ch.length || wps.length ? `<button class="caret" data-act="toggle" data-id="${w.id}" aria-expanded="${open}" aria-label="${open ? 'Collapse' : 'Expand'} ${esc(w.name)}">${open ? '▼' : '▶'}</button>` : '<span></span>'}
        ${fixed ? `<span class="we-num ro" title="${root ? 'The top level keeps its number.' : 'Only the PM renumbers L2 items.'}">${w.id}</span>` : `<input type="text" class="we-num" value="${w.id}" data-act="num" data-id="${w.id}" data-key="num:${w.id}" aria-label="WBS number of ${esc(w.name)}" title="WBS number. Type a new one to move it (and everything under it). A number in use makes room by sliding the others along.">`}
        <input type="text" class="we-name" value="${esc(w.name)}" data-act="name" data-id="${w.id}" data-key="name:${w.id}" aria-label="Name of ${w.id}">
        <span class="we-meta">${meta}${w.pendingCR ? ` <span class="pill submitted">${esc(w.pendingCR)}</span>` : ''}</span>
        <span class="we-count" title="${countsTip}">${counts}</span>
        <span class="we-acts">
          ${fixed ? '' : `<button data-act="up" data-id="${w.id}" ${first ? 'disabled' : ''} title="Move up (swap numbers with the one above)" aria-label="Move ${esc(w.name)} up">↑</button><button data-act="down" data-id="${w.id}" ${last ? 'disabled' : ''} title="Move down (swap numbers with the one below)" aria-label="Move ${esc(w.name)} down">↓</button>`}
          <button data-act="add-el" data-id="${w.id}" title="Add a child element under ${w.id}">+ element</button>
          <button data-act="add-wp" data-id="${w.id}" title="Add a work package (component × phase)">+ work pkg</button>
          ${M.wbsHasGaps(s.wbs, w.id) ? `<button data-act="gaps" data-id="${w.id}" title="Renumber the elements under ${w.id} as 1, 2, 3… in their current order">renumber 1, 2, 3</button>` : ''}
          ${fixed ? '' : `<button data-act="del" data-id="${w.id}" class="del" title="Delete ${w.id} and everything under it" aria-label="Delete ${esc(w.name)}">×</button>`}
        </span></div>`);
      if (!open) return;
      for (const p of wps) {
        const n = tasksBy[p.id] || 0;
        const known = phases.some(x => x.id === p.phase);
        rows.push(`<div class="we-row wp" style="--d:${depth + 1}"><span></span><span></span>
          <select data-act="wp-phase" data-id="${p.id}" aria-label="Phase of ${esc(p.name)}" style="--ph:${M.phaseOf(s.config, p.phase).color}">${known ? '' : `<option value="${esc(p.phase)}" selected>${esc(p.phase || 'no phase')}</option>`}${phases.map(x => `<option value="${esc(x.id)}" ${x.id === p.phase ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
          <input type="text" class="we-name" value="${esc(p.name)}" data-act="wp-name" data-id="${p.id}" data-key="wpn:${p.id}" aria-label="Name of work package ${esc(p.name)}">
          <span class="we-meta">work package${p.pendingCR ? ` <span class="pill submitted">${esc(p.pendingCR)}</span>` : ''}</span>
          <span class="we-count">${n ? plural(n, 'task') : 'no tasks'}</span>
          <span class="we-acts"><button data-act="del-wp" data-id="${p.id}" class="del" title="Delete this work package and its tasks" aria-label="Delete work package ${esc(p.name)}">×</button></span></div>`);
      }
      ch.forEach((k, i) => visit(k, depth + 1, i === 0, i === ch.length - 1));
    };
    const roots = lead ? s.wbs.filter(w => w.level === 2 && s.owned.has(w.id)) : s.wbs.filter(w => w.id === '1');
    roots.forEach(w => visit(w, 0, true, true));

    const inScope = id => !lead || s.owned.has(M.l2Of(id));
    const els = s.wbs.filter(w => inScope(w.id)), wpsIn = s.workPackages.filter(p => inScope(p.wbsId));
    const byLevel = {};
    for (const w of els) byLevel[w.level] = (byLevel[w.level] || 0) + 1;
    const byPhase = Object.fromEntries(phases.map(p => [p.id, 0]));
    for (const p of wpsIn) byPhase[p.phase] = (byPhase[p.phase] || 0) + 1;
    const phaseBlock = lead
      ? `<div class="we-phases"><h3 class="card-h">Phases <span class="tiny muted">set by the PM</span></h3>
          <p class="row">${phases.map(p => `<span class="ph" style="background:${p.color};color:${M.inkOn(p.color)}">${esc(p.name)}</span> <span class="tiny muted">${byPhase[p.id] || 0}</span>`).join(' ')}</p>
          <p class="tiny muted">Each work package is one component × one phase. Ask the PM if you need a phase that isn't on the list.</p></div>`
      : `<div class="we-phases">
          <h3 class="card-h">Phases <span class="tiny muted">work package types</span></h3>
          <table class="t"><tbody>${phases.map((p, i) => `<tr>
            <td><input type="color" value="${p.color}" data-act="ph-color" data-i="${i}" aria-label="Colour of ${esc(p.name)}"></td>
            <td><input type="text" value="${esc(p.name)}" data-act="ph-name" data-i="${i}" data-key="ph:${p.id}" aria-label="Name of phase ${esc(p.name)}" style="width:100%"></td>
            <td class="tiny muted" style="white-space:nowrap">${plural(byPhase[p.id] || 0, 'wp')}</td>
            <td style="white-space:nowrap"><span class="we-acts"><button data-act="ph-up" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move ${esc(p.name)} up">↑</button><button data-act="ph-down" data-i="${i}" ${i === phases.length - 1 ? 'disabled' : ''} aria-label="Move ${esc(p.name)} down">↓</button><button data-act="ph-del" data-i="${i}" class="del" ${phases.length < 2 ? 'disabled' : ''} aria-label="Delete phase ${esc(p.name)}">×</button></span></td></tr>`).join('')}</tbody></table>
          <button class="btn2 sm" data-act="ph-add" style="margin-top:.5rem">+ Add phase</button>
          <p class="tiny muted">Renaming or recolouring a phase updates every work package and bar of that phase. The order here is the order in the phase dropdowns and the schedule legend. Deleting a phase in use moves its work packages to another phase.</p>
        </div>`;
    const title = lead ? `My WBS structure <span class="grow"></span><span class="tiny muted">your L2 items only (${[...s.owned].join(', ') || 'none yet'}) · changes apply right away</span>`
      : 'Settings · WBS structure <span class="grow"></span><span class="tiny muted">PM only · changes apply to everyone right away</span>';

    if (lead && !s.owned.size) { el.innerHTML = `<div class="card we"><h2>${title}</h2><p class="small muted">The PM hasn't assigned you an L2 item yet. Once they do, you can edit its structure here.</p></div>`; return; }
    el.innerHTML = `<div class="card we"><h2>${title}</h2>
      <p class="small">${Object.keys(byLevel).sort().map(l => `<b>${byLevel[l]}</b> L${l} ${levelName(+l)}${byLevel[l] === 1 ? '' : 's'}`).join(' · ')} · <b>${wpsIn.length}</b> work packages (${phases.map(p => `${esc(p.name)} ${byPhase[p.id]}`).join(', ')})</p>
      <p class="tiny muted">Edit a number or name and press Enter. A new number moves the element with everything under it (1.3 → 1.5 makes 1.3.2 into 1.5.2); if the number is taken, the others slide along to make room. Work packages and tasks move with their element and keep their dates, links and baselines. Deleting removes everything underneath.</p>
      <div class="we-layout">
        <div>
          <div class="row we-tools"><input type="text" data-act="find" data-key="find" placeholder="Find a number or name" value="${esc(ui.find)}" aria-label="Find in the WBS">
            <button class="btn2 sm" data-act="expand-all">Expand all</button><button class="btn2 sm" data-act="collapse-all">Collapse</button></div>
          <div class="we-tree">${rows.join('') || '<p class="small muted">Nothing matches.</p>'}</div>
        </div>
        ${phaseBlock}
      </div></div>`;
    const sc = el.querySelector('.we-tree'); if (sc) sc.scrollTop = scroll;
    if (focusKey) { const f = el.querySelector(`[data-key="${CSS.escape(focusKey)}"]`); if (f) { f.focus(); if (f.setSelectionRange && f.type === 'text') f.setSelectionRange(f.value.length, f.value.length); } }
  }

  // ---------- actions ----------
  async function run(label, fn) {
    try { return { ok: true, value: await fn() }; } catch (e) { alert(`${label} failed: ${e.message}`); return { ok: false }; }
  }
  // Leads: everything they move or create must sit inside an L2 they own (never the L2 itself).
  const scopeError = id => {
    if (!lead) return '';
    const p = String(id).split('.');
    return p.length >= 3 && s.owned.has(p.slice(0, 2).join('.')) ? '' : `You can only change elements inside your own L2 items (${[...s.owned].join(', ')}).`;
  };
  const inOwnL2 = id => !lead || s.owned.has(M.l2Of(id));
  // Leads can't renumber an addition that is waiting on the PM (the change request points at its number).
  const waitingOn = id => {
    const x = lead && s.wbs.find(w => (w.id === id || w.id.startsWith(id + '.')) && w.pendingCR && w.pendingCR !== 'draft');
    return x ? `${x.id} ${x.name} is part of ${x.pendingCR}, which is waiting on the PM. Renumber it after the PM decides.` : '';
  };
  /** Returns false if the renumber failed or wasn't allowed (nothing after it should run). */
  async function applyMoves(moves, label) {
    if (!Object.keys(moves).length) return true;
    const why = Object.entries(moves).map(([from, to]) => scopeError(from) || scopeError(to) || waitingOn(from)).find(Boolean);
    if (why) { alert(why); return false; }
    const r = await run('Renumber', () => store.renumberWbs(moves));
    if (!r.ok) return false;
    ui.open = new Set([...ui.open].map(id => r.value[id] || id));
    toast(label || `Renumbered ${plural(Object.keys(moves).length, 'element')}`);
    return true;
  }
  const revert = i => { i.value = i.defaultValue; };
  const phasesNow = () => M.phasesOf(s.config).map(p => ({ ...p }));
  const savePhases = list => run('Save phases', () => store.setConfig({ phases: list }));

  el.addEventListener('click', async e => {
    const b = e.target.closest('button[data-act]');
    if (!b || b.disabled) return;
    const { act, id } = b.dataset, i = +b.dataset.i;
    const w = id && s.wbs.find(x => x.id === id);
    if (lead && act.startsWith('ph-')) return; // the phase list is the PM's
    if (lead && id && ['add-el', 'add-wp', 'gaps', 'del', 'up', 'down'].includes(act) && !inOwnL2(id)) return alert(scopeError(id));
    switch (act) {
      case 'toggle': ui.open.has(id) ? ui.open.delete(id) : ui.open.add(id); return render();
      case 'expand-all': s.wbs.forEach(x => ui.open.add(x.id)); return render();
      case 'collapse-all': ui.open = new Set(['1']); return render();
      case 'up': case 'down': return applyMoves(M.wbsSwapPlan(s.wbs, id, act === 'up' ? -1 : 1).moves, `${id} ${w.name} moved ${act}`);
      case 'gaps': return applyMoves(M.wbsCloseGapsPlan(s.wbs, id).moves, `Renumbered the elements under ${id} as 1, 2, 3…`);
      case 'add-el': {
        const next = (s.wbs.filter(x => x.parent === id).reduce((m, x) => Math.max(m, +x.id.split('.').pop()), 0)) + 1;
        let plan = null;
        const v = await formDialog({
          title: 'New WBS element', okLabel: 'Add',
          intro: `Under <b>${esc(w.id)} ${esc(w.name)}</b> (it will be an L${w.level + 1} ${levelName(w.level + 1)}). Use a number already taken to insert it there; the ones after it slide down one.`,
          fields: [{ name: 'num', label: 'Number', value: `${id}.${next}`, required: true }, { name: 'name', label: 'Name', required: true, placeholder: 'e.g. Igniter' }],
          validate: v => {
            if (!v.name) return 'Give it a name.';
            plan = M.wbsInsertPlan(s.wbs, v.num);
            if (plan.error) return plan.error;
            if (scopeError(plan.id)) return scopeError(plan.id);
            if (!Object.keys(plan.moves).length && s.takenIds.has(plan.id)) return `${plan.id} is used by a lead's unsubmitted draft. Pick another number.`;
            return '';
          },
        });
        if (!v) return;
        const level = plan.id.split('.').length;
        if (!(await applyMoves(plan.moves, `Made room at ${plan.id}`))) return;
        const r = await run('Add element', () => store.saveWbs({ id: plan.id, name: v.name, parent: plan.parent, level, ...(level === 2 ? { owner: null, charter: { scope: '', deliverables: '', acceptance: '', interfaces: '', version: 1, signedLead: null, signedPM: null } } : {}) }));
        ui.open.add(plan.parent);
        return r.ok && toast(`Added ${plan.id} ${v.name}`);
      }
      case 'add-wp': {
        const wps = await workPackageDialog(s.config, w); if (!wps) return;
        const r = await run('Add work package', async () => { for (const p of wps) await store.saveWorkPackage({ wbsId: id, phase: p.phase, name: p.name }); });
        ui.open.add(id);
        return r.ok && toast(wps.length > 1 ? `Added ${wps.length} work packages under ${id}` : `Added work package ${wps[0].name}`);
      }
      case 'del': {
        const subs = s.wbs.filter(x => x.id.startsWith(id + '.')).length;
        const els = new Set(s.wbs.filter(x => x.id === id || x.id.startsWith(id + '.')).map(x => x.id));
        const wps = s.workPackages.filter(p => els.has(p.wbsId));
        const tasks = s.tasks.filter(t => wps.some(p => p.id === t.wpId)).length;
        const what = [subs && plural(subs, 'element'), wps.length && plural(wps.length, 'work package'), tasks && plural(tasks, 'task')].filter(Boolean).join(', ');
        if (scopeError(id)) return alert(scopeError(id));
        if (!confirm(`Delete ${id} ${w.name}${what ? ` and everything under it (${what})` : ''}? This can't be undone (export a JSON backup first if unsure). Numbers of the others don't change; use "renumber 1, 2, 3" on the parent to close the gap.`)) return;
        const r = await run('Delete', () => store.deleteWbs(id));
        return r.ok && toast(`Deleted ${id} ${w.name}`);
      }
      case 'del-wp': {
        const p = s.workPackages.find(x => x.id === id);
        const n = s.tasks.filter(t => t.wpId === id).length;
        if (!confirm(`Delete work package "${p.name}"${n ? ` and its ${plural(n, 'task')}` : ''}?`)) return;
        const r = await run('Delete', () => store.deleteWorkPackage(id));
        return r.ok && toast(`Deleted work package ${p.name}`);
      }
      case 'ph-up': case 'ph-down': {
        const list = phasesNow(), j = i + (act === 'ph-up' ? -1 : 1);
        [list[i], list[j]] = [list[j], list[i]];
        return savePhases(list);
      }
      case 'ph-add': {
        const v = await formDialog({
          title: 'New phase', okLabel: 'Add', intro: 'A phase is a kind of work package, like design, build, test or integrate.',
          fields: [{ name: 'name', label: 'Name', required: true, placeholder: 'e.g. Procure' }, { name: 'color', label: 'Colour', type: 'color', value: '#7a5cc4' }],
          validate: v => (!v.name ? 'Give it a name.' : phasesNow().some(p => p.name.toLowerCase() === v.name.toLowerCase()) ? 'There is already a phase with that name.' : ''),
        });
        if (!v) return;
        const list = phasesNow();
        const base = v.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'phase';
        let pid = base, k = 2;
        while (list.some(p => p.id === pid) || s.workPackages.some(p => p.phase === pid)) pid = `${base}-${k++}`;
        list.push({ id: pid, name: v.name, color: v.color });
        const r = await savePhases(list);
        return r.ok && toast(`Added phase ${v.name}`);
      }
      case 'ph-del': {
        const list = phasesNow(), gone = list[i], rest = list.filter((_, j) => j !== i);
        const used = s.workPackages.filter(p => p.phase === gone.id);
        if (!used.length) { if (!confirm(`Delete phase ${gone.name}? No work packages use it.`)) return; return savePhases(rest); }
        const v = await formDialog({
          title: `Delete phase ${gone.name}`, okLabel: 'Move them and delete',
          intro: `${plural(used.length, 'work package')} use ${esc(gone.name)}. Pick the phase they move to.`,
          fields: [{ name: 'to', label: 'Move them to', type: 'select', value: rest[0].id, options: rest.map(p => ({ value: p.id, label: p.name })) }],
        });
        if (!v) return;
        if (!(await run('Move work packages', () => store.saveMany('workPackages', used.map(p => ({ ...p, phase: v.to }))))).ok) return;
        const r = await savePhases(rest);
        return r.ok && toast(`Deleted phase ${gone.name}; ${plural(used.length, 'work package')} moved to ${rest.find(p => p.id === v.to).name}`);
      }
    }
  });

  el.addEventListener('change', async e => {
    const t = e.target, act = t.dataset.act;
    if (!act || act === 'find') return;
    const v = t.value.trim();
    if (act === 'num') {
      const id = t.dataset.id;
      if (M.normalizeWbsNumber(v) === id) return revert(t);
      const plan = M.wbsMovePlan(s.wbs, id, v);
      if (plan.error) { revert(t); return alert(plan.error); }
      const w = s.wbs.find(x => x.id === id), to = M.normalizeWbsNumber(v), others = Object.keys(plan.moves).length - 1;
      if (!(await applyMoves(plan.moves, `${id} ${w.name} is now ${to}${others ? ` (${plural(others, 'other')} slid along)` : ''}`))) revert(t);
      return;
    }
    if (act === 'name') {
      const w = s.wbs.find(x => x.id === t.dataset.id);
      if (!v || v === w.name) return revert(t);
      return run('Rename', () => store.saveWbs({ ...w, name: v }));
    }
    if (act === 'wp-name' || act === 'wp-phase') {
      const p = s.workPackages.find(x => x.id === t.dataset.id);
      if (!v || v === (act === 'wp-name' ? p.name : p.phase)) return revert(t);
      return run('Save work package', () => store.saveWorkPackage({ ...p, [act === 'wp-name' ? 'name' : 'phase']: v }));
    }
    if (act === 'ph-name' || act === 'ph-color') {
      if (lead) return revert(t);
      const list = phasesNow(), p = list[+t.dataset.i];
      if (act === 'ph-name') {
        if (!v || list.some((x, j) => j !== +t.dataset.i && x.name.toLowerCase() === v.toLowerCase())) { revert(t); return v && alert('There is already a phase with that name.'); }
        p.name = v;
      } else p.color = v;
      return savePhases(list);
    }
  });
  el.addEventListener('input', e => {
    if (e.target.dataset.act !== 'find') return;
    ui.find = e.target.value; render();
  });
  el.addEventListener('keydown', e => {
    const t = e.target;
    if (!t.matches || !t.matches('input[type=text]') || t.dataset.act === 'find') return;
    if (e.key === 'Enter') { e.preventDefault(); t.blur(); }
    if (e.key === 'Escape') { revert(t); t.blur(); }
  });
  el.addEventListener('focusout', () => { if (deferred) setTimeout(() => { if (!typing()) render(); }, 0); });

  const unsub = store.subscribe(refresh);
  refresh();
  return { refresh, destroy() { unsub(); el.innerHTML = ''; } };
}

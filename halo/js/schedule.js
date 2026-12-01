// HALO schedule component: Siegel Fig 10.1-style component-by-component Gantt (no budget).
// Baseline = dashed outline, current prediction = solid, pending change = hatched,
// gates = diamonds + vertical lines, red line = today, dotted whisker = pessimistic finish.
//
// createSchedule(el, { mode: 'pm' | 'lead' | 'public', user, store, title })
//   pm     edit anything directly (drag/resize bars, panel, add/remove WBS, WPs, tasks, gates)
//   lead   drag/resize own bars -> drafts -> change request with required justification
//   public L2 rollup of the published snapshot only, read-only
import * as M from './model.js';
import { workPackageDialog } from './dialog.js';

const GROW = 40;
const ROWS = [20, 24, 30, 38, 48];
const ZOOMS = { term: 1.6, month: 3, week: 7 };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createSchedule(el, opts) {
  const { mode, store } = opts;
  const user = opts.user || null;
  const ui = {
    zoom: 'month', showBase: mode !== 'lead', rowH: mode === 'lead' ? 30 : 30, showLinks: false, showPending: true, showAll: mode !== 'lead', showEmpty: false,
    expanded: new Set(), selected: null, drafts: {}, previewCR: null, reason: '', just: '', initialized: false,
  };
  let state = null;
  let unsub = null;
  const listeners = {};

  async function refresh() {
    state = hideOthersDrafts(await store.snapshot(), user);
    if (!ui.initialized) {
      ui.initialized = true;
      state.wbs.filter(w => w.level === 2).forEach(w => ui.expanded.add(w.id));
      if (mode === 'lead') state.wbs.filter(w => w.level === 3 && ownsWbs(w.id)).forEach(w => ui.expanded.add(w.id));
    }
    render();
  }

  // ---------- helpers ----------
  const px = () => ZOOMS[ui.zoom];
  let t0 = 0, t1 = 0, dprop = null, curS = null;
  const X = day => (day - t0) * px();
  const l2owner = id => { const e = state.wbs.find(w => w.id === M.l2Of(id)); return e ? e.owner : 'pm'; };
  function ownsWbs(id) { return mode === 'pm' || (user && l2owner(id) === user.id); }
  function canEditTask(t) {
    if (mode === 'pm') return true;
    if (mode !== 'lead' || !user) return false;
    if (t.milestone) return false;
    return M.ownerOfTask(state, t) === user.id;
  }
  const isOwnPending = t => !!(t && t.pendingCR && mode === 'lead' && user && t.draftBy === user.id);
  const canStructure = id => mode === 'pm' || (mode === 'lead' && user && l2owner(id) === user.id);
  function pendTag(x) { return x.pendingCR ? `<span class="pill submitted" title="Added by a lead, waiting on the PM">${x.pendingCR === 'draft' ? 'draft' : esc(x.pendingCR)}</span>` : ''; }
  function pendingCRs() {
    if (!ui.showPending) return [];
    let crs = state.changeRequests.filter(c => c.state === 'submitted');
    if (mode === 'lead') crs = crs.filter(c => c.leadId === user.id);
    if (ui.previewCR) crs = crs.filter(c => c.id === ui.previewCR);
    return crs;
  }

  // ---------- render ----------
  function render() {
    if (!state) return;
    if (mode === 'public') return renderPublic();
    const cfg = state.config;
    t0 = monthStart(M.toDay(cfg.projectStart));
    t1 = M.toDay(cfg.projectEnd);
    const W = Math.ceil((t1 - t0) * px());
    const cur = M.computeSchedule(state.tasks, {}, cfg.projectStart);
    const pendPatch = M.crPatch(pendingCRs());
    const patch = { ...pendPatch, ...ui.drafts };
    const hasPatch = Object.keys(patch).length > 0;
    const prop = hasPatch ? M.computeSchedule(state.tasks, patch, cfg.projectStart) : null;
    dprop = Object.keys(ui.drafts).length ? M.computeSchedule(state.tasks, ui.drafts, cfg.projectStart) : null;
    curS = cur;
    const base = state.baselines[state.baselines.length - 1];
    const bt = base ? base.tasks : {};

    const wpByWbs = groupBy(state.workPackages, w => w.wbsId);
    const tasksByWp = groupBy(state.tasks.filter(t => !t.milestone), t => t.wpId);
    const subtreeTasks = id => state.workPackages.filter(w => w.wbsId === id || w.wbsId.startsWith(id + '.')).flatMap(w => tasksByWp[w.id] || []);
    const kids = groupBy(state.wbs.filter(w => w.parent), w => w.parent);
    for (const k in kids) kids[k].sort(byWbsId);

    const rows = []; // {kind, html}
    const rowOfTask = {};
    let y = 0;
    const milestones = state.tasks.filter(t => t.milestone);

    // gates row
    {
      let h = '';
      for (const g of milestones) {
        const c = cur[g.id], b = bt[g.id], p = prop && prop[g.id];
        const slip = b && ui.showBase ? c.end - M.toDay(b.end) : 0;
        if (ui.showBase && b && slip) h += `<div class="dia base" style="left:${X(M.toDay(b.end))}px" title="Baseline ${esc(g.gateType)} ${M.fmt(b.end)}"></div>`;
        if (p && p.end !== c.end) h += `<div class="dia prop" style="left:${X(p.end)}px" title="Proposed: ${M.fmt(p.end)} (${sign(p.end - c.end)} d)"></div>`;
        h += `<div class="dia${ui.selected === g.id ? ' sel' : ''}" data-task="${g.id}" style="left:${X(c.end)}px" title="${esc(g.name)}: ${M.fmtY(c.end)}"></div>`;
        h += `<div class="dia-l" style="left:${X(c.end)}px">${esc(g.gateType === 'MS' ? 'HOP' : g.gateType)}${slip ? ` <span class="slip">${sign(slip)}d</span>` : ''}</div>`;
        rowOfTask[g.id] = { y, x0: X(c.end), x1: X(c.end) };
      }
      const acts = mode === 'pm' ? `<span class="acts"><button data-act="add-gate" title="Add gate or milestone">+ gate</button></span>` : '';
      rows.push(rowHtml('gates', `<span class="nm">Gates & milestones</span>${acts}`, h, GROW));
      y += GROW;
    }

    // WBS rows (DFS from root)
    const visit = (id, depth) => {
      for (const elw of kids[id] || []) {
        if (elw.level === 2 && mode === 'lead' && !ui.showAll && elw.owner !== user.id) continue;
        const sub = subtreeTasks(elw.id);
        const hasKids = (kids[elw.id] || []).some(k => k.level < 4 || ui.showEmpty || subtreeTasks(k.id).length) || (wpByWbs[elw.id] || []).length;
        if (elw.level >= 4 && !sub.length && !(mode === 'pm' && ui.showEmpty)) continue;
        const open = ui.expanded.has(elw.id);
        // summary bar
        let h = '';
        if (sub.length) {
          const cs = Math.min(...sub.map(t => cur[t.id].start)), ce = Math.max(...sub.map(t => cur[t.id].end));
          const bs = sub.filter(t => bt[t.id]);
          if (ui.showBase && bs.length) {
            const s0 = Math.min(...bs.map(t => M.toDay(bt[t.id].start))), e0 = Math.max(...bs.map(t => M.toDay(bt[t.id].end)));
            h += `<div class="sum-base" style="left:${X(s0)}px;width:${Math.max(2, X(e0) - X(s0))}px"></div>`;
          }
          const pct = weightedPct(sub);
          h += `<div class="sum" style="left:${X(cs)}px;width:${Math.max(3, X(ce) - X(cs))}px" title="${esc(elw.name)}: ${M.fmt(cs)} to ${M.fmtY(ce)} · ${pct}% done"><div class="pf" style="width:${pct}%"></div></div>`;
          if (prop) {
            const pe = Math.max(...sub.map(t => prop[t.id].end)), ps = Math.min(...sub.map(t => prop[t.id].start));
            if (pe !== ce || ps !== cs) h += `<div class="bar-prop" style="top:calc(var(--rh)*.3);height:calc(var(--rh)*.4);left:${X(ps)}px;width:${Math.max(3, X(pe) - X(ps))}px"></div>`;
          }
        }
        const owner = elw.level === 2 ? `<span class="own${user && elw.owner === user.id ? ' me' : ''}">${esc(M.personName(state, elw.owner))}</span>` : '';
        const caret = hasKids ? `<button class="caret" data-act="toggle" data-id="${elw.id}" aria-label="${open ? 'Collapse' : 'Expand'} ${esc(elw.name)}">${open ? '▼' : '▶'}</button>` : '<span class="caret"></span>';
        const acts = mode === 'pm' ? `<span class="acts"><button data-act="add-el" data-id="${elw.id}" title="Add child WBS element">+el</button><button data-act="add-wp" data-id="${elw.id}" title="Add work package">+wp</button><button data-act="ren-el" data-id="${elw.id}" title="Rename">✎</button><button data-act="del-el" data-id="${elw.id}" title="Delete element">×</button></span>`
          : canStructure(elw.id) ? `<span class="acts"><button data-act="add-el" data-id="${elw.id}" title="Propose a new component under this one">+component</button><button data-act="add-wp" data-id="${elw.id}" title="Propose a work package">+wp</button>${isOwnPending(elw) ? `<button data-act="del-el" data-id="${elw.id}" title="Withdraw">×</button>` : ''}</span>` : '';
        const dim = !sub.length ? ' dim' : '';
        rows.push(rowHtml(`l${Math.min(elw.level, 4)}${dim}`, `<span style="width:${(depth) * 12}px;flex:none"></span>${caret}<span class="id">${elw.id}</span><span class="nm" title="${esc(elw.name)}">${esc(elw.name)}</span>${pendTag(elw)}${owner}${acts}`, h));
        y += ui.rowH;
        if (!open) continue;
        for (const wp of (wpByWbs[elw.id] || [])) {
          const ts = tasksByWp[wp.id] || [];
          let hb = '';
          for (const t of ts) {
            const c = cur[t.id];
            rowOfTask[t.id] = { y, x0: X(c.start), x1: X(c.end) };
            hb += barHtml(t, c, bt[t.id], prop && prop[t.id], ui.drafts[t.id]);
          }
          const acts2 = mode === 'pm' ? `<span class="acts"><button data-act="add-task" data-id="${wp.id}" title="Add task">+task</button><button data-act="ren-wp" data-id="${wp.id}" title="Rename">✎</button><button data-act="del-wp" data-id="${wp.id}" title="Delete work package">×</button></span>`
            : canStructure(elw.id) ? `<span class="acts"><button data-act="add-task" data-id="${wp.id}" title="Propose a task">+task</button>${isOwnPending(wp) ? `<button data-act="del-wp" data-id="${wp.id}" title="Withdraw">×</button>` : ''}</span>` : '';
          rows.push(rowHtml('wp', `<span style="width:${(depth + 1) * 12 + 16}px;flex:none"></span>${phTag(wp.phase)}<span class="nm" title="${esc(wp.name)}">${esc(wp.name)}</span>${pendTag(wp)}${acts2}`, hb));
          y += ui.rowH;
        }
        visit(elw.id, depth + 1);
      }
    };
    visit('1', 0);

    // overlay: gate lines, today, links
    const H = y;
    let ov = '';
    for (const g of milestones) ov += `<div class="gl" style="left:${X(cur[g.id].end)}px"></div>`;
    const td = M.todayDay();
    if (td >= t0 && td <= t1) ov += `<div class="today" style="left:${X(td)}px"><span>today</span></div>`;
    if (ui.showLinks) {
      let paths = '';
      for (const t of state.tasks) {
        const to = rowOfTask[t.id]; if (!to) continue;
        for (const d of t.deps || []) {
          const fr = rowOfTask[d]; if (!fr) continue;
          const y1 = fr.y + (state.tasks.find(x => x.id === d)?.milestone ? 26 : ui.rowH / 2), y2 = to.y + (t.milestone ? 26 : ui.rowH / 2);
          const x1 = fr.x1, x2 = to.x0;
          const xm = Math.max(x1 + 4, Math.min(x2 - 4, x1 + 8));
          paths += `<path d="M${x1} ${y1} H${xm} V${y2} H${x2}" marker-end="url(#arw)"/>`;
        }
      }
      ov += `<svg width="${W}" height="${H}"><defs><marker id="arw" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L6 3L0 6z" fill="#5b6875" stroke="none"/></marker></defs>${paths}</svg>`;
    }

    const tools = `
      <span class="sch-title">${esc(opts.title || 'Program schedule')}</span>
      <span class="seg" role="group" aria-label="Zoom">${Object.keys(ZOOMS).map(z => `<button data-act="zoom" data-z="${z}" aria-pressed="${ui.zoom === z}">${z}</button>`).join('')}</span>
      <span class="seg"><button data-act="expand-all">Expand all</button><button data-act="collapse-all">Collapse</button></span>
      <span class="seg" role="group" aria-label="Row height"><button data-act="rows" data-d="-1" title="Shorter rows" aria-label="Shorter rows">rows −</button><button data-act="rows" data-d="1" title="Taller rows" aria-label="Taller rows">rows +</button></span>
      ${mode === 'pm' ? `<label><input type="checkbox" data-act="opt" data-k="showBase" ${ui.showBase ? 'checked' : ''}> Baseline${base ? ` v${base.version}` : ''}</label>` : ''}
      <label><input type="checkbox" data-act="opt" data-k="showPending" ${ui.showPending ? 'checked' : ''}> Pending changes</label>
      <label><input type="checkbox" data-act="opt" data-k="showLinks" ${ui.showLinks ? 'checked' : ''}> Links</label>
      ${mode === 'pm' ? `<label><input type="checkbox" data-act="opt" data-k="showEmpty" ${ui.showEmpty ? 'checked' : ''}> Full WBS (empty L4)</label>` : ''}
      ${mode === 'lead' ? `<label><input type="checkbox" data-act="opt" data-k="showAll" ${ui.showAll ? 'checked' : ''}> Whole program (others read-only)</label>` : ''}
      ${ui.previewCR ? `<span class="pill submitted">Previewing ${esc(ui.previewCR)} <button class="btn2 sm" data-act="clear-preview">show all</button></span>` : ''}
      <span class="grow"></span>
      <span class="muted">${mode === 'pm' ? 'PM: drag or resize any bar, click to edit, hover a row for + / ✎ / ×' : mode === 'lead' ? 'Drag your bars, or hover a row for + component / + task; all become a change request' : ''}</span>`;

    const sc0 = el.querySelector('.sch-scroll');
    const keep = sc0 ? [sc0.scrollTop, sc0.scrollLeft] : null;
    el.innerHTML = `<div class="sch" style="--labw:${mode === 'lead' ? 280 : 300}px;--rh:${ui.rowH}px">
      <div class="sch-tools">${tools}</div>
      <div class="sch-scroll"><div class="sch-inner" style="width:calc(var(--labw) + ${W}px)">
        <div class="sch-head"><div class="lab">WBS / work package · owner</div><div class="sch-months" style="width:${W}px">${monthsHtml()}</div></div>
        <div class="sch-rows">${rows.join('')}</div>
        <div class="sch-over" style="left:var(--labw);width:${W}px;height:${H}px">${ov}</div>
      </div></div>
      ${legendHtml()}
      ${mode === 'lead' ? trayHtml(cur) : ''}
    </div>${ui.selected ? panelHtml(cur, prop, bt) : ''}`;
    if (keep) { const sc = el.querySelector('.sch-scroll'); sc.scrollTop = keep[0]; sc.scrollLeft = keep[1]; }
    wire(W);
  }

  function rowHtml(cls, lab, trk, h = ui.rowH) {
    return `<div class="sch-row ${cls}" style="height:${h}px"><div class="lab">${lab}</div><div class="trk" style="width:${Math.ceil((t1 - t0) * px())}px;height:${h}px">${trk}</div></div>`;
  }

  function barHtml(t, c, b, p, draft) {
    let h = '';
    if (ui.showBase && b) {
      const s = M.toDay(b.start), e = M.toDay(b.end);
      if (s !== c.start || e !== c.end) h += `<div class="bar-base" style="left:${X(s)}px;width:${Math.max(3, X(e) - X(s))}px" title="Baseline: ${M.fmt(s)} to ${M.fmt(e)}"></div>`;
    }
    if (c.pend > c.end) h += `<div class="bar-wh" style="left:${X(c.end)}px;width:${X(c.pend) - X(c.end)}px" title="Pessimistic finish ${M.fmt(c.pend)}"></div>`;
    const edit = canEditTask(t);
    const status = t.status || 'not_started';
    const lbl = (status === 'done' ? '✓ ' : status === 'at_risk' ? '⚠ ' : '') + t.name;
    const who = (t.assignees || []).map(a => memberName(a.memberId)).filter(Boolean);
    const tip = `${t.name}\n${M.fmt(c.start)} to ${M.fmtY(c.end)} (${M.expDur(t.dur)} d expected; ${t.dur.o}/${t.dur.m}/${t.dur.p})\n${M.STATUS[status] || status}, ${t.pct || 0}%${who.length ? '\nAssigned: ' + who.join(', ') : ''}${t.pass ? '\nPass: ' + t.pass : ''}${t.pendingCR ? '\nProposed by a lead (' + t.pendingCR + '), not yet approved' : ''}`;
    const wp = state.workPackages.find(w => w.id === t.wpId);
    const ph = M.phaseOf(state.config, wp ? wp.phase : 'build');
    h += `<div class="bar ${status}${t.ladder ? ' ladder' : ''}${edit ? ' edit' : ' ro'}${t.pendingCR ? ' pend' : ''}${ui.selected === t.id ? ' sel' : ''}" data-task="${t.id}" style="left:${X(c.start)}px;width:${Math.max(4, X(c.end) - X(c.start))}px;background:${ph.color};color:${M.inkOn(ph.color)}" title="${esc(tip)}">${esc(lbl)}${who.length ? `<span class="who">${who.length}👤</span>` : ''}<div class="pf" style="width:${t.pct || 0}%"></div>${edit ? '<div class="h" data-resize="1"></div>' : ''}</div>`;
    if (p && (p.start !== c.start || p.end !== c.end || draft)) {
      h += `<div class="bar-prop${draft || inDraftRipple(t.id) ? ' draft' : ''}" style="left:${X(p.start)}px;width:${Math.max(4, X(p.end) - X(p.start))}px" title="Proposed: ${M.fmt(p.start)} to ${M.fmt(p.end)}"></div>`;
    }
    return h;
  }
  function phTag(id) { const p = M.phaseOf(state.config, id); return `<span class="ph" style="background:${p.color};color:${M.inkOn(p.color)}">${esc(p.name)}</span>`; }
  function memberName(id) { const m = (state.members || []).find(x => x.id === id); return m ? m.name : null; }
  function inDraftRipple(id) { return !!(dprop && curS && (dprop[id].start !== curS[id].start || dprop[id].end !== curS[id].end)); }

  function monthsHtml() {
    let h = '';
    let d = new Date(t0 * 86400000);
    while (true) {
      const day = Math.round(d.getTime() / 86400000);
      if (day > t1) break;
      const nx = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      const w = (Math.min(t1, Math.round(nx.getTime() / 86400000)) - day) * px();
      const m = d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
      h += `<div style="left:${X(day)}px;width:${w}px">${m}${d.getUTCMonth() === 0 || day === t0 ? `<small>${d.getUTCFullYear()}</small>` : ''}</div>`;
      d = nx;
    }
    return h;
  }

  function legendHtml() {
    return `<div class="sch-legend">
      ${mode === 'pm' ? '<span><i class="lg-base"></i>Baseline</span>' : ''}<span><i class="lg-cur"></i>Current prediction</span>
      <span><i class="lg-prop"></i>Pending change request / proposed item</span>${mode === 'lead' ? '<span><i class="lg-draft"></i>Your draft (and ripple)</span>' : ''}
      <span><i class="lg-wh"></i>Pessimistic finish</span><span><i class="lg-gate"></i>Gate</span><span><i class="lg-today"></i>Today</span>
      <span>Phases: ${M.phasesOf(state.config).map(p => phTag(p.id)).join(' ')}</span>
      <span>Dark left edge = test-ladder step with pass criteria · ⚠ at risk · ✓ done</span></div>`;
  }

  // ---------- lead draft tray ----------
  function draftAdds() {
    if (!user) return [];
    const mine = x => x.pendingCR === 'draft' && x.draftBy === user.id;
    return [...state.wbs.filter(mine).map(x => ({ coll: 'wbs', id: x.id, name: x.name, kind: 'component' })),
      ...state.workPackages.filter(mine).map(x => ({ coll: 'workPackages', id: x.id, name: x.name, kind: 'work package' })),
      ...state.tasks.filter(mine).map(x => ({ coll: 'tasks', id: x.id, name: x.name, kind: 'task' }))];
  }
  function trayHtml() {
    const ids = Object.keys(ui.drafts);
    const adds = draftAdds();
    if (!ids.length && !adds.length) return '';
    const imp = M.impactOf(state, ui.drafts, user.id);
    const lines = ids.map(id => {
      const t = state.tasks.find(x => x.id === id), d = ui.drafts[id];
      const parts = [];
      if (d.start !== undefined) parts.push(`start → ${d.start ? M.fmt(d.start) : 'from links'}`);
      if (d.dur) parts.push(`duration ${M.expDur(t.dur)} → ${M.expDur(d.dur)} d`);
      return `<li><b>${esc(t.name)}</b>: ${parts.join(', ')}</li>`;
    }).join('') + adds.map(a => `<li><b>Add ${a.kind}</b>: ${esc(a.name)}</li>`).join('');
    const gates = imp.gates.length ? imp.gates.map(g => `<span class="slip">${esc(gateLabel(g.id))} ${sign(g.days)} d</span>`).join(', ') : 'no gate moves';
    const leads = imp.leads.length ? 'touches ' + imp.leads.map(l => esc(M.personName(state, l))).join(', ') : 'no other leads affected';
    const big = imp.gates.some(g => Math.abs(g.days) >= (+state.config.slipThresholdDays || 7));
    return `<div class="sch-tray">
      <div><h3>Draft change request · ${ids.length + adds.length} item${ids.length + adds.length > 1 ? 's' : ''}</h3><p class="tiny" style="margin:0;color:#b7c3ce">Additions already show on your schedule, marked as proposed, until the PM decides.</p><ul>${lines}</ul>
        <div class="impact">Impact (auto): ${gates}; ${leads}.${big ? '<br><b>Above the slip threshold: expect an in-person variance review.</b>' : ''}</div></div>
      <div><label class="field"><span>Reason</span><select data-act="reason"><option value="">Choose…</option>${Object.entries(M.REASONS).map(([k, v]) => `<option value="${k}" ${ui.reason === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="field"><span>Justification (required)</span><textarea data-act="just" placeholder="What changed, what evidence, what you tried to hold the date">${esc(ui.just)}</textarea></label>
        <div class="row"><button class="btn2 primary" data-act="submit-cr">Submit change request</button><button class="btn2" data-act="discard">Discard draft</button></div></div>
    </div>`;
  }

  // ---------- side panel ----------
  function panelHtml(cur, prop, bt) {
    const t = state.tasks.find(x => x.id === ui.selected);
    if (!t) return '';
    const c = cur[t.id];
    const wp = state.workPackages.find(w => w.id === t.wpId);
    const wbsId = M.taskWbs(state, t);
    const el = state.wbs.find(w => w.id === wbsId);
    const owner = M.ownerOfTask(state, t);
    const b = bt[t.id];
    const info = `<dl>
      <dt>WBS</dt><dd>${esc(wbsId)} ${esc(el ? el.name : '')}</dd>
      ${wp ? `<dt>Work pkg</dt><dd>${esc(wp.name)} (${esc(M.phaseOf(state.config, wp.phase).name)})</dd>` : ''}
      <dt>Owner</dt><dd>${esc(M.personName(state, owner))}</dd>
      <dt>Current</dt><dd>${M.fmt(c.start)} → ${M.fmtY(c.end)}</dd>
      ${b && mode === 'pm' ? `<dt>Baseline</dt><dd>${M.fmt(b.start)} → ${M.fmtY(b.end)} ${c.end - M.toDay(b.end) ? `<b style="color:var(--risk)">(${sign(c.end - M.toDay(b.end))} d)</b>` : ''}</dd>` : ''}
      ${!t.milestone ? `<dt>3-point</dt><dd>${t.dur.o} / ${t.dur.m} / ${t.dur.p} d → expect ${M.expDur(t.dur)} d</dd><dt>Status</dt><dd>${M.STATUS[t.status] || t.status}, ${t.pct || 0}%</dd>` : ''}
      <dt>After</dt><dd>${(t.deps || []).map(d => esc(nameOf(d))).join(', ') || 'none (chain start)'}</dd>
      ${!t.milestone ? `<dt>Assigned</dt><dd>${(t.assignees || []).map(a => esc(memberName(a.memberId) || '?') + (a.remind ? ` <span class="tiny muted">(remind ${a.daysBefore} d before)</span>` : '')).join(', ') || 'nobody yet'}</dd>` : ''}
      ${t.pendingCR ? `<dt>Status</dt><dd><span class="pill submitted">proposed${t.pendingCR !== 'draft' ? ' in ' + esc(t.pendingCR) : ' (draft)'}</span></dd>` : ''}
    </dl>${t.pass ? `<div class="pass"><b class="k">Pass criteria</b><br>${esc(t.pass)}</div>` : ''}${t.criteria ? `<div class="pass"><b class="k">Entry / exit criteria</b><br>${esc(t.criteria)}</div>` : ''}`;
    let body = '';
    if (mode === 'pm' || isOwnPending(t)) {
      const opts = state.tasks.filter(x => x.id !== t.id).sort((a, b2) => cur[a.id].start - cur[b2.id].start)
        .map(x => `<option value="${x.id}" ${(t.deps || []).includes(x.id) ? 'selected' : ''}>${esc(x.milestone ? '◆ ' + x.name : x.name)}</option>`).join('');
      body = `<form data-form="task">
        <label class="field"><span>Name</span><input type="text" name="name" value="${esc(t.name)}"></label>
        ${t.milestone ? `<label class="field"><span>Type</span><select name="gateType">${['SRR', 'PDR', 'CDR', 'TRR-1', 'TRR-2', 'TRR', 'MS'].map(k => `<option ${t.gateType === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
          <label class="field"><span>Entry / exit criteria</span><textarea name="criteria">${esc(t.criteria || '')}</textarea></label>` : ''}
        <label class="field"><span>${t.milestone ? 'Fixed date (blank = derived from tasks)' : 'Not before (blank = from links)'}</span><input type="date" name="start" value="${t.start || ''}"></label>
        ${!t.milestone ? `<div class="field"><span>Duration, days: optimistic / likely / pessimistic</span><div class="three">
          <input type="number" min="0" name="o" value="${t.dur.o}"><input type="number" min="0" name="m" value="${t.dur.m}"><input type="number" min="0" name="p" value="${t.dur.p}"></div></div>
          <div class="three"><label class="field"><span>Status</span><select name="status">${Object.entries(M.STATUS).map(([k, v]) => `<option value="${k}" ${t.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <label class="field"><span>% done</span><input type="number" min="0" max="100" name="pct" value="${t.pct || 0}"></label>
          <label class="field"><span>Ladder step</span><input type="checkbox" name="ladder" ${t.ladder ? 'checked' : ''}></label></div>
          <label class="field"><span>Pass criteria (test steps)</span><textarea name="pass">${esc(t.pass || '')}</textarea></label>` : ''}
        <label class="field"><span>Starts after (finish-to-start)</span><select multiple name="deps">${opts}</select></label>
        <div class="row"><button class="btn2 primary" type="submit">Save</button><button class="btn2 danger" type="button" data-act="del-task">${mode === 'pm' ? 'Delete' : 'Withdraw'}</button></div>
        ${mode === 'lead' ? '<p class="tiny muted">This task is your proposal, so you can edit it directly until the PM decides.</p>' : ''}
      </form>`;
    } else if (mode === 'lead' && canEditTask(t)) {
      const d = ui.drafts[t.id] || {};
      const dur = d.dur || t.dur;
      body = `<form data-form="draft">
        <p class="small muted">Changes here go into your draft change request. The PM approves them before the plan moves.</p>
        <label class="field"><span>Not before (blank = from links)</span><input type="date" name="start" value="${(d.start !== undefined ? d.start : t.start) || ''}"></label>
        <div class="field"><span>Remaining 3-point estimate, days</span><div class="three"><input type="number" min="0" name="o" value="${dur.o}"><input type="number" min="0" name="m" value="${dur.m}"><input type="number" min="0" name="p" value="${dur.p}"></div></div>
        <div class="row"><button class="btn2 primary" type="submit">Add to draft</button>${ui.drafts[t.id] ? '<button class="btn2" type="button" data-act="undraft">Remove from draft</button>' : ''}</div>
      </form>`;
    } else if (mode === 'lead') {
      body = `<p class="small muted">Owned by ${esc(M.personName(state, owner))}. Read-only for you.</p>`;
    }
    if (!t.milestone && (mode === 'pm' || canEditTask(t))) body += assignHtml(t);
    return `<aside class="sch-panel" aria-label="Task details"><button class="x" data-act="close" aria-label="Close">×</button>
      <div class="k">${t.milestone ? 'Gate / milestone' : t.ladder ? 'Test-ladder step' : 'Task'}</div><h3>${esc(t.name)}</h3>${info}${body}</aside>`;
  }

  function assignHtml(t) {
    const members = (state.members || []).filter(m => mode === 'pm' || (m.teams || []).includes(user.id) || (t.assignees || []).some(a => a.memberId === m.id));
    const def = +state.config.reminderDaysBefore || 3;
    const rows = members.map(m => {
      const a = (t.assignees || []).find(x => x.memberId === m.id);
      return `<tr><td><label><input type="checkbox" name="as-${m.id}" ${a ? 'checked' : ''}> ${esc(m.name)}</label>${!m.email ? ' <span class="tiny muted">(no email)</span>' : ''}</td>
        <td><label class="tiny"><input type="checkbox" name="rm-${m.id}" ${a ? (a.remind ? 'checked' : '') : 'checked'}> remind</label></td>
        <td><input type="number" min="0" name="db-${m.id}" value="${a ? a.daysBefore : def}" style="width:3.4rem" title="Days before the deadline"> <span class="tiny muted">d before</span></td></tr>`;
    }).join('');
    return `<form data-form="assign" style="margin-top:1rem;border-top:1px solid var(--line);padding-top:.7rem">
      <div class="k">Assign team members</div>
      ${members.length ? `<table class="t"><tbody>${rows}</tbody></table>
      <p class="tiny muted">Reminders email the person before the deadline (preview: logged as "would send", Supabase email later).</p>
      <button class="btn2 sm primary" type="submit">Save assignments</button>` : `<p class="small muted">No team members yet. Add them in ${mode === 'pm' ? 'a lead\'s team' : 'My team'} first.</p>`}</form>`;
  }

  // ---------- public rollup ----------
  function renderPublic() {
    const pub = state.published;
    if (!pub) { el.innerHTML = '<div class="card">Nothing published yet.</div>'; return; }
    const ds = pub.rows.flatMap(r => [M.toDay(r.start), M.toDay(r.end)]).concat(pub.gates.map(g => M.toDay(g.date)));
    t0 = monthStart(Math.min(...ds) - 5); t1 = Math.max(...ds) + 20;
    const W = Math.ceil((t1 - t0) * px());
    let gh = '';
    for (const g of pub.gates) {
      const d = M.toDay(g.date);
      gh += `<div class="dia" style="left:${X(d)}px;cursor:default" title="${esc(g.name)}: ${M.fmtY(d)}"></div><div class="dia-l" style="left:${X(d)}px">${esc(g.type === 'MS' ? 'HOP' : g.type)}</div>`;
    }
    const rows = [rowHtml('gates', '<span class="nm">Reviews & milestones</span>', gh, GROW)];
    for (const r of pub.rows) {
      const s = M.toDay(r.start), e = M.toDay(r.end);
      rows.push(rowHtml('l2', `<span class="id">${esc(r.id)}</span><span class="nm">${esc(r.name)}</span><span class="own">${r.pct}%</span>`,
        `<div class="sum" style="left:${X(s)}px;width:${X(e) - X(s)}px" title="${esc(r.name)}: ${M.fmt(s)} to ${M.fmtY(e)} · ${r.pct}% complete"><div class="pf" style="width:${r.pct}%"></div></div>`));
    }
    const H = GROW + pub.rows.length * ui.rowH;
    let ov = pub.gates.map(g => `<div class="gl" style="left:${X(M.toDay(g.date))}px"></div>`).join('');
    const td = M.todayDay();
    if (td >= t0 && td <= t1) ov += `<div class="today" style="left:${X(td)}px"><span>today</span></div>`;
    el.innerHTML = `<div class="sch" style="--labw:280px;--rh:${ui.rowH}px">
      <div class="sch-tools"><span class="sch-title">${esc(opts.title || 'HALO schedule')}</span>
        <span class="seg">${Object.keys(ZOOMS).map(z => `<button data-act="zoom" data-z="${z}" aria-pressed="${ui.zoom === z}">${z}</button>`).join('')}</span>
        <span class="grow"></span><span class="muted">Published ${M.fmtY(pub.at)}</span></div>
      <div class="sch-scroll"><div class="sch-inner" style="width:calc(var(--labw) + ${W}px)">
        <div class="sch-head"><div class="lab">Subsystem · % complete</div><div class="sch-months" style="width:${W}px">${monthsHtml()}</div></div>
        <div class="sch-rows">${rows.join('')}</div>
        <div class="sch-over" style="left:var(--labw);width:${W}px;height:${H}px">${ov}</div>
      </div></div>
      <div class="sch-legend"><span><i class="lg-cur" style="background:var(--night)"></i>Planned span</span><span><i style="background:var(--gold)"></i>Complete</span><span><i class="lg-gate"></i>Review or milestone</span><span><i class="lg-today"></i>Today</span>
      <span>SRR system requirements · PDR preliminary design · TRR test readiness · CDR critical design</span></div></div>`;
    el.querySelectorAll('[data-act="zoom"]').forEach(b => b.onclick = () => { ui.zoom = b.dataset.z; render(); });
  }

  // ---------- events ----------
  function wire() {
    const root = el;
    root.onclick = async e => {
      const a = e.target.closest('[data-act]');
      if (a && a.tagName !== 'INPUT' && a.tagName !== 'SELECT' && a.tagName !== 'TEXTAREA') return onAct(a.dataset.act, a.dataset, e);
      const dia = e.target.closest('.dia[data-task]');
      if (dia) { ui.selected = dia.dataset.task; render(); }
    };
    root.onchange = e => {
      const a = e.target.closest('[data-act]');
      if (!a) return;
      if (a.dataset.act === 'opt') { ui[a.dataset.k] = a.checked; render(); }
      if (a.dataset.act === 'reason') ui.reason = a.value;
    };
    root.oninput = e => { if (e.target.dataset.act === 'just') ui.just = e.target.value; };
    root.onsubmit = async e => {
      e.preventDefault();
      const f = e.target, fd = new FormData(f);
      const t = state.tasks.find(x => x.id === ui.selected);
      if (f.dataset.form === 'task') {
        const n = { ...t, name: fd.get('name') || t.name, start: fd.get('start') || null, deps: fd.getAll('deps') };
        if (t.milestone) { n.gateType = fd.get('gateType'); n.criteria = fd.get('criteria'); }
        else {
          n.dur = { o: +fd.get('o'), m: +fd.get('m'), p: +fd.get('p') };
          if (n.dur.o > n.dur.m) n.dur.o = n.dur.m; if (n.dur.p < n.dur.m) n.dur.p = n.dur.m;
          n.status = fd.get('status'); n.pct = Math.max(0, Math.min(100, +fd.get('pct'))); n.ladder = fd.get('ladder') === 'on'; n.pass = fd.get('pass');
          if (n.status === 'done') n.pct = 100;
        }
        if (createsCycle(n.id, n.deps)) return alert('That link would create a loop.');
        await store.saveTask(n);
        emit('change', { type: 'task', id: n.id });
      } else if (f.dataset.form === 'draft') {
        const dur = { o: +fd.get('o'), m: +fd.get('m'), p: +fd.get('p') };
        const d = {};
        const st = fd.get('start') || null;
        if (st !== (t.start || null)) d.start = st;
        if (dur.o !== t.dur.o || dur.m !== t.dur.m || dur.p !== t.dur.p) d.dur = dur;
        if (Object.keys(d).length) ui.drafts[t.id] = d; else delete ui.drafts[t.id];
        render();
      } else if (f.dataset.form === 'assign') {
        const members = state.members || [];
        const assignees = members.filter(m => fd.get('as-' + m.id) === 'on')
          .map(m => ({ memberId: m.id, remind: fd.get('rm-' + m.id) === 'on', daysBefore: Math.max(0, +fd.get('db-' + m.id) || 0) }));
        // keep assignees the form didn't show (e.g. another lead's member assigned by the PM)
        const shown = new Set(members.filter(m => f.querySelector(`[name="as-${m.id}"]`)).map(m => m.id));
        const kept = (t.assignees || []).filter(a => !shown.has(a.memberId));
        await store.saveTask({ ...t, assignees: [...kept, ...assignees] });
        emit('change', { type: 'assign', id: t.id });
      }
    };
    // drag / resize
    root.onpointerdown = e => {
      const bar = e.target.closest('.bar[data-task]');
      if (!bar || e.button !== 0) return;
      const t = state.tasks.find(x => x.id === bar.dataset.task);
      const editable = canEditTask(t);
      const resize = !!e.target.dataset.resize;
      const x0 = e.clientX;
      const left0 = parseFloat(bar.style.left), w0 = parseFloat(bar.style.width);
      let moved = false;
      bar.setPointerCapture(e.pointerId);
      const mv = ev => {
        const dx = ev.clientX - x0;
        if (Math.abs(dx) > 3) moved = true;
        if (!editable || !moved) return;
        if (resize) bar.style.width = Math.max(4, w0 + dx) + 'px'; else bar.style.left = (left0 + dx) + 'px';
      };
      const up = async ev => {
        bar.removeEventListener('pointermove', mv); bar.removeEventListener('pointerup', up);
        const days = Math.round((ev.clientX - x0) / px());
        if (!moved || !editable || !days) { ui.selected = t.id; render(); return; }
        const cur = M.computeSchedule(state.tasks, ui.drafts, state.config.projectStart)[t.id];
        const baseT = { ...t, ...(ui.drafts[t.id] || {}) };
        let change;
        if (resize) {
          const e0 = M.expDur(baseT.dur), e1 = Math.max(1, e0 + days), k = e0 ? e1 / e0 : 1;
          const dur = e0 ? { o: Math.round(baseT.dur.o * k), m: Math.round(baseT.dur.m * k), p: Math.round(baseT.dur.p * k) } : { o: e1, m: e1, p: e1 };
          change = { dur };
        } else change = { start: M.fromDay(cur.start + days) };
        if (mode === 'pm' || isOwnPending(t)) { await store.saveTask({ ...t, ...change }); emit('change', { type: 'task', id: t.id }); }
        else { ui.drafts[t.id] = { ...(ui.drafts[t.id] || {}), ...change }; ui.selected = t.id; render(); }
      };
      bar.addEventListener('pointermove', mv); bar.addEventListener('pointerup', up);
      e.preventDefault();
    };
  }

  async function onAct(act, ds) {
    const cfg = state.config;
    switch (act) {
      case 'zoom': ui.zoom = ds.z; return render();
      case 'rows': { const i = ROWS.indexOf(ui.rowH); ui.rowH = ROWS[Math.max(0, Math.min(ROWS.length - 1, (i < 0 ? 2 : i) + +ds.d))]; return render(); }
      case 'toggle': ui.expanded.has(ds.id) ? ui.expanded.delete(ds.id) : ui.expanded.add(ds.id); return render();
      case 'expand-all': state.wbs.forEach(w => ui.expanded.add(w.id)); return render();
      case 'collapse-all': ui.expanded.clear(); return render();
      case 'close': ui.selected = null; return render();
      case 'clear-preview': ui.previewCR = null; emit('preview', null); return render();
      case 'discard': {
        ui.drafts = {}; ui.reason = ''; ui.just = '';
        const adds = draftAdds();
        for (const a of adds.filter(a => a.coll === 'tasks')) await store.deleteTask(a.id);
        for (const a of adds.filter(a => a.coll === 'workPackages')) await store.deleteWorkPackage(a.id);
        for (const a of adds.filter(a => a.coll === 'wbs')) await store.deleteWbs(a.id);
        return adds.length ? undefined : render();
      }
      case 'undraft': delete ui.drafts[ui.selected]; return render();
      case 'submit-cr': {
        if (!ui.reason) return alert('Pick a reason for the change.');
        if (ui.just.trim().length < 15) return alert('Write a justification (at least a sentence). The PM sees it with the impact.');
        const changes = Object.entries(ui.drafts).map(([taskId, after]) => {
          const t = state.tasks.find(x => x.id === taskId);
          return { taskId, before: { start: t.start, dur: t.dur }, after: { start: after.start !== undefined ? after.start : t.start, dur: after.dur || t.dur } };
        });
        const impact = M.impactOf(state, ui.drafts, user.id);
        const adds = draftAdds();
        const cr = await store.saveChangeRequest({ leadId: user.id, createdAt: new Date().toISOString(), state: 'submitted', changes, adds, reason: ui.reason, justification: ui.just.trim(), impact: { gates: impact.gates, leads: impact.leads }, comment: '', decidedAt: null });
        ui.drafts = {}; ui.reason = ''; ui.just = '';
        const by = { wbs: state.wbs, workPackages: state.workPackages, tasks: state.tasks };
        for (const a of adds) { const rec = by[a.coll].find(x => x.id === a.id); if (rec) await store.save(a.coll, { ...rec, pendingCR: cr.id }); }
        emit('cr', cr);
        return;
      }
      case 'del-task': {
        const t = state.tasks.find(x => x.id === ui.selected);
        if (!confirm(`Delete "${t.name}"? Links to it are removed.`)) return;
        ui.selected = null; await store.deleteTask(t.id); return emit('change', { type: 'task' });
      }
      case 'add-gate': {
        const name = prompt('Gate or milestone name', 'Design review'); if (!name) return;
        const t = await store.saveTask({ wpId: null, name, gateType: 'MS', milestone: true, start: M.fromDay(M.todayDay() + 60), dur: { o: 0, m: 0, p: 0 }, deps: [], status: 'not_started', pct: 0, criteria: '' });
        ui.selected = t.id; return emit('change', { type: 'gate' });
      }
      case 'add-el': {
        const parent = state.wbs.find(w => w.id === ds.id);
        const kids = state.wbs.filter(w => w.parent === parent.id);
        const n = kids.reduce((m, w) => Math.max(m, +w.id.split('.').pop()), 0) + 1;
        const name = prompt(`New element under ${parent.id} ${parent.name}`, ''); if (!name) return;
        const id = parent.id + '.' + n;
        await store.saveWbs({ id, name, parent: parent.id, level: parent.level + 1, ...(parent.level === 1 ? { owner: null, charter: blankCharter() } : {}), ...pendFlags() });
        ui.expanded.add(parent.id); return emit('change', { type: 'wbs' });
      }
      case 'add-wp': {
        const el = state.wbs.find(w => w.id === ds.id);
        const wps = await workPackageDialog(state.config, el); if (!wps) return;
        for (const w of wps) await store.saveWorkPackage({ wbsId: ds.id, phase: w.phase, name: w.name, ...pendFlags() });
        ui.expanded.add(ds.id); return emit('change', { type: 'wp' });
      }
      case 'ren-el': {
        const w = state.wbs.find(x => x.id === ds.id);
        const name = prompt('Rename WBS element', w.name); if (!name) return;
        await store.saveWbs({ ...w, name }); return emit('change', { type: 'wbs' });
      }
      case 'del-el': {
        const w = state.wbs.find(x => x.id === ds.id);
        if (!confirm(`Delete ${w.id} ${w.name} and everything under it (elements, work packages, tasks)?`)) return;
        await store.deleteWbs(w.id); return emit('change', { type: 'wbs' });
      }
      case 'ren-wp': {
        const w = state.workPackages.find(x => x.id === ds.id);
        const name = prompt('Rename work package', w.name); if (!name) return;
        await store.saveWorkPackage({ ...w, name }); return emit('change', { type: 'wp' });
      }
      case 'del-wp': {
        const w = state.workPackages.find(x => x.id === ds.id);
        if (!confirm(`Delete work package "${w.name}" and its tasks?`)) return;
        await store.deleteWorkPackage(w.id); return emit('change', { type: 'wp' });
      }
      case 'add-task': {
        const ts = state.tasks.filter(t => t.wpId === ds.id);
        const last = ts[ts.length - 1];
        const t = await store.saveTask({ wpId: ds.id, name: 'New task', start: last ? null : M.fromDay(Math.max(M.todayDay(), M.toDay(cfg.projectStart))), dur: { o: 7, m: 10, p: 16 }, deps: last ? [last.id] : [], status: 'not_started', pct: 0, ladder: false, pass: '', milestone: false, assignees: [], ...pendFlags() });
        ui.selected = t.id; return emit('change', { type: 'task' });
      }
    }
  }

  // ---------- utils ----------
  function pendFlags() { return mode === 'lead' ? { pendingCR: 'draft', draftBy: user.id } : {}; }
  function emit(ev, data) { (listeners[ev] || []).forEach(f => f(data)); }
  function nameOf(id) { const t = state.tasks.find(x => x.id === id); return t ? t.name : id; }
  function gateLabel(id) { const t = state.tasks.find(x => x.id === id); return t ? (t.gateType === 'MS' ? t.name : t.gateType + ' ' + t.name.split(' ')[0]) : id; }
  function weightedPct(ts) { let w = 0, d = 0; for (const t of ts) { const x = Math.max(1, M.expDur(t.dur)); w += x; d += x * (t.pct || 0) / 100; } return w ? Math.round(100 * d / w) : 0; }
  function createsCycle(id, deps) {
    const by = new Map(state.tasks.map(t => [t.id, t.id === id ? deps : t.deps || []]));
    const seen = new Set();
    const walk = x => { if (x === id) return true; if (seen.has(x)) return false; seen.add(x); return (by.get(x) || []).some(walk); };
    return deps.some(walk);
  }

  unsub = store.subscribe(refresh);
  refresh();

  return {
    on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); return this; },
    preview(crId) { ui.previewCR = crId; ui.showPending = true; render(); if (crId) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
    select(taskId) { ui.selected = taskId; render(); },
    refresh,
    destroy() { unsub && unsub(); el.innerHTML = ''; },
  };
}

/** Drafted additions are private to the lead drafting them until submitted. */
function hideOthersDrafts(s, user) {
  const hide = x => x.pendingCR === 'draft' && (!user || x.draftBy !== user.id);
  const gone = new Set(s.tasks.filter(hide).map(t => t.id));
  s.wbs = s.wbs.filter(x => !hide(x));
  s.workPackages = s.workPackages.filter(x => !hide(x));
  s.tasks = s.tasks.filter(x => !hide(x)).map(t => ({ ...t, deps: (t.deps || []).filter(d => !gone.has(d)) }));
  return s;
}
export function blankCharter() { return { scope: '', deliverables: '', acceptance: '', interfaces: '', version: 1, signedLead: null, signedPM: null }; }
function monthStart(day) { const d = new Date(day * 86400000); return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 86400000); }
function groupBy(arr, f) { const o = {}; for (const x of arr) (o[f(x)] = o[f(x)] || []).push(x); return o; }
function byWbsId(a, b) { const x = a.id.split('.').map(Number), y = b.id.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; }
function sign(n) { return (n > 0 ? '+' : '') + n; }

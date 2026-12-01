// Small modal form, used where window.prompt can't offer a choice list (e.g. picking a phase).
// formDialog({ title, intro, fields, okLabel, validate }) -> Promise<values | null>
//   fields: [{ name, label, type: 'text' | 'number' | 'color' | 'select', value, options: [{ value, label }], required, placeholder, help }]
//   validate(values) may return an error string to keep the dialog open.
import * as M from './model.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function formDialog({ title, intro = '', fields, okLabel = 'Save', validate }) {
  return new Promise(resolve => {
    const dlg = document.createElement('dialog');
    dlg.className = 'hx-dlg';
    const input = f => f.type === 'select'
      ? `<select name="${f.name}">${f.options.map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(f.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
      : `<input type="${f.type || 'text'}" name="${f.name}" value="${esc(f.value ?? '')}" ${f.required ? 'required' : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}>`;
    dlg.innerHTML = `<form method="dialog">
      <h2>${esc(title)}</h2>${intro ? `<p class="small muted">${intro}</p>` : ''}
      ${fields.map(f => `<label class="field"><span>${esc(f.label)}</span>${input(f)}${f.help ? `<small class="tiny muted">${f.help}</small>` : ''}</label>`).join('')}
      <div class="err" aria-live="polite"></div>
      <div class="row"><span class="grow"></span><button class="btn2" type="button" value="cancel">Cancel</button><button class="btn2 primary" type="submit">${esc(okLabel)}</button></div></form>`;
    document.body.appendChild(dlg);
    const form = dlg.querySelector('form'), err = dlg.querySelector('.err');
    let done = false;
    const finish = v => { if (done) return; done = true; dlg.close(); dlg.remove(); resolve(v); };
    dlg.querySelector('button[value=cancel]').onclick = () => finish(null);
    dlg.addEventListener('cancel', e => { e.preventDefault(); finish(null); });
    form.onsubmit = e => {
      e.preventDefault();
      const fd = new FormData(form);
      const v = Object.fromEntries(fields.map(f => [f.name, String(fd.get(f.name) ?? '').trim()]));
      const msg = validate && validate(v);
      if (msg) { err.textContent = msg; return; }
      finish(v);
    };
    dlg.showModal();
    const first = form.querySelector('input:not([type=color]), select');
    if (first) { first.focus(); if (first.select) first.select(); }
  });
}

/**
 * Ask for a new work package under WBS element `el`: name + phase dropdown (from config.phases),
 * with an extra "one of each phase" choice. Returns [{ name, phase }] or null.
 */
export async function workPackageDialog(config, el) {
  const phases = M.phasesOf(config);
  const v = await formDialog({
    title: 'New work package',
    intro: `Under <b>${esc(el.id)} ${esc(el.name)}</b>. A work package is one component × one phase.`,
    okLabel: 'Add',
    fields: [
      { name: 'name', label: 'Name', value: el.name, required: true },
      { name: 'phase', label: 'Phase', type: 'select', value: phases.some(p => p.id === 'build') ? 'build' : phases[0].id,
        options: [...phases.map(p => ({ value: p.id, label: p.name })), { value: '*', label: `One of each phase (${phases.length} work packages)` }] },
    ],
    validate: v => (!v.name ? 'Give it a name.' : ''),
  });
  if (!v) return null;
  if (v.phase === '*') return phases.map(p => ({ name: `${v.name} ${p.name.toLowerCase()}`, phase: p.id }));
  return [{ name: v.name, phase: v.phase }];
}

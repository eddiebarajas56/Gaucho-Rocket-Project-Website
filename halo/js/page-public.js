import { store, M, topbar, esc } from './common.js';
import { createSchedule } from './schedule.js';

const user = await store.currentUser();
topbar(user, 'public.html');
const app = document.getElementById('app');
app.innerHTML = `<div class="pub-hero"><div class="wrap"><div class="k" style="color:#b7c3ce">Gaucho Rocket Project</div>
  <h1>HALO schedule</h1><p>Where our vertical takeoff, vertical landing rocket stands: one bar per subsystem, plus the design reviews and test milestones on the way to the first tethered hop.</p></div></div>
  <main class="hx-main"><div id="note"></div><div id="sched"></div>
  <p class="tiny muted" style="margin-top:.6rem">This page shows only the schedule the team last published. It updates when the project manager publishes a new version.</p></main>`;
createSchedule(document.getElementById('sched'), { mode: 'public', store, title: 'HALO program' });
async function note() {
  const p = await store.getPublished();
  document.getElementById('note').innerHTML = p ? `<div class="banner ok"><span>Updated <b>${M.fmtY(p.at)}</b>${p.note ? ` · ${esc(p.note)}` : ''}</span></div>` : '';
}
store.subscribe(note); note();

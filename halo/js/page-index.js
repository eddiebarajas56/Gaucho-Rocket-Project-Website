import { store, topbar, esc } from './common.js';

const me = await store.currentUser();
if (me) location.href = me.role === 'pm' ? 'pm.html' : 'lead.html';
topbar(null, 'index.html');
const s = await store.snapshot();
const leads = s.people.filter(p => p.role === 'lead');

document.getElementById('app').innerHTML = `<div class="login-wrap"><form class="login" id="f">
  <div class="k">Gaucho Rocket Project</div>
  <h1>HALO team</h1>
  <p class="muted small">Schedule, check-ins and change requests for the HALO build. Leads and the PM sign in here; everyone else can see the <a href="public.html">public schedule</a>.</p>
  <label class="field"><span>Username</span><input type="text" name="u" autocomplete="username" required></label>
  <label class="field"><span>Password</span><input type="password" name="p" autocomplete="current-password" required></label>
  <div class="err" id="err"></div>
  <button class="btn2 primary" type="submit" style="width:100%;justify-content:center;padding:.65rem">Sign in</button>
  <div class="demo-creds"><b>Demo logins</b> (pretend auth, password <code>halo</code> for all). Click to fill:<br>
    <button type="button" data-u="pm">pm</button> (Casey, PM) ·
    ${leads.map(l => `<button type="button" data-u="${esc(l.username)}">${esc(l.username)}</button>`).join(' ')}
  </div>
</form></div>`;

const f = document.getElementById('f');
f.querySelectorAll('[data-u]').forEach(b => b.onclick = () => { f.u.value = b.dataset.u; f.p.value = 'halo'; f.p.focus(); });
f.onsubmit = async e => {
  e.preventDefault();
  try {
    const u = await store.signIn(f.u.value, f.p.value);
    location.href = u.role === 'pm' ? 'pm.html' : 'lead.html';
  } catch (err) { document.getElementById('err').textContent = err.message; }
};

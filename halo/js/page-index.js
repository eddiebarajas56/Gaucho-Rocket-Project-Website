import { store, topbar } from './common.js';

const me = await store.currentUser();
if (me && me.active) location.href = !me.password_set ? 'set-password.html' : me.role === 'pm' ? 'pm.html' : 'lead.html';
topbar(null, 'index.html');

document.getElementById('app').innerHTML = `<div class="login-wrap"><form class="login" id="f">
  <div class="k">Gaucho Rocket Project</div>
  <h1>HALO team</h1>
  <p class="muted small">Schedule, check-ins and change requests for the HALO build. Leads and the PM sign in here; everyone else can see the <a href="public.html">public schedule</a>.</p>
  <label class="field"><span>Email</span><input type="text" name="u" autocomplete="username" inputmode="email" required></label>
  <label class="field"><span>Password</span><input type="password" name="p" autocomplete="current-password" required></label>
  <div class="err" id="err"></div>
  <button class="btn2 primary" type="submit" style="width:100%;justify-content:center;padding:.65rem">Sign in</button>
  <p class="small" style="margin-top:1rem"><button type="button" class="btn2 sm" id="link">First time, or forgot your password?</button></p>
  <p class="tiny muted">New leads get an invite email from the PM. Use the link in it to set your password.</p>
</form></div>`;

const f = document.getElementById('f');
const err = document.getElementById('err');
f.onsubmit = async e => {
  e.preventDefault(); err.textContent = '';
  try {
    const u = await store.signIn(f.u.value, f.p.value);
    if (!u) throw new Error('No HALO profile for this account. Ask the PM for an invite.');
    if (!u.active) { await store.signOut(); throw new Error('This account has been deactivated.'); }
    location.href = !u.password_set ? 'set-password.html' : u.role === 'pm' ? 'pm.html' : 'lead.html';
  } catch (x) { err.textContent = x.message; }
};
document.getElementById('link').onclick = async () => {
  err.textContent = '';
  const email = f.u.value.trim();
  if (!email) { err.textContent = 'Type your email above first.'; return; }
  try { await store.sendPasswordLink(email); err.style.color = 'var(--ok)'; err.textContent = 'Check your email for a link to set your password.'; }
  catch (x) { err.textContent = x.message; }
};

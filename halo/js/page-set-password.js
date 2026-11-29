import { store, topbar, esc } from './common.js';

topbar(null, '');
const app = document.getElementById('app');
const session = await store.waitForSession();
const me = session ? await store.currentUser() : null;

if (!session || !me) {
  app.innerHTML = `<div class="login-wrap"><div class="login"><div class="k">Gaucho Rocket Project</div><h1>Link expired</h1>
    <p class="small">This sign-in link has expired or was already used. Go to <a href="index.html">sign in</a>, type your email and press "First time, or forgot your password?" to get a new one.</p></div></div>`;
} else {
  app.innerHTML = `<div class="login-wrap"><form class="login" id="f">
    <div class="k">Gaucho Rocket Project</div>
    <h1>Set your password</h1>
    <p class="small muted">Signed in as <b>${esc(me.email)}</b>${me.role === 'pm' ? ' (PM)' : ''}. Choose the password you'll use from now on.</p>
    <label class="field"><span>New password</span><input type="password" name="p" autocomplete="new-password" minlength="10" required></label>
    <label class="field"><span>Repeat it</span><input type="password" name="q" autocomplete="new-password" minlength="10" required></label>
    <p class="tiny muted">At least 10 characters.</p>
    <div class="err" id="err"></div>
    <button class="btn2 primary" type="submit" style="width:100%;justify-content:center;padding:.65rem">Save password</button>
  </form></div>`;
  const f = document.getElementById('f');
  f.onsubmit = async e => {
    e.preventDefault();
    const err = document.getElementById('err');
    if (f.p.value.length < 10) { err.textContent = 'Use at least 10 characters.'; return; }
    if (f.p.value !== f.q.value) { err.textContent = "The two passwords don't match."; return; }
    try { await store.setPassword(f.p.value); location.href = me.role === 'pm' ? 'pm.html' : 'lead.html'; }
    catch (x) { err.textContent = x.message; }
  };
}

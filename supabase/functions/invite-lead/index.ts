// Supabase Edge Function: invite-lead
// Called from the PM console. Verifies the caller is the active PM, then sends a Supabase
// invite email to the new lead and (optionally) assigns them L2 WBS items.
// The service_role key is provided to Edge Functions by Supabase as an env var; it never
// appears in the site or the repo.
import { createClient } from 'npm:@supabase/supabase-js@2';

let cors: Record<string, string> = {};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// Service key: Supabase injects SUPABASE_SERVICE_ROLE_KEY into Edge Functions. If your project only
// has the newer secret keys, add a function secret named HALO_SERVICE_KEY with the sb_secret_ value.
function serviceKey(): string | undefined {
  return Deno.env.get('HALO_SERVICE_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || undefined;
}

Deno.serve(async (req) => {
  cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': req.headers.get('Access-Control-Request-Headers') || 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const service = serviceKey();
  if (!service) return json({ error: 'Server is missing its service key (see comment in invite-lead/index.ts)' }, 500);
  const admin = createClient(url, service, { auth: { persistSession: false } });

  // 1. who is calling?
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: who, error: whoErr } = await admin.auth.getUser(token);
  if (whoErr || !who?.user) return json({ error: 'Not signed in' }, 401);
  const { data: prof } = await admin.from('profiles').select('role, active').eq('id', who.user.id).single();
  if (!prof || prof.role !== 'pm' || !prof.active) return json({ error: 'Only the PM can invite leads' }, 403);

  // 2. validate input
  let body: { email?: string; name?: string; l2s?: string[]; redirectTo?: string };
  try { body = await req.json(); } catch { return json({ error: 'Bad JSON' }, 400); }
  const email = String(body.email || '').trim().toLowerCase();
  const name = String(body.name || '').trim().slice(0, 80);
  const l2s = Array.isArray(body.l2s) ? body.l2s.filter((x) => /^1\.\d+$/.test(String(x))) : [];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Enter a valid email' }, 400);

  // 3. invite (Supabase checks redirectTo against the project's allowed redirect URLs)
  const { data: inv, error: invErr } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { name },
    redirectTo: body.redirectTo,
  });
  if (invErr || !inv?.user) return json({ error: invErr?.message || 'Invite failed' }, 400);
  const uid = inv.user.id;

  // The signup trigger creates the profile; make sure name / role are right.
  await admin.from('profiles').upsert({ id: uid, email, name: name || email.split('@')[0], title: 'Subteam lead', role: 'lead', active: true });

  // 4. hand over L2 items
  for (const id of l2s) {
    const { data: row } = await admin.from('wbs').select('data').eq('id', id).single();
    if (!row || row.data?.level !== 2) continue;
    await admin.from('wbs').update({ owner: uid, data: { ...row.data, owner: uid }, updated_at: new Date().toISOString() }).eq('id', id);
  }
  return json({ id: uid, email });
});

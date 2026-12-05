// Receives a forwarded SMS, parses it, and queues it for the user to review in the app.
// Deploy with JWT verification OFF (the phone sends a secret token instead of a login).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import './smsparse.js';

const LTParse = (globalThis as any).LTParse;
const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

async function readBody(req: Request): Promise<Record<string, string>> {
  const ct = req.headers.get('content-type') || '';
  const text = await req.text();
  if (ct.includes('json')) { try { const o = JSON.parse(text); return typeof o === 'object' && o ? o : { message: text }; } catch { return { message: text }; } }
  if (ct.includes('urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  return { message: text }; // plain text body
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (req.method !== 'POST' && req.method !== 'GET') return json({ error: 'method' }, 405);
  const url = new URL(req.url);
  const body = req.method === 'POST' ? await readBody(req) : {};
  const token = url.searchParams.get('token') || req.headers.get('x-token') || body.token || '';
  const message = body.message || body.body || body.text || body.sms || body.content || url.searchParams.get('message') || '';
  const sender = body.from || body.sender || body.address || url.searchParams.get('from') || '';
  if (!token || token.length < 20) return json({ error: 'token' }, 401);

  const { data: row } = await sb.from('sms_tokens').select('user_id').eq('token', token).maybeSingle();
  if (!row) return json({ error: 'token' }, 401);
  if (!message) return json({ ok: true, status: 'empty' });

  const parsed = LTParse.parse(message, sender);
  if (!parsed) return json({ ok: true, status: 'ignored' }); // OTPs, ads, etc. are never stored

  // Addis Ababa date if the SMS had none
  if (!parsed.date) parsed.date = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);

  const { error } = await sb.from('sms_inbox').insert({
    user_id: row.user_id, dedupe_key: parsed.key, parsed, raw: null, // the SMS text itself is never stored
  });
  if (error) {
    if (error.code === '23505') return json({ ok: true, status: 'duplicate' });
    return json({ error: 'save' }, 500);
  }
  return json({ ok: true, status: 'queued' });
});

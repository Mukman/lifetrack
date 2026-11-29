/* Login + cloud sync for LifeTrack (Supabase). Falls back to local-only if not configured. */
window.LTSync = (() => {
  const cfg = window.LT_CONFIG || {};
  const enabled = !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
  const sb = enabled ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;
  let user = null;
  const api = { enabled, getUser: () => user, status: enabled ? 'signed-out' : 'local', onStatus: () => {} };
  const setStatus = s => { api.status = s; api.onStatus(s); };

  api.init = async () => {
    if (!enabled) return null;
    const { data } = await sb.auth.getSession();
    user = data.session ? data.session.user : null;
    sb.auth.onAuthStateChange((_e, session) => { user = session ? session.user : null; });
    setStatus(user ? 'synced' : 'signed-out');
    return user;
  };
  api.signIn = async (email, password) => {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error; user = data.user; return user;
  };
  api.signUp = async (email, password) => {
    const { data, error } = await sb.auth.signUp({ email, password });
    if (error) throw error;
    if (!data.session) return null; // email confirmation required
    user = data.user; return user;
  };
  api.resetPassword = async email => {
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) throw error;
  };
  api.signOut = async () => { await sb.auth.signOut(); user = null; setStatus('signed-out'); };
  api.pull = async () => {
    const { data, error } = await sb.from('user_data').select('data, updated_at').eq('user_id', user.id).maybeSingle();
    if (error) throw error; return data; // null if no row yet
  };
  api.push = async (state) => {
    setStatus('syncing');
    const updated_at = new Date().toISOString();
    const { error } = await sb.from('user_data').upsert({ user_id: user.id, data: state, updated_at });
    if (error) { setStatus('offline'); throw error; }
    setStatus('synced'); return updated_at;
  };
  // ---- SMS inbox (messages forwarded from the phone, parsed by the sms-ingest edge function) ----
  api.endpoint = () => cfg.SUPABASE_URL + '/functions/v1/sms-ingest';
  api.getToken = async () => {
    const { data, error } = await sb.from('sms_tokens').select('token').eq('user_id', user.id).maybeSingle();
    if (error) throw error; return data ? data.token : null;
  };
  api.makeToken = async () => {
    const b = new Uint8Array(24); crypto.getRandomValues(b);
    const token = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    const { error } = await sb.from('sms_tokens').upsert({ user_id: user.id, token });
    if (error) throw error; return token;
  };
  // Fetch queued messages, then wipe their raw text on the server (the app keeps them until reviewed).
  api.takeInbox = async () => {
    const { data, error } = await sb.from('sms_inbox').select('id, parsed, raw').eq('status', 'new').order('created_at').limit(100);
    if (error) throw error;
    if (data.length) {
      const { error: e2 } = await sb.from('sms_inbox').update({ status: 'fetched', raw: null }).in('id', data.map(r => r.id));
      if (e2) throw e2;
    }
    return data;
  };
  return api;
})();

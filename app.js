/* LifeTrack: tasks, habits, My Day, money, budget, savings.
   Data is cached in this browser (localStorage) and synced to the cloud when signed in (see sync.js). */
(() => {
  'use strict';
  const UI = window.LTUI, CH = window.LTCharts;

  const KEY = 'lifetrack.v1';
  const TZ = 'Africa/Addis_Ababa';
  const CATEGORIES = ['Food', 'Transport', 'Rent', 'Utilities', 'Phone & Internet', 'Health', 'Education', 'Family', 'Shopping', 'Entertainment', 'Other'];
  const INCOME_CATEGORIES = ['Salary', 'Business', 'Freelance', 'Gift', 'Other'];

  // ---------- state ----------
  const blank = () => ({
    version: 1,
    tasks: [], habits: [], tx: [], budgets: {}, goals: [], loans: [], recurring: [], alarms: [], inbox: [], dismissed: [], accBal: {},
    settings: { currency: 'ETB', theme: 'auto', reminder: { on: false, time: '08:00' } },
  });
  let S = load();
  let tab = (location.hash || '#today').slice(1);
  let monthView = todayStr().slice(0, 7);

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return Object.assign(blank(), JSON.parse(raw));
    } catch (e) { console.warn('load failed', e); }
    return blank();
  }
  const TS_KEY = 'lifetrack.ts', SYNC_KEY = 'lifetrack.synced', SKIP_KEY = 'lifetrack.nologin';
  const lget = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const lset = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  function save(fromRemote) {
    try { localStorage.setItem(KEY, JSON.stringify(S)); }
    catch (e) { toast('Could not save. Storage may be full.', 'error'); }
    if (!fromRemote) { lset(TS_KEY, new Date().toISOString()); scheduleSync(); }
  }

  // ---------- cloud sync ----------
  const Sync = window.LTSync;
  let syncTimer, dirty = false, pushing = false, syncFailed = false, booting = !!(Sync && Sync.enabled);
  function isBlank() { return !S.recurring.length && !S.tasks.length && !S.habits.length && !S.tx.length && !S.goals.length && !(S.loans || []).length && !Object.keys(S.budgets).length; }
  function scheduleSync() {
    if (!Sync || !Sync.enabled || !Sync.getUser()) return;
    dirty = true; clearTimeout(syncTimer); syncTimer = setTimeout(pushNow, 1200);
  }
  async function pushNow() {
    if (!Sync.getUser() || pushing) return;
    pushing = true;
    try { const at = await Sync.push(S); lset(SYNC_KEY, at); dirty = false; syncFailed = false; }
    catch (e) { console.warn('sync failed', e); syncFailed = true; clearTimeout(syncTimer); syncTimer = setTimeout(pushNow, 15000); }
    pushing = false; renderChrome();
  }
  function adopt(data) {
    S = Object.assign(blank(), data); S.settings = Object.assign(blank().settings, data.settings || {});
    processRecurring(true); save(true); applyTheme(); render();
  }
  // Decide between cloud and device data after login / on resume.
  async function reconcile(firstLogin) {
    if (!Sync || !Sync.getUser()) return;
    try {
      const remote = await Sync.pull(); syncFailed = false;
      const localTs = lget(TS_KEY) || '';
      const synced = lget(SYNC_KEY) || '';
      if (!remote) { await pushNow(); return; } // first time: uploads data already on this device (import)
      const remoteNewer = remote.updated_at > synced;
      const localChanged = localTs > synced;
      if (firstLogin && !isBlank() && !synced) {
        const useCloud = await UI.confirm({ title: 'This account already has data', message: 'Use the cloud data (replaces what is on this device), or keep this device\'s data and overwrite the cloud?', ok: 'Use cloud data', cancel: 'Keep this device' });
        if (useCloud) { adopt(remote.data); lset(SYNC_KEY, remote.updated_at); toast('Loaded your cloud data'); }
        else { lset(SYNC_KEY, ''); await pushNow(); toast('Uploaded this device\'s data'); }
        return;
      }
      if (remoteNewer && !localChanged) { adopt(remote.data); lset(SYNC_KEY, remote.updated_at); }
      else if (localChanged) await pushNow();
    } catch (e) { console.warn('reconcile failed', e); syncFailed = true; renderChrome(); }
  }
  async function resync() { if (dirty) await pushNow(); else await reconcile(false); return fetchInbox(); }
  window.addEventListener('online', () => { renderChrome(); resync(); });
  window.addEventListener('offline', renderChrome);

  // ---------- SMS inbox ----------
  const ACCOUNTS = { cash: 'Cash', cbe: 'CBE', hijra: 'Hijra Bank', telebirr: 'Telebirr', bank: 'Other bank' };
  const LT = () => window.LTParse;
  function knownKey(k) { return S.tx.some(t => t.key === k) || S.inbox.some(i => i.key === k) || S.dismissed.includes(k); }
  function queueSms(p, raw) {
    if (!p || knownKey(p.key)) return false;
    if (!p.date) p.date = todayStr();
    S.inbox.push({ id: uid(), key: p.key, kind: p.kind, amount: p.amount, fee: p.fee || 0, balance: p.balance, date: p.date, ref: p.ref || '',
      counterparty: p.counterparty || '', category: p.category || 'Other', account: p.account || 'bank' });
    return true;
  }
  // Register a parsed SMS straight into the transactions (no confirm step).
  function autoAdd(p, raw) {
    if (!p || knownKey(p.key)) return false;
    const date = p.date || todayStr();
    const transfer = p.kind === 'transfer';
    const type = p.kind === 'income' ? 'income' : 'expense';
    S.tx.push({ id: uid(), type, amount: p.amount, category: transfer ? 'Transfer' : (p.category || 'Other'), date, account: p.account || 'bank',
      note: p.counterparty || '', key: p.key, transfer: transfer || undefined, pending: true, created: Date.now() });
    if (p.fee && !transfer) S.tx.push({ id: uid(), type: 'expense', amount: p.fee, category: 'Other', date, account: p.account || 'bank', note: 'Bank fee', feeOf: p.key, pending: true, created: Date.now() });
    setAccBal(p.account || 'bank', p.balance, date);
    return true;
  }
  async function fetchInbox(quiet) {
    if (!Sync || !Sync.enabled || !Sync.getUser()) return;
    try {
      const rows = await Sync.takeInbox();
      let n = 0;
      for (const r of rows) if (r.parsed && autoAdd(r.parsed, r.raw)) n++;
      if (n) { save(); render(); if (!quiet) toast(n + ' new from SMS added'); }
    } catch (e) { console.warn('inbox fetch failed', e); }
  }
  function setAccBal(acc, bal, date) {
    if (bal === null || bal === undefined) return;
    const cur = S.accBal[acc];
    if (!cur || date >= cur.date) S.accBal[acc] = { amt: bal, date };
  }
  function inboxCard() {
    const rows = S.inbox;
    const accOpts = sel => Object.entries(ACCOUNTS).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${v}</option>`).join('');
    const catOpts = (sel, income) => (income ? INCOME_CATEGORIES : CATEGORIES).map(c => `<option ${c === sel ? 'selected' : ''}>${c}</option>`).join('');
    return `<section class="card"><h2>From SMS ${rows.length ? `<span class="muted">${rows.length} to review</span>` : ''}</h2>
      ${rows.map(i => `<form class="row smsitem" data-form="smsOk" data-id="${i.id}">
        <div class="grow"><strong class="${i.kind === 'income' ? 'pos' : i.kind === 'transfer' ? '' : 'neg'}">${i.kind === 'income' ? '+' : '−'}${money(i.amount)}</strong>
          <span class="muted"> · ${fmtDate(i.date)}${i.counterparty ? ' · ' + esc(i.counterparty) : ''}${i.fee ? ' · fee ' + money(i.fee) : ''}</span></div>
        <select name="kind" aria-label="What was this?" data-act="smsKind">
          <option value="expense" ${i.kind === 'expense' ? 'selected' : ''}>Spent</option>
          <option value="income" ${i.kind === 'income' ? 'selected' : ''}>Received</option>
          <option value="transfer" ${i.kind === 'transfer' ? 'selected' : ''}>Moved between my accounts</option></select>
        <select name="account" aria-label="Account">${accOpts(i.account)}</select>
        <select name="category" aria-label="Category">${catOpts(i.category, i.kind === 'income')}</select>
        <button>Confirm</button><button type="button" class="chip" data-act="smsSkip" data-id="${i.id}">Reject</button>
      </form>`).join('') || '<p class="muted" style="margin:0">Nothing to review. Bank and Telebirr SMS are added automatically when you open LifeTrack, or paste one below.</p>'}
      <details style="margin-top:12px"><summary class="muted">Paste an SMS</summary>
        <form data-form="smsPaste" style="margin-top:8px">
          <textarea name="sms" rows="4" required placeholder="Paste a bank or Telebirr message here" style="width:100%;box-sizing:border-box"></textarea>
          <button style="margin-top:8px">Add</button>
        </form></details>
    </section>`;
  }
  function accountsCard() {
    const rows = Object.entries(S.accBal);
    if (!rows.length) return '';
    return `<section class="card"><h2>Accounts <span class="muted">balance from last SMS</span></h2><ul class="list">
      ${rows.map(([k, v]) => `<li><div class="grow"><div>${esc(ACCOUNTS[k] || k)}</div><div class="muted">${fmtDate(v.date)}</div></div><strong>${money(v.amt)}</strong></li>`).join('')}</ul></section>`;
  }
  function smsSetupCard() {
    if (!Sync || !Sync.enabled) return '';
    if (!Sync.getUser()) return `<section class="card"><h2>Auto-import SMS</h2><p class="muted" style="margin:0">Sign in first, then you can connect your bank and Telebirr messages.</p></section>`;
    const tok = smsToken;
    if (smsToken === undefined) return `<section class="card"><h2>Auto-import SMS</h2>${smsErr ? `<p class="muted">Could not load your SMS settings. Check your connection, or that supabase/sms.sql has been run.</p><button type="button" data-act="smsRetry">Try again</button>` : UI.skeleton(3)}</section>`;
    return `<section class="card"><h2>Auto-import SMS</h2>
      <p class="muted" style="margin:0 0 10px">Forward your bank and Telebirr SMS to LifeTrack so you never type them. Android only. See SMS-SETUP.md for the 5-minute setup.</p>
      ${tok ? `<label class="muted">Web address</label><input readonly value="${esc(Sync.endpoint())}" onclick="this.select()">
        <label class="muted">Secret code (keep private)</label><input readonly value="${esc(tok)}" onclick="this.select()">
        <div class="row" style="margin-top:10px"><button class="chip" data-act="smsCopy">Copy full link</button><button class="chip" data-act="smsNewToken">Make a new code</button></div>`
      : `<button data-act="smsNewToken">Create my secret code</button>`}</section>`;
  }
  let smsToken, smsErr = false; // undefined = still loading, null = no code yet
  async function loadToken() { smsErr = false; try { smsToken = await Sync.getToken(); } catch (e) { console.warn(e); smsErr = true; } if (tab === 'more') render(); }

  // ---------- login screen ----------
  function showGate() {
    const g = $('#gate'); g.hidden = false;
    g.innerHTML = `<form class="card" id="gateForm" role="dialog" aria-modal="true" aria-labelledby="gateTitle" novalidate>
      <div class="gate-brand"><img src="icons/icon-192.png" alt="" width="40" height="40"><span id="gateTitle">LifeTrack</span></div>
      <p class="muted" style="margin:0">Sign in to keep your data safe and use it on all your devices.${isBlank() ? '' : ' Your existing data on this device will be uploaded to your account.'}</p>
      ${UI.field('Email', '<input name="email" type="email" autocomplete="email" inputmode="email" required>')}
      ${UI.field('Password', '<input name="password" type="password" autocomplete="current-password" minlength="6" required>', 'At least 6 characters')}
      <p id="gateMsg" class="muted" role="alert"></p>
      <div class="row"><button data-g="in" style="flex:1">Sign in</button><button type="button" class="chip" data-g="up">Create account</button></div>
      <p class="muted" style="margin:0"><a href="#" data-g="reset">Forgot password?</a> · <a href="#" data-g="skip">Use on this device only</a></p>
    </form>`;
    g.querySelector('input').focus();
  }
  const authError = err => {
    const m = String((err && err.message) || '');
    if (/invalid login/i.test(m)) return 'Wrong email or password.';
    if (/already registered/i.test(m)) return 'That email already has an account. Try signing in.';
    if (/failed to fetch|network/i.test(m) || !navigator.onLine) return 'No connection. Check your internet and try again.';
    return m || 'Something went wrong. Try again.';
  };
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-g]'); if (!b) return;
    e.preventDefault();
    const f = $('#gateForm'), msg = $('#gateMsg'), email = f.elements.email.value.trim(), pw = f.elements.password.value;
    const say = (t, bad) => { msg.textContent = t; msg.className = 'muted' + (bad ? ' err' : ''); };
    const busy = on => f.querySelectorAll('button').forEach(x => { x.disabled = on; });
    if (b.dataset.g === 'skip') { lset(SKIP_KEY, '1'); $('#gate').hidden = true; return; }
    try {
      if (b.dataset.g === 'reset') {
        UI.clearError(f.elements.email);
        if (!email) { UI.setError(f.elements.email, 'Type your email first'); f.elements.email.focus(); return; }
        busy(true); await Sync.resetPassword(email); say('Password reset email sent. Check your inbox.'); return;
      }
      if (!UI.validate(f)) return;
      busy(true); say('Please wait…');
      if (b.dataset.g === 'up') {
        const u = await Sync.signUp(email, pw);
        if (!u) { say('Check your email to confirm your account, then sign in.'); return; }
      } else await Sync.signIn(email, pw);
      $('#gate').hidden = true; localStorage.removeItem(SKIP_KEY);
      await reconcile(true); render(); fetchInbox(); loadToken();
    } catch (err) { say(authError(err), true); } finally { busy(false); }
  });
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  // ---------- dates (Addis Ababa) ----------
  function todayStr(d = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  }
  function addDays(ymd, n) {
    const d = new Date(ymd + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function addMonths(ym, n) {
    let [y, m] = ym.split('-').map(Number);
    m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; }
    return `${y}-${String(m).padStart(2, '0')}`;
  }
  const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  function addMonthClamp(ymd, anchor) {
    const [y, m] = ymd.split('-').map(Number);
    const ym = addMonths(`${y}-${String(m).padStart(2, '0')}`, 1);
    const [ny, nm] = ym.split('-').map(Number);
    return `${ym}-${String(Math.min(anchor || +ymd.slice(8), daysIn(ny, nm))).padStart(2, '0')}`;
  }
  const nextDate = (ymd, f, anchor) => f === 'daily' ? addDays(ymd, 1) : f === 'weekly' ? addDays(ymd, 7) : addMonthClamp(ymd, anchor);
  const REPEAT_LABEL = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
  const fmtDate = ymd => new Date(ymd + 'T12:00:00Z').toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
  const fmtMonthShort = ym => new Date(ym + '-15T12:00:00Z').toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short' });
  const fmtMonth = ym => new Date(ym + '-15T12:00:00Z').toLocaleDateString(undefined, { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const money = n => `${S.settings.currency} ${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

  // ---------- helpers ----------
  const esc = UI.esc;
  const $ = sel => document.querySelector(sel);
  function toast(msg, kind, action) { UI.toast(msg, kind, action); }
  // Run a destructive change, then offer Undo for a few seconds.
  function withUndo(msg, change) {
    const snap = JSON.stringify(S);
    change(); save(); render();
    toast(msg, '', { label: 'Undo', fn: () => { S = Object.assign(blank(), JSON.parse(snap)); S.settings = Object.assign(blank().settings, S.settings); applyTheme(); commit('Restored'); } });
  }
  function applyTheme() {
    const t = S.settings.theme;
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
    const btn = $('#themeBtn');
    if (btn) {
      const dark = isDark();
      btn.innerHTML = UI.icon(dark ? 'sun' : 'moon', 22);
      btn.title = btn.ariaLabel = dark ? 'Switch to light mode' : 'Switch to dark mode';
    }
  }
  function isDark() {
    const t = S.settings.theme;
    return t === 'dark' || (t !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  document.addEventListener('click', e => {
    if (!e.target.closest('#themeBtn')) return;
    S.settings.theme = isDark() ? 'light' : 'dark';
    save(); applyTheme(); if (tab === 'more') render();
  });

  // ---------- habits ----------
  function streak(h) {
    let d = todayStr(), n = 0;
    if (!h.log[d]) d = addDays(d, -1); // today not done yet still keeps yesterday's streak
    while (h.log[d]) { n++; d = addDays(d, -1); }
    return n;
  }
  function last7(h) {
    const t = todayStr();
    return Array.from({ length: 7 }, (_, i) => addDays(t, i - 6))
      .map(d => `<span class="${h.log[d] ? 'on' : ''}" title="${d}"></span>`).join('');
  }

  // ---------- money ----------
  function monthTotals(ym, upToDay) {
    let inc = 0, exp = 0; const byCat = {};
    for (const t of S.tx) {
      if (!t.date.startsWith(ym) || (upToDay && +t.date.slice(8, 10) > upToDay)) continue;
      if (t.transfer) continue; // moving money between your own accounts is not income or spending
      if (t.type === 'income') inc += t.amount;
      else { exp += t.amount; byCat[t.category] = (byCat[t.category] || 0) + t.amount; }
    }
    return { inc, exp, bal: inc - exp, byCat };
  }
  function budgetBar(spent, budget) {
    if (!budget) return '';
    const pct = Math.min(100, Math.round(spent / budget * 100));
    const cls = spent > budget ? 'over' : pct >= 80 ? 'near' : '';
    const left = budget - spent;
    return `<div class="bar ${cls}"><i style="width:${pct}%"></i></div>
      <div class="row muted" style="margin-top:6px"><span>${money(spent)} of ${money(budget)}</span>
      <span class="right ${left < 0 ? 'neg' : ''}">${left < 0 ? 'Over by ' + money(-left) : money(left) + ' left'}</span></div>`;
  }

  // ---------- recurring bills / transactions ----------
  // Each occurrence gets a fixed id (r_<rule>_<date>) so two devices never create the same one twice.
  function processRecurring(quiet) {
    const today = todayStr(); let changed = false;
    for (const r of S.recurring) {
      let guard = 0;
      while (r.next <= today && guard++ < 400) {
        const id = `r_${r.id}_${r.next}`;
        if (!S.tx.some(t => t.id === id)) S.tx.push({ id, type: r.type, amount: r.amount, category: r.category, date: r.next, note: r.note || '', created: Date.now(), auto: true });
        r.next = nextDate(r.next, r.freq, r.anchor); changed = true;
      }
    }
    if (changed && !quiet) save();
    return changed;
  }

  // ---------- reminders ----------
  // A web app cannot be woken by the phone while fully closed without a paid push server, so reminders fire
  // when the app is open or in the background, plus a calendar alarm (.ics) that works even when it is closed.
  const RKEY = 'lifetrack.lastReminder';
  const nowHM = () => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  function pendingSummary() {
    const today = todayStr();
    const tasks = S.tasks.filter(t => !t.done && (t.myDay === today || (t.due && t.due <= today))).length;
    const habits = S.habits.filter(h => !h.log[today]).length;
    return { tasks, habits };
  }
  async function showNote(title, body) {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted') return false;
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (reg) await reg.showNotification(title, { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'lifetrack-daily' });
      else new Notification(title, { body, icon: 'icons/icon-192.png' });
      return true;
    } catch (e) { console.warn('notify failed', e); return false; }
  }
  function checkReminder() {
    const r = S.settings.reminder;
    if (!r || !r.on || !('Notification' in window) || Notification.permission !== 'granted') return;
    const today = todayStr();
    if (lget(RKEY) === today || nowHM() < r.time) return;
    const p = pendingSummary();
    lset(RKEY, today);
    if (!p.tasks && !p.habits) return;
    const parts = [];
    if (p.tasks) parts.push(`${p.tasks} task${p.tasks === 1 ? '' : 's'}`);
    if (p.habits) parts.push(`${p.habits} habit${p.habits === 1 ? '' : 's'}`);
    showNote('LifeTrack', `Today: ${parts.join(' and ')} still to do.`);
  }
  function downloadFile(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function exportIcs() {
    const [h, m] = (S.settings.reminder.time || '08:00').split(':');
    const hh = h.padStart(2, '0') + m.padStart(2, '0') + '00';
    const d = todayStr().replace(/-/g, '');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LifeTrack//EN', 'BEGIN:VEVENT', `UID:lifetrack-daily@lifetrack`,
      `DTSTAMP:${d}T000000Z`, `DTSTART;TZID=${TZ}:${d}T${hh}`, 'DURATION:PT15M', 'RRULE:FREQ=DAILY',
      'SUMMARY:LifeTrack: check your tasks and habits', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:LifeTrack daily check', 'TRIGGER:PT0M', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    downloadFile('lifetrack-daily-reminder.ics', ics, 'text/calendar');
    toast('Open the file to add the alarm to your calendar');
  }

  // ---------- alarms ----------
  // Alarms ring (sound, vibration, full-screen Snooze/Dismiss) while LifeTrack is open or running in the background.
  // A browser cannot be woken by the phone when the app is fully closed, so each alarm can also be exported as a calendar alarm.
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const GRACE_MIN = 30; // still ring if the app was asleep and wakes up up to this many minutes late
  let ringing = null, audioCtx = null, ringTimer = null, vibTimer = null, stopTimer = null;
  const dowToday = () => new Date(todayStr() + 'T00:00:00Z').getUTCDay();
  const toMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
  const nowMin = () => toMin(nowHM());
  const alarmDaysText = a => !a.days || !a.days.length ? 'Once' : a.days.length === 7 ? 'Every day' : a.days.map(d => DAYS[d]).join(' ');
  const fmtTime = hm => { const [h, m] = hm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  function linkText(a) {
    if (!a.link) return '';
    const [k, id] = a.link.split(':');
    const it = k === 't' ? find(S.tasks, id) : find(S.habits, id);
    return it ? (k === 't' ? '✓ ' + it.title : '🔥 ' + it.name) : '';
  }
  function unlockAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch {}
  }
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, unlockAudio, { passive: true }));
  function beepOnce() {
    if (!audioCtx || audioCtx.state !== 'running') return;
    const t0 = audioCtx.currentTime;
    [0, 0.22, 0.44].forEach(off => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'square'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t0 + off); g.gain.exponentialRampToValueAtTime(0.25, t0 + off + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.18);
      o.connect(g); g.connect(audioCtx.destination); o.start(t0 + off); o.stop(t0 + off + 0.2);
    });
  }
  async function alarmNote(a) {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      const opts = { body: [linkText(a), fmtTime(a.time)].filter(Boolean).join(' · '), icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'lifetrack-alarm-' + a.id, requireInteraction: true, renotify: true, vibrate: [300, 150, 300, 150, 300] };
      const title = '⏰ ' + (a.label || 'Alarm');
      if (reg) await reg.showNotification(title, opts); else new Notification(title, opts);
    } catch (e) { console.warn('alarm notify failed', e); }
  }
  async function closeAlarmNote(a) {
    try { const reg = await navigator.serviceWorker.getRegistration(); if (reg) (await reg.getNotifications({ tag: 'lifetrack-alarm-' + a.id })).forEach(n => n.close()); } catch {}
  }
  function ringUi() {
    const a = ringing; let el = $('#ring');
    if (!a) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'ring'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Alarm'); document.body.appendChild(el); }
    const lt = linkText(a), kind = a.link ? a.link[0] : '';
    el.innerHTML = `<div class="ringbox">
      <div class="ringbell" aria-hidden="true">⏰</div>
      <div class="ringtime">${esc(fmtTime(a.time))}</div>
      <div class="ringlabel">${esc(a.label || 'Alarm')}</div>
      ${lt ? `<div class="ringlink">${esc(lt)}</div>` : ''}
      <div class="ringbtns">
        <button class="ringbtn snooze" data-ring="snooze">Snooze ${a.snooze || 5} min</button>
        ${kind ? `<button class="ringbtn" data-ring="done">${kind === 't' ? 'Mark done' : 'Log habit'} & dismiss</button>` : ''}
        <button class="ringbtn stop" data-ring="dismiss">Dismiss</button>
      </div></div>`;
    const b = el.querySelector('[data-ring="dismiss"]'); if (b && !el.dataset.focused) { el.dataset.focused = '1'; b.focus(); }
  }
  function startRing(a) {
    if (ringing) return;
    ringing = a; a.lastFired = todayStr() + ' ' + a.time; a.snoozedUntil = 0; save();
    ringUi(); unlockAudio(); beepOnce(); alarmNote(a);
    ringTimer = setInterval(beepOnce, 1500);
    vibTimer = setInterval(() => { try { navigator.vibrate && navigator.vibrate([400, 200, 400]); } catch {} }, 2000);
    stopTimer = setTimeout(() => stopRing(false), 2 * 60 * 1000); // give up after 2 minutes, notification stays
    if (document.hidden) document.title = '⏰ ' + (a.label || 'Alarm');
  }
  function stopRing(clearNote = true) {
    const a = ringing; clearInterval(ringTimer); clearInterval(vibTimer); clearTimeout(stopTimer);
    ringing = null; ringUi(); document.title = 'LifeTrack';
    try { navigator.vibrate && navigator.vibrate(0); } catch {}
    if (a && clearNote) closeAlarmNote(a);
    return a;
  }
  function checkAlarms() {
    if (ringing) return;
    const now = Date.now(), nm = nowMin(), today = todayStr(), dow = dowToday();
    for (const a of S.alarms) {
      if (!a.on) continue;
      if (a.snoozedUntil) { if (now >= a.snoozedUntil && now - a.snoozedUntil < GRACE_MIN * 60000) return startRing(a); if (now - a.snoozedUntil >= GRACE_MIN * 60000) { a.snoozedUntil = 0; save(); } continue; }
      const key = today + ' ' + a.time;
      if (a.lastFired === key) continue;
      if (a.days && a.days.length && !a.days.includes(dow)) continue;
      const late = nm - toMin(a.time);
      if (late >= 0 && late <= GRACE_MIN) return startRing(a);
    }
  }
  function ringAction(act) {
    const a = stopRing(); if (!a) return;
    if (act === 'snooze') { a.snoozedUntil = Date.now() + (a.snooze || 5) * 60000; save(); toast(`Snoozed for ${a.snooze || 5} min`); return; }
    if (act === 'done' && a.link) {
      const [k, id] = a.link.split(':');
      if (k === 't') { const t = find(S.tasks, id); if (t && !t.done) { t.done = true; t.doneAt = Date.now(); } }
      else { const h = find(S.habits, id); if (h) h.log[todayStr()] = true; }
    }
    if (!a.days || !a.days.length) a.on = false; // one-time alarm turns itself off
    commit(act === 'done' ? 'Nice, done!' : '');
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-ring]'); if (b) ringAction(b.dataset.ring); });
  function alarmIcs(a) {
    const [h, m] = a.time.split(':'), d = todayStr().replace(/-/g, '');
    const by = a.days && a.days.length ? 'RRULE:FREQ=WEEKLY;BYDAY=' + a.days.map(x => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][x]).join(',') : null;
    const name = (a.label || 'Alarm').replace(/[\r\n,;]/g, ' ');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LifeTrack//EN', 'BEGIN:VEVENT', `UID:lifetrack-alarm-${a.id}@lifetrack`,
      `DTSTAMP:${d}T000000Z`, `DTSTART;TZID=${TZ}:${d}T${h.padStart(2, '0')}${m}00`, 'DURATION:PT5M', ...(by ? [by] : []),
      `SUMMARY:⏰ ${name}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${name}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    downloadFile('lifetrack-alarm.ics', ics, 'text/calendar');
    toast('Open the file to add it to your calendar');
  }
  function alarmCard() {
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    const opts = '<option value="">Not linked</option>' +
      `<optgroup label="Tasks">${S.tasks.filter(t => !t.done).map(t => `<option value="t:${t.id}">${esc(t.title)}</option>`).join('')}</optgroup>` +
      `<optgroup label="Habits">${S.habits.map(h => `<option value="h:${h.id}">${esc(h.name)}</option>`).join('')}</optgroup>`;
    const list = [...S.alarms].sort((a, b) => a.time.localeCompare(b.time));
    return `<section class="card"><h2>Alarms</h2>
      <form data-form="addAlarm">
        <div class="row"><input name="time" type="time" value="07:00" required aria-label="Alarm time" style="flex:0 0 150px"><input name="label" placeholder="Label, e.g. Wake up" maxlength="60" style="flex:1 1 140px"></div>
        <div class="daypick" role="group" aria-label="Repeat on">${DAYS.map((d, i) => `<label><input type="checkbox" name="day" value="${i}"><span>${d}</span></label>`).join('')}</div>
        <p class="muted" style="margin:0 0 8px">No days selected = rings once.</p>
        <div class="row"><select name="link" aria-label="Link to a task or habit" style="flex:1 1 160px">${opts}</select>
          <select name="snooze" aria-label="Snooze length" style="flex:0 0 130px"><option value="5">Snooze 5m</option><option value="10">Snooze 10m</option><option value="15">Snooze 15m</option></select>
          <button>Add alarm</button></div>
      </form>
      <ul class="list" style="margin-top:8px">${list.map(a => `<li>
        <div class="grow"><div class="alarmtime ${a.on ? '' : 'off'}">${esc(fmtTime(a.time))}</div>
          <div class="muted">${esc(a.label || 'Alarm')} · ${alarmDaysText(a)}${linkText(a) ? ' · ' + esc(linkText(a)) : ''}${a.snoozedUntil && a.on ? ' · snoozed' : ''}</div></div>
        <button type="button" class="chip ${a.on ? 'on' : ''}" data-act="alarmToggle" data-id="${a.id}" aria-pressed="${a.on}" aria-label="Alarm ${esc(fmtTime(a.time))}">${a.on ? 'On' : 'Off'}</button>
        <button type="button" class="ghost" data-act="alarmIcs" data-id="${a.id}" aria-label="Add alarm to calendar" title="Add to calendar">${I('calendar')}</button>
        <button type="button" class="ghost del" data-act="delAlarm" data-id="${a.id}" aria-label="Delete alarm ${esc(fmtTime(a.time))}">${I('trash')}</button></li>`).join('') || UI.emptyState({ icon: 'bell', title: 'No alarms yet', text: 'Add a time above. Link it to a task or habit if you like.' })}</ul>
      <div class="row" style="margin-top:10px"><button class="chip" data-act="alarmTest">Test ring</button>
        ${perm === 'granted' ? '' : '<button class="chip" data-act="alarmPerm">Allow notifications</button>'}</div>
      <p class="muted" style="margin:10px 0 0">Honest note: alarms ring only while LifeTrack is open or running in the background (best on Android after "Install app"; on iPhone add it to the Home Screen). Keep the phone unlocked and not in battery saver, and tap anywhere once after opening so the sound is allowed. If the app is fully closed the phone cannot wake it, so tap 📅 to also add the alarm to your calendar, which does ring when closed.</p>
    </section>`;
  }

  // ---------- chart data (drawing lives in charts.js) ----------
  const trendMonths = ym => Array.from({ length: 6 }, (_, i) => addMonths(ym, i - 5)).map(k => ({ k, ...monthTotals(k) }));
  const weekdayLetter = ymd => new Date(ymd + 'T12:00:00Z').toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'narrow' });
  function spendByDay(n) {
    const t = todayStr();
    return Array.from({ length: n }, (_, i) => addDays(t, i - (n - 1))).map(d => ({
      v: S.tx.filter(x => x.date === d && x.type !== 'income' && !x.transfer).reduce((a, x) => a + x.amount, 0),
      label: weekdayLetter(d), title: fmtDate(d), today: d === t,
    }));
  }
  function habitHeat(h) {
    const t = todayStr(); let n = 0;
    const cells = Array.from({ length: 30 }, (_, i) => addDays(t, i - 29)).map(d => { if (h.log[d]) n++; return `<span class="${h.log[d] ? 'on' : ''}" title="${d}"></span>`; }).join('');
    return { cells, n };
  }
  // "+12%" style change chip. badWhenUp: spending going up is bad, income going up is good.
  function deltaChip(cur, prev, badWhenUp) {
    if (!prev) return '';
    const pct = Math.round((cur - prev) / prev * 100);
    if (!pct) return '<span class="delta flat">same</span>';
    const bad = (pct > 0) === badWhenUp;
    return `<span class="delta ${bad ? 'bad' : 'good'}"><span aria-hidden="true">${pct > 0 ? '▲' : '▼'}</span> ${Math.abs(pct)}%<span class="sr-only"> ${pct > 0 ? 'up' : 'down'}</span></span>`;
  }

  // ---------- views ----------
  const I = (n, s) => UI.icon(n, s);
  const priorityPill = p => p === 'high' ? '<span class="pill high">High</span>' : p === 'low' ? '<span class="pill">Low</span>' : '';
  function dueLabel(t) {
    if (!t.due) return '';
    const today = todayStr();
    if (!t.done && t.due < today) return `<span class="pill overdue">Overdue · ${fmtDate(t.due)}</span>`;
    if (t.due === today) return '<span class="pill">Today</span>';
    if (t.due === addDays(today, 1)) return '<span class="pill">Tomorrow</span>';
    return `<span class="pill">${fmtDate(t.due)}</span>`;
  }
  function taskItem(t, { showStar = true } = {}) {
    const inDay = t.myDay === todayStr();
    const ttl = esc(t.title);
    return `<li class="${t.done ? 'done' : ''}">
      <button type="button" class="check ${t.done ? 'on' : ''}" data-act="toggleTask" data-id="${t.id}" aria-pressed="${!!t.done}" aria-label="${ttl}: ${t.done ? 'mark not done' : 'mark done'}">${I('check', 16)}</button>
      <div class="grow"><div class="t">${ttl}</div>
        <div class="row" style="gap:6px;margin-top:2px">${priorityPill(t.priority)}${dueLabel(t)}${t.repeat ? `<span class="pill">${REPEAT_LABEL[t.repeat]}</span>` : ''}</div></div>
      ${showStar ? `<button type="button" class="ghost ${inDay ? 'on' : ''}" data-act="toggleMyDay" data-id="${t.id}" aria-pressed="${inDay}" aria-label="My Day: ${ttl}" title="${inDay ? 'Remove from My Day' : 'Add to My Day'}">${I('sun')}</button>` : ''}
      <button type="button" class="ghost del" data-act="delTask" data-id="${t.id}" aria-label="Delete task: ${ttl}">${I('trash')}</button>
    </li>`;
  }
  const prioRank = { high: 0, normal: 1, low: 2 };
  const sortTasks = (a, b) => (prioRank[a.priority] - prioRank[b.priority]) || ((a.due || '9999') < (b.due || '9999') ? -1 : 1);
  const gotoBtn = (tabName, label) => `<button type="button" data-act="goto" data-tab="${tabName}">${esc(label)}</button>`;

  function viewToday() {
    const today = todayStr();
    const plan = S.tasks.filter(t => t.myDay === today || (t.due && t.due <= today && !t.done) || (t.due === today))
      .sort((a, b) => (a.done - b.done) || sortTasks(a, b));
    const doneCount = plan.filter(t => t.done).length;
    const ym = today.slice(0, 7), prevYm = addMonths(ym, -1), dayN = +today.slice(8), dim = daysIn(+ym.slice(0, 4), +ym.slice(5, 7));
    const m = monthTotals(ym), pm = monthTotals(prevYm, dayN);
    const budget = S.budgets[ym] || 0, pace = dayN ? m.exp / dayN * dim : 0;
    const habitsDone = S.habits.filter(h => h.log[today]).length;
    const total = plan.length + S.habits.length, finished = doneCount + habitsDone;
    const pct = total ? Math.round(finished / total * 100) : 0;
    const C = 2 * Math.PI * 36;
    const msg = !total ? 'Plan your day below' : pct === 100 ? 'All done. Great day!' : `${total - finished} thing${total - finished === 1 ? '' : 's'} left today`;

    const overdue = S.tasks.filter(t => !t.done && t.due && t.due < today).length;
    const toReview = S.inbox.length + S.tx.filter(t => t.pending).length;
    const loanLate = (S.loans || []).filter(l => !l.settled && loanLeft(l) > 0 && l.due && l.due < today).length;
    const attn = [
      overdue && ['tasks', `${overdue} overdue task${overdue === 1 ? '' : 's'}`],
      toReview && ['money', `${toReview} SMS transaction${toReview === 1 ? '' : 's'} to review`],
      loanLate && ['money', `${loanLate} loan${loanLate === 1 ? '' : 's'} past due`],
      budget && m.exp > budget && ['money', `Over budget by ${money(m.exp - budget)}`],
    ].filter(Boolean);
    const week = spendByDay(7), weekTotal = week.reduce((a, d) => a + d.v, 0);

    return `
      <section class="card hero wide" aria-label="Today's progress">
        <div class="ring" role="img" aria-label="${pct} percent done"><svg width="84" height="84" viewBox="0 0 84 84" aria-hidden="true"><circle class="trk" cx="42" cy="42" r="36" fill="none" stroke-width="8"/><circle class="prg" cx="42" cy="42" r="36" fill="none" stroke-width="8" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct / 100)}"/></svg><b aria-hidden="true">${pct}%</b></div>
        <div><div class="big">${msg}</div><div class="sub">${doneCount}/${plan.length} tasks · ${habitsDone}/${S.habits.length} habits</div></div>
      </section>
      <div class="kpis wide" role="group" aria-label="${fmtMonth(ym)} summary">
        <div class="kpi"><div class="k">Spent this month</div><div class="v">${money(m.exp)}</div><div class="d">${deltaChip(m.exp, pm.exp, true)}${pm.exp ? ' vs same day last month' : 'No spending last month'}</div></div>
        <div class="kpi"><div class="k">Income</div><div class="v pos">${money(m.inc)}</div><div class="d">${deltaChip(m.inc, pm.inc, false)}${pm.inc ? ' vs same day last month' : ''}</div></div>
        <div class="kpi"><div class="k">Balance</div><div class="v ${m.bal < 0 ? 'neg' : ''}">${money(m.bal)}</div><div class="d">Income minus spending</div></div>
        <div class="kpi"><div class="k">${budget ? 'Budget left' : 'Budget'}</div><div class="v ${budget && budget - m.exp < 0 ? 'neg' : ''}">${budget ? money(budget - m.exp) : 'Not set'}</div>
          <div class="d">${budget ? `On pace for ${money(pace)}` : '<button type="button" class="link" data-act="goto" data-tab="money">Set a monthly budget</button>'}</div></div>
      </div>
      ${attn.length ? `<section class="card"><h2>Needs attention</h2><div class="attn">${attn.map(([tb, txt]) =>
        `<button type="button" data-act="goto" data-tab="${tb}">${I('alert', 18)}<span>${esc(txt)}</span><span class="chev">${I('chevR', 18)}</span></button>`).join('')}</div></section>` : ''}
      <section class="card">
        <h2>My Day <span class="muted">${plan.length ? `${doneCount}/${plan.length} done` : ''}</span></h2>
        <form class="row" data-form="addMyDay" aria-label="Add to My Day">
          <input name="title" placeholder="Add something to do today" autocomplete="off" required maxlength="200">
          <button>${I('plus', 18)}Add</button>
        </form>
        <ul class="list" style="margin-top:12px">${plan.map(t => taskItem(t)).join('') ||
          UI.emptyState({ icon: 'sun', title: 'Nothing planned yet', text: 'Add a task above, or tap the sun on a task in Tasks to plan it for today.' })}</ul>
      </section>
      <section class="card">
        <h2>Habits <span class="muted">${S.habits.length ? `${habitsDone}/${S.habits.length} today` : ''}</span></h2>
        <ul class="list">${S.habits.map(habitItem).join('') ||
          UI.emptyState({ icon: 'habits', title: 'No habits yet', text: 'Small daily habits build streaks.', action: gotoBtn('habits', 'Add a habit') })}</ul>
      </section>
      <section class="card">
        <h2>Spending, last 7 days <span class="muted">${weekTotal ? money(weekTotal) : ''}</span></h2>
        ${weekTotal ? CH.days(week, money) : `<ul class="list">${UI.emptyState({ icon: 'chart', title: 'No spending this week', text: 'Expenses you add or import from SMS show up here.', action: gotoBtn('money', 'Add an expense') })}</ul>`}
      </section>
      <section class="card">
        <h2>${fmtMonth(ym)} budget</h2>
        ${budget ? budgetBar(m.exp, budget) + `<p class="muted" style="margin:10px 0 0">Day ${dayN} of ${dim}. At this pace you will spend ${money(pace)}${pace > budget ? ', which is over budget.' : '.'}</p>`
          : `<p class="muted" style="margin:0 0 10px">Set a monthly limit to see how you are pacing.</p>${gotoBtn('money', 'Set budget')}`}
      </section>`;
  }

  function viewTasks() {
    const today = todayStr();
    const open = S.tasks.filter(t => !t.done).sort(sortTasks);
    const done = S.tasks.filter(t => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
    const groups = [
      ['Overdue', t => t.due && t.due < today], ['Today', t => t.due === today || t.myDay === today],
      ['Upcoming', t => t.due && t.due > today], ['No date', () => true],
    ];
    const buckets = groups.map(() => []);
    for (const t of open) buckets[groups.findIndex(g => g[1](t))].push(t);
    return `
      <details class="card add wide">
        <summary>New task</summary>
        <form class="row" data-form="addTask" aria-label="New task">
          ${UI.field('Task', '<input name="title" placeholder="What needs doing?" autocomplete="off" required maxlength="200">', '', 'full')}
          ${UI.field('Due date', '<input name="due" type="date">')}
          ${UI.field('Priority', '<select name="priority"><option value="normal">Normal</option><option value="high">High</option><option value="low">Low</option></select>')}
          ${UI.field('Repeat', '<select name="repeat"><option value="">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option></select>')}
          <button style="flex-basis:100%">Add task</button>
        </form>
      </details>
      <section class="card wide">
        <h2>To do <span class="muted">${open.length} open</span></h2>
        ${open.length ? groups.map((g, i) => buckets[i].length ? `<h3>${g[0]} <span class="muted">${buckets[i].length}</span></h3><ul class="list">${buckets[i].map(t => taskItem(t)).join('')}</ul>` : '').join('')
          : `<ul class="list">${UI.emptyState({ icon: 'tasks', title: 'All clear', text: 'No open tasks. Add one above when something comes up.' })}</ul>`}
        ${done.length ? `<details><summary>Completed (${done.length})</summary>
          <ul class="list">${done.slice(0, 50).map(t => taskItem(t, { showStar: false })).join('')}</ul>
          <button type="button" class="chip" data-act="clearDone" style="margin-top:12px">Clear completed</button></details>` : ''}
      </section>`;
  }

  function habitItem(h) {
    const on = !!h.log[todayStr()];
    const s = streak(h), nm = esc(h.name);
    return `<li>
      <button type="button" class="check ${on ? 'on' : ''}" data-act="toggleHabit" data-id="${h.id}" aria-pressed="${on}" aria-label="${nm}: ${on ? 'undo today' : 'done today'}">${I('check', 16)}</button>
      <div class="grow"><div class="t">${nm}</div><div class="week" role="img" aria-label="Last 7 days">${last7(h)}</div></div>
      <span class="pill ${s >= 3 ? 'good' : ''}" title="Current streak">${s} day${s === 1 ? '' : 's'}</span>
      ${tab === 'habits' ? `<button type="button" class="ghost del" data-act="delHabit" data-id="${h.id}" aria-label="Delete habit: ${nm}">${I('trash')}</button>` : ''}
    </li>`;
  }
  function viewHabits() {
    const best = h => {
      const days = Object.keys(h.log).filter(d => h.log[d]).sort();
      let b = 0, run = 0, prev = null;
      for (const d of days) { run = prev && addDays(prev, 1) === d ? run + 1 : 1; b = Math.max(b, run); prev = d; }
      return b;
    };
    return `
      <details class="card add wide">
        <summary>New habit</summary>
        <form class="row" data-form="addHabit" aria-label="New habit">
          ${UI.field('Habit', '<input name="name" placeholder="e.g. Read 20 minutes, Pray, Walk" autocomplete="off" required maxlength="80">', '', 'full')}
          <button style="flex-basis:100%">Add habit</button>
        </form>
      </details>
      <section class="card">
        <h2>Daily habits</h2>
        <p class="muted" style="margin:0 0 12px">Tap the circle when you have done it today. Squares show the last 7 days.</p>
        <ul class="list">${S.habits.map(habitItem).join('') || UI.emptyState({ icon: 'habits', title: 'No habits yet', text: 'Add one above. Even a 2-minute habit counts.' })}</ul>
      </section>
      ${S.habits.length ? (() => {
        const rows = S.habits.map(h => ({ h, cur: streak(h), best: best(h) }));
        const mx = Math.max(1, ...rows.map(r => Math.max(r.cur, r.best)));
        return `<section class="card"><h2>Streaks <span class="muted">current / best</span></h2><ul class="list">
        ${rows.map(r => `<li><div class="grow"><div class="row"><span>${esc(r.h.name)}</span><span class="right muted">${r.cur} / ${r.best} days</span></div>
          <div class="bar" style="margin-top:6px;position:relative" role="img" aria-label="${esc(r.h.name)}: current ${r.cur} days, best ${r.best} days"><i style="width:${r.best / mx * 100}%;background:var(--accent-soft)"></i><i style="width:${r.cur / mx * 100}%;position:absolute;inset:0 auto 0 0"></i></div></div></li>`).join('')}
        </ul></section>
        <section class="card wide"><h2>Last 30 days</h2><ul class="list">
        ${S.habits.map(h => { const x = habitHeat(h); return `<li><div class="grow"><div class="row"><span>${esc(h.name)}</span><span class="right muted">${x.n}/30 · ${Math.round(x.n / 30 * 100)}%</span></div><div class="heat" role="img" aria-label="${esc(h.name)}: done ${x.n} of the last 30 days">${x.cells}</div></div></li>`; }).join('')}
        </ul></section>`; })() : ''}`;
  }

  // ---------- lending & borrowing ----------
  const loanPaid = l => (l.payments || []).reduce((a, p) => a + p.amount, 0);
  const loanLeft = l => Math.max(0, Math.round((l.amount - loanPaid(l)) * 100) / 100);
  function loansCard() {
    const L = S.loans || [], today = todayStr();
    const open = L.filter(l => !l.settled && loanLeft(l) > 0);
    const owedToMe = open.filter(l => l.dir === 'lent').reduce((a, l) => a + loanLeft(l), 0);
    const iOwe = open.filter(l => l.dir === 'borrowed').reduce((a, l) => a + loanLeft(l), 0);
    const people = {};
    for (const l of open) { const k = l.person.trim().toLowerCase(); (people[k] = people[k] || { name: l.person, net: 0 }).net += (l.dir === 'lent' ? 1 : -1) * loanLeft(l); }
    const ppl = Object.values(people).sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
    const item = l => {
      const left = loanLeft(l), done = l.settled || left <= 0, pay = l.payments || [];
      const overdue = !done && l.due && l.due < today;
      return `<li><div class="grow">
        <div class="row"><strong>${esc(l.person)}</strong>
          <span class="pill ${overdue ? 'overdue' : ''}">${l.dir === 'lent' ? 'I lent' : 'I borrowed'}</span>${done ? '<span class="pill">Settled ✓</span>' : ''}
          <strong class="right ${l.dir === 'lent' ? 'pos' : 'neg'}">${money(done ? l.amount : left)}</strong></div>
        <div class="muted">${fmtDate(l.date)}${l.due ? ` · due ${fmtDate(l.due)}${overdue ? ' (overdue)' : ''}` : ''}${l.note ? ` · ${esc(l.note)}` : ''}${pay.length && !done ? ` · ${money(loanPaid(l))} of ${money(l.amount)} repaid` : ''}</div>
        ${pay.length ? `<div class="muted">${pay.map(p => `${fmtDate(p.date)}: ${money(p.amount)}`).join(' · ')}</div>` : ''}
        ${done ? '' : `<form class="row" data-form="loanPay" data-id="${l.id}" style="margin-top:6px">
          <input name="amount" type="number" inputmode="decimal" min="0.01" step="any" max="${left}" placeholder="${l.dir === 'lent' ? 'Received back' : 'Paid back'} (${esc(S.settings.currency)})" required>
          <button class="small">Add</button>
          <button type="button" class="chip" data-act="loanSettle" data-id="${l.id}">Settle all</button></form>`}
        </div><button type="button" class="ghost del" data-act="delLoan" data-id="${l.id}" aria-label="Delete entry: ${esc(l.person)}">${I('trash')}</button></li>`;
    };
    const active = L.filter(l => !(l.settled || loanLeft(l) <= 0)).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    const hist = L.filter(l => l.settled || loanLeft(l) <= 0).sort((a, b) => b.date.localeCompare(a.date));
    return `<section class="card">
        <h2>Lending &amp; borrowing</h2>
        <div class="stats">
          <div class="stat"><div class="k">Owed to me</div><div class="v pos">${money(owedToMe)}</div></div>
          <div class="stat"><div class="k">I owe</div><div class="v neg">${money(iOwe)}</div></div>
          <div class="stat"><div class="k">Net</div><div class="v ${owedToMe - iOwe < 0 ? 'neg' : ''}">${money(owedToMe - iOwe)}</div></div>
        </div>
        <form class="row" data-form="addLoan" style="margin-top:12px" aria-label="New lending or borrowing entry">
          ${UI.field('Type', '<select name="dir"><option value="lent">I lent (gave)</option><option value="borrowed">I borrowed (took)</option></select>')}
          ${UI.field('Person', '<input name="person" placeholder="Name" required maxlength="60" autocomplete="off">')}
          ${UI.field('Amount (' + S.settings.currency + ')', '<input name="amount" type="number" inputmode="decimal" min="0.01" step="any" placeholder="0.00" required>')}
          ${UI.field('Date', `<input name="date" type="date" value="${today}" required>`)}
          ${UI.field('Due date (optional)', '<input name="due" type="date">')}
          ${UI.field('Note (optional)', '<input name="note" placeholder="What was it for?" maxlength="120">', '', 'full')}
          <button style="flex-basis:100%">Save entry</button>
        </form>
        ${ppl.length ? `<h2 style="margin-top:14px">By person</h2><ul class="list">${ppl.map(p => `<li><span class="grow">${esc(p.name)}</span>
          <span class="muted">${p.net > 0 ? 'owes me' : p.net < 0 ? 'I owe' : 'even'}</span><strong class="${p.net > 0 ? 'pos' : p.net < 0 ? 'neg' : ''}">${money(Math.abs(p.net))}</strong></li>`).join('')}</ul>` : ''}
        <ul class="list" style="margin-top:8px">${active.map(item).join('') || UI.emptyState({ icon: 'people', title: 'No open entries', text: 'Track money you lent or borrowed. Add one above.' })}</ul>
        ${hist.length ? `<details><summary>Settled (${hist.length})</summary><ul class="list">${hist.slice(0, 50).map(item).join('')}</ul></details>` : ''}
      </section>`;
  }

  function viewMoney() {
    const ym = monthView;
    const m = monthTotals(ym);
    const budget = S.budgets[ym] || 0;
    const list = S.tx.filter(t => t.date.startsWith(ym)).sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
    const cats = Object.entries(m.byCat).sort((a, b) => b[1] - a[1]);
    const slices = cats.length ? CH.fold(cats) : [];
    const isNow = ym === todayStr().slice(0, 7);
    const catSel = (income) => (income ? INCOME_CATEGORIES : CATEGORIES).map(c => `<option>${c}</option>`).join('');
    return `
      <div class="monthnav">
        <button type="button" class="chip" data-act="month" data-n="-1" aria-label="Previous month">${I('chevL')}</button>
        <strong aria-live="polite">${fmtMonth(ym)}</strong>
        <button type="button" class="chip" data-act="month" data-n="1" aria-label="Next month">${I('chevR')}</button>
      </div>
      <section class="card wide" aria-label="Month summary">
        <div class="muted">Balance</div>
        <div class="balance ${m.bal < 0 ? 'neg' : ''}">${money(m.bal)}</div>
        <div class="stats" style="grid-template-columns:1fr 1fr">
          <div class="stat"><div class="k">Income</div><div class="v pos">${money(m.inc)}</div></div>
          <div class="stat"><div class="k">Spent</div><div class="v neg">${money(m.exp)}</div></div>
        </div>
      </section>
      <details class="card add wide">
        <summary>Add income or expense</summary>
        <form class="row" data-form="addTx" aria-label="Add income or expense">
          ${UI.field('Type', '<select name="type" data-act="txType"><option value="expense">Expense</option><option value="income">Income</option></select>')}
          ${UI.field('Amount (' + S.settings.currency + ')', '<input name="amount" type="number" inputmode="decimal" min="0.01" step="any" placeholder="0.00" required>')}
          ${UI.field('Category', `<select name="category">${catSel(false)}</select>`)}
          ${UI.field('Account', `<select name="account">${Object.entries(ACCOUNTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>`)}
          ${UI.field('Date', `<input name="date" type="date" value="${isNow ? todayStr() : ym + '-01'}" required>`)}
          ${UI.field('Repeat', '<select name="repeat"><option value="">Happens once</option><option value="monthly">Every month (rent, salary, bills)</option><option value="weekly">Every week</option></select>')}
          ${UI.field('Note (optional)', '<input name="note" placeholder="e.g. Lunch with Sara" maxlength="120">', '', 'full')}
          <button style="flex-basis:100%">Save</button>
        </form>
      </details>
      <section class="card">
        <h2>Monthly budget</h2>
        ${budget ? budgetBar(m.exp, budget) : '<p class="muted" style="margin:0 0 8px">Set a spending limit for this month to track your pace.</p>'}
        <form class="row" data-form="setBudget" style="margin-top:12px" aria-label="Monthly budget">
          ${UI.field('Budget for ' + fmtMonth(ym), `<input name="amount" type="number" inputmode="decimal" min="0" step="any" placeholder="0.00" value="${budget || ''}">`, budget ? 'Clear the box and save to remove it.' : '')}
          <button style="align-self:flex-end">${budget ? 'Update' : 'Set budget'}</button>
        </form>
      </section>
      ${inboxCard()}
      ${accountsCard()}
      <div class="wide">${loansCard()}</div>
      <section class="card">
        <h2>Spending by category</h2>
        ${slices.length ? `<div class="donutwrap">${CH.donut(slices, m.exp, money)}<ul class="legendlist">
        ${slices.map(s => `<li><i style="background:${s.color}"></i><span class="grow">${esc(s.name)}</span><span class="muted">${Math.round(s.value / m.exp * 100)}%</span><strong>${money(s.value)}</strong></li>`).join('')}
        </ul></div>` : `<ul class="list">${UI.emptyState({ icon: 'chart', title: 'No spending this month', text: 'Add an expense to see where your money goes.' })}</ul>`}
      </section>
      <section class="card"><h2>Last 6 months</h2>${CH.trend(trendMonths(ym), money, fmtMonth, fmtMonthShort)}</section>
      ${S.recurring.length ? `<section class="card wide"><h2>Repeating</h2><ul class="list">
        ${S.recurring.map(r => `<li><div class="grow"><div>${esc(r.category)}${r.note ? ` <span class="muted">· ${esc(r.note)}</span>` : ''}</div>
          <div class="muted">${REPEAT_LABEL[r.freq]} · next ${fmtDate(r.next)}</div></div>
          <strong class="${r.type === 'income' ? 'pos' : 'neg'}">${r.type === 'income' ? '+' : '−'}${money(r.amount)}</strong>
          <button type="button" class="ghost del" data-act="delRec" data-id="${r.id}" aria-label="Stop repeating ${esc(r.category)}">${I('x')}</button></li>`).join('')}
      </ul></section>` : ''}
      <section class="card wide">
        <h2>Transactions <span class="muted">${list.length}</span></h2>
        <ul class="list">${list.map(t => {
          const label = t.transfer ? 'Transfer' : t.pending ? (t.type === 'income' ? 'Income' : 'Expense') : esc(t.category);
          return `<li>
          <div class="grow"><div class="t">${t.transfer ? I('swap', 16) + ' ' : ''}${label}${t.note && !t.pending ? ` <span class="muted">· ${esc(t.note)}</span>` : ''}</div>
          <div class="muted">${t.pending ? '<span class="pill warn">From SMS</span> ' : ''}${fmtDate(t.date)}${t.account ? ' · ' + esc(ACCOUNTS[t.account] || t.account) : ''}</div></div>
          <strong class="${t.transfer ? '' : t.type === 'income' ? 'pos' : 'neg'}">${t.type === 'income' ? '+' : '−'}${money(t.amount)}</strong>
          ${t.pending ? `<button type="button" class="chip" data-act="txOk" data-id="${t.id}">Confirm</button><button type="button" class="chip" data-act="txReject" data-id="${t.id}">Reject</button>`
            : `<button type="button" class="ghost del" data-act="delTx" data-id="${t.id}" aria-label="Delete ${label} ${money(t.amount)}">${I('trash')}</button>`}
        </li>`; }).join('') || UI.emptyState({ icon: 'money', title: 'No transactions this month', text: 'Add one above, or forward bank SMS in More.' })}</ul>
      </section>`;
  }

  function viewMore() {
    return `
      <section class="card">
        <h2>Savings goals</h2>
        <form class="row" data-form="addGoal">
          <input name="name" placeholder="Goal, e.g. New laptop" required maxlength="80">
          <input name="target" type="number" inputmode="decimal" min="1" step="any" placeholder="Target (${esc(S.settings.currency)})" required>
          <button>Add</button>
        </form>
        <ul class="list" style="margin-top:8px">${S.goals.map(g => {
          const pct = Math.min(100, Math.round(g.saved / g.target * 100));
          return `<li><div class="grow">
            <div class="row"><strong>${esc(g.name)}</strong><span class="right muted">${pct}%</span></div>
            <div class="bar" style="margin:6px 0"><i style="width:${pct}%"></i></div>
            <div class="muted">${money(g.saved)} of ${money(g.target)}${g.saved >= g.target ? ' · Reached 🎉' : ''}</div>
            <form class="row" data-form="addToGoal" data-id="${g.id}" style="margin-top:6px">
              <input name="amount" type="number" inputmode="decimal" step="any" placeholder="Add amount (use − to withdraw)" required>
              <button class="small">Add</button>
            </form></div>
            <button type="button" class="ghost del" data-act="delGoal" data-id="${g.id}" aria-label="Delete goal: ${esc(g.name)}">${I('trash')}</button></li>`;
        }).join('') || UI.emptyState({ icon: 'target', title: 'No savings goals yet', text: 'Name something you are saving for and track your progress.' })}</ul>
      </section>
      ${smsSetupCard()}
      ${alarmCard()}
      ${reminderCard()}
      ${accountCard()}
      <section class="card">
        <h2>Export to spreadsheet</h2>
        <p class="muted" style="margin:0 0 10px">CSV files open in Excel, Google Sheets and Numbers.</p>
        <div class="row">
          <button class="chip" data-act="csv" data-v="tx">Transactions</button>
          <button class="chip" data-act="csv" data-v="tasks">Tasks</button>
          <button class="chip" data-act="csv" data-v="habits">Habit log</button>
        </div>
      </section>
      <section class="card">
        <h2>Backup</h2>
        <p class="muted" style="margin:0 0 10px">${Sync && Sync.getUser() ? 'Your data is saved to your account. You can still download a backup file.' : 'Your data is stored only on this device. Download a backup now and then, or sign in to sync it.'}</p>
        <div class="row">
          <button data-act="export">Download backup</button>
          <button class="chip" data-act="import">Restore from file</button>
          <input type="file" id="importFile" aria-label="Backup file" accept="application/json,.json" hidden>
        </div>
      </section>
      <section class="card">
        <h2>Settings</h2>
        <div class="row" style="margin-bottom:10px"><span class="grow">Theme</span>
          ${['auto', 'light', 'dark'].map(t => `<button type="button" class="chip ${S.settings.theme === t ? 'on' : ''}" data-act="theme" data-v="${t}" aria-pressed="${S.settings.theme === t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
        </div>
        <form class="row" data-form="currency"><span class="grow">Currency</span>
          <input name="cur" value="${esc(S.settings.currency)}" maxlength="5" style="flex:0 0 90px">
          <button class="small">Save</button>
        </form>
        <p class="muted">Dates use Addis Ababa time.</p>
        <button class="ghost small" data-act="reset" style="color:var(--bad)">Erase all data</button>
      </section>
      <p class="muted" style="text-align:center">LifeTrack · free, private, works offline</p>`;
  }

  const VIEWS = {
    today: [() => { const h = +new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: 'numeric', hour12: false }).format(new Date()); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }, () => fmtDate(todayStr()), viewToday],
    tasks: ['Tasks', () => `${S.tasks.filter(t => !t.done).length} open`, viewTasks],
    habits: ['Habits', () => 'Build streaks', viewHabits],
    money: ['Money', () => 'Income & spending', viewMoney],
    more: ['More', () => 'Savings, backup, settings', viewMore],
  };

  // Header sync chip, offline/error banner and tab badges. Cheap to call often.
  function renderChrome() {
    const synced = Sync && Sync.enabled && Sync.getUser();
    const st = booting ? ['syncing', 'Connecting…'] : !synced ? ['', 'On this device'] : !navigator.onLine ? ['offline', 'Offline'] : syncFailed ? ['offline', 'Sync paused'] :
      ({ synced: ['synced', 'Synced'], syncing: ['syncing', 'Syncing…'], offline: ['offline', 'Offline'] }[Sync.status] || ['synced', 'Synced']);
    ['#syncChip', '#syncChipSide'].forEach(id => { const el = $(id); if (!el) return; el.className = 'syncchip ' + st[0]; el.lastElementChild.textContent = st[1]; });
    const b = $('#banner'), want = !navigator.onLine ? 'offline' : (synced && syncFailed) ? 'failed' : '';
    if (b.dataset.k !== want) {
      b.dataset.k = want;
      b.innerHTML = want === 'offline' ? `<div class="banner">${I('cloudOff', 20)}<span>You are offline. Changes are saved on this device and will sync when you are back online.</span></div>`
        : want === 'failed' ? `<div class="banner error">${I('alert', 20)}<span>Could not sync with your account. Your changes are safe on this device.</span><button type="button" data-act="retrySync">Retry</button></div>` : '';
    }
    const overdue = S.tasks.filter(t => !t.done && t.due && t.due < todayStr()).length;
    const review = S.inbox.length + S.tx.filter(t => t.pending).length;
    document.querySelectorAll('.tabbar button').forEach(btn => {
      const n = btn.dataset.tab === 'tasks' ? overdue : btn.dataset.tab === 'money' ? review : 0;
      let bd = btn.querySelector('.badge');
      if (!n) { if (bd) bd.remove(); return; }
      if (!bd) { bd = document.createElement('span'); bd.className = 'badge'; btn.appendChild(bd); }
      bd.textContent = n > 99 ? '99+' : n; bd.setAttribute('aria-label', n + (btn.dataset.tab === 'tasks' ? ' overdue' : ' to review'));
    });
  }

  function render() {
    if (!VIEWS[tab]) tab = 'today';
    const [title, sub, fn] = VIEWS[tab];
    const t = typeof title === 'function' ? title() : title;
    $('#title').textContent = t; $('#subtitle').textContent = sub();
    document.title = tab === 'today' ? 'LifeTrack' : `${t} · LifeTrack`;
    // keep keyboard focus on the same control after a re-render
    const a = document.activeElement, v = $('#view');
    const keep = a && v.contains(a) && a.dataset && a.dataset.act && a.dataset.id ? `[data-act="${a.dataset.act}"][data-id="${a.dataset.id}"]` : null;
    v.innerHTML = fn();
    UI.a11yPass(v);
    if (keep) { const el = v.querySelector(keep); if (el) el.focus({ preventScroll: true }); }
    document.querySelectorAll('.tabbar button').forEach(b => { const on = b.dataset.tab === tab; b.classList.toggle('active', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    renderChrome();
  }
  function reminderCard() {
    const r = S.settings.reminder || { on: false, time: '08:00' };
    const supported = 'Notification' in window;
    const perm = supported ? Notification.permission : 'unsupported';
    return `<section class="card"><h2>Daily reminder</h2>
      <p class="muted" style="margin:0 0 10px">${!supported ? 'This browser does not support notifications. Use the calendar alarm below.'
        : perm === 'denied' ? 'Notifications are blocked for this site. Allow them in your browser or phone settings, or use the calendar alarm below.'
        : 'Get a nudge about open tasks and habits at the time you pick.'}</p>
      <form class="row" data-form="reminder">
        <button type="button" class="chip ${r.on && perm === 'granted' ? 'on' : ''}" data-act="remToggle">${r.on && perm === 'granted' ? 'Reminder on' : 'Turn on'}</button>
        <input name="time" type="time" value="${esc(r.time)}" aria-label="Reminder time" style="flex:0 0 130px">
        <button class="small">Save time</button>
      </form>
      <div class="row" style="margin-top:10px"><button class="chip" data-act="remTest">Send test</button><button class="chip" data-act="ics">Add calendar alarm</button></div>
      <p class="muted" style="margin:10px 0 0">Honest note: a free web app can only notify while LifeTrack is open or running in the background (works best on Android after "Install app"; on iPhone, add it to the Home Screen first). If the app is fully closed, the phone cannot wake it, so the calendar alarm (it repeats daily and works even when closed) is the reliable backup.</p>
    </section>`;
  }
  function accountCard() {
    if (!Sync || !Sync.enabled) return '';
    const u = Sync.getUser();
    const st = { synced: 'Synced ✓', syncing: 'Syncing…', offline: 'Offline, will retry', 'signed-out': '' }[Sync.status] || '';
    return u ? `<section class="card"><h2>Account</h2><p class="muted" style="margin:0 0 10px">${esc(u.email)} · ${st}</p>
      <div class="row"><button class="chip" data-act="syncNow">Sync now</button><button class="chip" data-act="signOut">Sign out</button></div></section>`
      : `<section class="card"><h2>Account</h2><p class="muted" style="margin:0 0 10px">Not signed in. Data stays on this device.</p>
      <button data-act="showLogin">Sign in / create account</button></section>`;
  }
  function commit(msg) { save(); render(); if (msg) toast(msg); }

  // ---------- events ----------
  function gotoTab(name) {
    tab = name; history.replaceState(null, '', '#' + tab);
    render(); window.scrollTo(0, 0); $('#title').focus({ preventScroll: true });
  }
  document.querySelector('.tabbar').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]'); if (b) gotoTab(b.dataset.tab);
  });
  $('#banner').addEventListener('click', e => {
    if (!e.target.closest('[data-act="retrySync"]')) return;
    syncFailed = false; renderChrome(); resync().then(() => toast(syncFailed ? 'Still cannot sync' : 'Synced', syncFailed ? 'error' : ''));
  });

  const find = (arr, id) => arr.find(x => x.id === id);
  const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; };

  $('#view').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    if (!UI.validate(f)) return;
    const d = Object.fromEntries(new FormData(f));
    switch (f.dataset.form) {
      case 'addMyDay':
        S.tasks.push({ id: uid(), title: d.title.trim(), priority: 'normal', due: '', myDay: todayStr(), done: false, created: Date.now() });
        return commit();
      case 'addTask':
        S.tasks.push({ id: uid(), title: d.title.trim(), priority: d.priority, due: d.due, repeat: d.repeat || '', myDay: '', done: false, created: Date.now() });
        return commit('Task added');
      case 'addHabit':
        S.habits.push({ id: uid(), name: d.name.trim(), log: {}, created: Date.now() });
        return commit('Habit added');
      case 'setBudget': {
        const n = num(d.amount);
        if (!d.amount || !(n > 0)) delete S.budgets[monthView]; else S.budgets[monthView] = n;
        return commit('Budget saved');
      }
      case 'addTx': {
        const n = num(d.amount); if (!(n > 0)) return UI.setError(f.elements.amount, 'Enter an amount above 0');
        if (d.repeat) {
          const r = { id: uid(), type: d.type, amount: n, category: d.category, note: d.note.trim(), freq: d.repeat, anchor: +d.date.slice(8), next: d.date };
          S.recurring.push(r); processRecurring(true);
          if (!S.tx.some(t => t.id === `r_${r.id}_${d.date}`)) { // first date is in the future: it will appear on that day
            toast(`Will repeat ${d.repeat}, starting ${fmtDate(d.date)}`);
          }
        } else S.tx.push({ id: uid(), type: d.type, amount: n, category: d.category, date: d.date, note: d.note.trim(), account: d.account || 'cash', created: Date.now() });
        monthView = d.date.slice(0, 7);
        return commit(d.type === 'income' ? 'Income saved' : 'Expense saved');
      }
      case 'addLoan': {
        const n = num(d.amount); if (!(n > 0)) return UI.setError(f.elements.amount, 'Enter an amount above 0');
        if (d.due && d.due < d.date) return UI.setError(f.elements.due, 'Due date is before the loan date');
        if (!S.loans) S.loans = [];
        S.loans.push({ id: uid(), dir: d.dir === 'borrowed' ? 'borrowed' : 'lent', person: d.person.trim(), amount: n, date: d.date, due: d.due || '', note: (d.note || '').trim(), payments: [], settled: false, created: Date.now() });
        return commit(d.dir === 'borrowed' ? 'Borrowed entry saved' : 'Lent entry saved');
      }
      case 'loanPay': {
        const l = find(S.loans || [], f.dataset.id), n = num(d.amount);
        if (!l || !(n > 0)) return toast('Enter an amount above 0');
        const pay = Math.min(n, loanLeft(l));
        l.payments = l.payments || []; l.payments.push({ id: uid(), amount: pay, date: todayStr() });
        if (loanLeft(l) <= 0) l.settled = true;
        return commit(l.settled ? 'Fully settled 🎉' : 'Repayment recorded');
      }
      case 'addGoal': {
        const n = num(d.target); if (!(n > 0)) return UI.setError(f.elements.target, 'Enter a target above 0');
        S.goals.push({ id: uid(), name: d.name.trim(), target: n, saved: 0, created: Date.now() });
        return commit('Goal added');
      }
      case 'addToGoal': {
        const g = find(S.goals, f.dataset.id), n = num(d.amount);
        if (!g || !isFinite(n) || n === 0) return;
        g.saved = Math.max(0, Math.round((g.saved + n) * 100) / 100);
        return commit(n > 0 ? 'Added to goal' : 'Withdrawn');
      }
      case 'addAlarm': {
        const days = new FormData(f).getAll('day').map(Number).sort();
        S.alarms.push({ id: uid(), time: d.time || '07:00', label: (d.label || '').trim(), days, link: d.link || '', snooze: +d.snooze || 5, on: true, lastFired: '', snoozedUntil: 0 });
        if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().then(render);
        unlockAudio(); commit('Alarm added'); return checkAlarms();
      }
      case 'reminder': {
        S.settings.reminder = Object.assign({ on: false }, S.settings.reminder, { time: d.time || '08:00' });
        lset(RKEY, ''); return commit('Reminder time saved');
      }
      case 'smsPaste': {
        const p = LT() && LT().parse(d.sms, '');
        if (!p) return UI.setError(f.elements.sms, 'Could not find an amount in that message');
        if (!autoAdd(p, d.sms)) return UI.setError(f.elements.sms, 'That message is already added');
        monthView = (p.date || todayStr()).slice(0, 7);
        return commit('Added from SMS');
      }
      case 'smsOk': {
        const i = find(S.inbox, f.dataset.id); if (!i) return;
        const transfer = d.kind === 'transfer';
        const type = d.kind === 'income' ? 'income' : 'expense';
        S.tx.push({ id: uid(), type, amount: i.amount, category: transfer ? 'Transfer' : d.category, date: i.date, account: d.account,
          note: i.counterparty || '', key: i.key, transfer: transfer || undefined, created: Date.now() });
        if (i.fee && !transfer) S.tx.push({ id: uid(), type: 'expense', amount: i.fee, category: 'Other', date: i.date, account: d.account, note: 'Bank fee', created: Date.now() });
        setAccBal(d.account, i.balance, i.date);
        S.inbox = S.inbox.filter(x => x.id !== i.id); // raw SMS text is dropped here
        monthView = i.date.slice(0, 7);
        return commit('Saved');
      }
      case 'currency':
        S.settings.currency = (d.cur || 'ETB').trim().toUpperCase().slice(0, 5) || 'ETB';
        return commit('Currency saved');
    }
  });

  $('#view').addEventListener('change', e => {
    if (e.target.dataset.act === 'txType') {
      const sel = e.target.form.elements.category;
      const list = e.target.value === 'income' ? INCOME_CATEGORIES : CATEGORIES;
      sel.innerHTML = list.map(c => `<option>${c}</option>`).join('');
    }
    if (e.target.dataset.act === 'smsKind') {
      const sel = e.target.form.elements.category;
      sel.innerHTML = (e.target.value === 'income' ? INCOME_CATEGORIES : CATEGORIES).map(c => `<option>${c}</option>`).join('');
    }
    if (e.target.id === 'importFile' && e.target.files[0]) importFile(e.target.files[0]);
  });

  $('#view').addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b || b.tagName === 'SELECT') return;
    const id = b.dataset.id;
    switch (b.dataset.act) {
      case 'toggleTask': {
        const t = find(S.tasks, id); t.done = !t.done; t.doneAt = t.done ? Date.now() : null;
        if (t.done && t.repeat && !t.spawned) {
          const today = todayStr(), anchor = t.due ? +t.due.slice(8) : +today.slice(8);
          let nd = nextDate(t.due || today, t.repeat, anchor); while (nd <= today) nd = nextDate(nd, t.repeat, anchor);
          const n = { id: uid(), title: t.title, priority: t.priority, due: nd, repeat: t.repeat, myDay: '', done: false, created: Date.now() };
          S.tasks.push(n); t.spawned = n.id;
        } else if (!t.done && t.spawned) { // undo: remove the follow-up if it is still untouched
          const n = find(S.tasks, t.spawned); if (n && !n.done) S.tasks = S.tasks.filter(x => x.id !== n.id); t.spawned = null;
        }
        return commit(t.done ? (t.repeat ? 'Done. Next one is scheduled' : 'Nice, done!') : '');
      }
      case 'toggleMyDay': { const t = find(S.tasks, id); const on = t.myDay === todayStr(); t.myDay = on ? '' : todayStr(); return commit(on ? 'Removed from My Day' : 'Added to My Day'); }
      case 'delTask': return withUndo('Task deleted', () => { S.tasks = S.tasks.filter(t => t.id !== id); });
      case 'clearDone': return withUndo('Completed tasks cleared', () => { S.tasks = S.tasks.filter(t => !t.done); });
      case 'goto': return gotoTab(b.dataset.tab);
      case 'smsRetry': smsToken = undefined; smsErr = false; render(); return loadToken();
      case 'toggleHabit': { const h = find(S.habits, id), d = todayStr(); if (h.log[d]) delete h.log[d]; else h.log[d] = true; return commit(h.log[d] ? `🔥 ${streak(h)} day streak` : ''); }
      case 'delHabit': if (await UI.confirm({ title: 'Delete this habit?', message: 'Its streak and history will be removed too.', ok: 'Delete', danger: true })) { S.habits = S.habits.filter(h => h.id !== id); commit('Habit deleted'); } return;
      case 'month': monthView = addMonths(monthView, +b.dataset.n); return render();
      case 'delRec': if (await UI.confirm({ title: 'Stop repeating?', message: 'Past entries stay. No new ones will be added.', ok: 'Stop repeating' })) { S.recurring = S.recurring.filter(r => r.id !== id); commit('Stopped repeating'); } return;
      case 'smsSkip': { const i = find(S.inbox, id); if (i) { S.dismissed.push(i.key); S.dismissed = S.dismissed.slice(-500); } S.inbox = S.inbox.filter(x => x.id !== id); return commit('Rejected'); }
      case 'smsCopy': { const url = Sync.endpoint() + '?token=' + smsToken; return (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('Copied'), () => toast('Select the text and copy it by hand')); }
      case 'smsNewToken': if (smsToken && !(await UI.confirm({ title: 'Make a new secret code?', message: 'The old code stops working. Your phone forwarder must be updated with the new one.', ok: 'Make new code' }))) return;
        return Sync.makeToken().then(t => { smsToken = t; render(); toast('New code ready'); }).catch(() => toast('Could not create the code. Did you run supabase/sms.sql?', 'error'));
      case 'txOk': { const t = find(S.tx, id); if (t) { delete t.pending; S.tx.filter(x => x.feeOf && x.feeOf === t.key).forEach(x => delete x.pending); } return commit('Confirmed'); }
      case 'txReject': { const t = find(S.tx, id); if (t) { if (t.key) { S.dismissed.push(t.key); S.dismissed = S.dismissed.slice(-500); } S.tx = S.tx.filter(x => x.id !== t.id && !(t.key && x.feeOf === t.key)); } return commit('Rejected'); }
      case 'delTx': return withUndo('Transaction deleted', () => { S.tx = S.tx.filter(t => t.id !== id); });
      case 'loanSettle': { const l = find(S.loans || [], id); if (!l) return; const left = loanLeft(l); if (left > 0) { l.payments = l.payments || []; l.payments.push({ id: uid(), amount: left, date: todayStr() }); } l.settled = true; return commit('Settled'); }
      case 'delLoan': if (await UI.confirm({ title: 'Delete this entry?', message: 'Its repayments will be removed too.', ok: 'Delete', danger: true })) { S.loans = (S.loans || []).filter(l => l.id !== id); commit('Entry deleted'); } return;
      case 'delGoal': if (await UI.confirm({ title: 'Delete this goal?', ok: 'Delete', danger: true })) { S.goals = S.goals.filter(g => g.id !== id); commit('Goal deleted'); } return;
      case 'theme': S.settings.theme = b.dataset.v; applyTheme(); return commit();
      case 'showLogin': return showGate();
      case 'syncNow': return resync().then(() => { render(); toast(syncFailed ? 'Could not sync' : 'Synced', syncFailed ? 'error' : ''); });
      case 'signOut': if (await UI.confirm({ title: 'Sign out?', message: 'Data on this device stays here.', ok: 'Sign out' })) { Sync.signOut().then(() => { localStorage.removeItem(SYNC_KEY); render(); }); } return;
      case 'alarmToggle': { const a = find(S.alarms, id); a.on = !a.on; a.snoozedUntil = 0; if (a.on && (!a.days || !a.days.length) && a.lastFired === todayStr() + ' ' + a.time) a.lastFired = ''; return commit(a.on ? 'Alarm on' : 'Alarm off'); }
      case 'delAlarm': return withUndo('Alarm deleted', () => { S.alarms = S.alarms.filter(a => a.id !== id); });
      case 'alarmIcs': return alarmIcs(find(S.alarms, id));
      case 'alarmTest': unlockAudio(); return startRing({ id: 'test', time: nowHM(), label: 'Test alarm', days: [1], snooze: 5, on: true });
      case 'alarmPerm': return Notification.requestPermission().then(() => render());
      case 'remToggle': return toggleReminder();
      case 'remTest': return showNote('LifeTrack test', 'Notifications are working.').then(ok => toast(ok ? 'Test sent' : 'Turn on notifications first'));
      case 'ics': return exportIcs();
      case 'csv': return exportCsv(b.dataset.v);
      case 'export': return exportData();
      case 'import': return $('#importFile').click();
      case 'reset':
        if (await UI.confirm({ title: 'Erase all data?', message: 'Everything on this device will be deleted. Download a backup first if you might need it.', ok: 'Erase everything', danger: true })) { S = blank(); applyTheme(); commit('All data erased'); }
        return;
    }
  });

  async function toggleReminder() {
    const r = S.settings.reminder = Object.assign({ on: false, time: '08:00' }, S.settings.reminder);
    if (r.on) { r.on = false; return commit('Reminder off'); }
    if (!('Notification' in window)) return toast('Notifications are not supported here');
    let p = Notification.permission;
    if (p === 'default') p = await Notification.requestPermission();
    if (p !== 'granted') { render(); return toast('Notifications were not allowed'); }
    r.on = true; lset(RKEY, ''); commit('Reminder on'); checkReminder();
  }
  const csvCell = v => { let x = String(v ?? ''); if (/^[=+\-@\t\r]/.test(x) && isNaN(Number(x))) x = "'" + x; return /[",\n\r]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
  function exportCsv(kind) {
    let rows;
    if (kind === 'tx') rows = [['Date', 'Type', 'Category', 'Amount', 'Currency', 'Note', 'Account', 'Transfer'], ...[...S.tx].sort((a, b) => a.date.localeCompare(b.date)).map(t => [t.date, t.type, t.category, t.amount, S.settings.currency, t.note, t.account || '', t.transfer ? 'yes' : ''])];
    else if (kind === 'tasks') rows = [['Title', 'Priority', 'Due', 'Repeat', 'Done'], ...S.tasks.map(t => [t.title, t.priority, t.due, t.repeat || '', t.done ? 'yes' : 'no'])];
    else rows = [['Habit', 'Date done'], ...S.habits.flatMap(h => Object.keys(h.log).filter(d => h.log[d]).sort().map(d => [h.name, d]))];
    downloadFile(`lifetrack-${kind}-${todayStr()}.csv`, '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
    toast('CSV downloaded');
  }
  function exportData() {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `lifetrack-backup-${todayStr()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Backup downloaded');
  }
  function importFile(file) {
    const r = new FileReader();
    r.onload = async () => {
      try {
        const data = JSON.parse(r.result);
        if (!data || !Array.isArray(data.tasks) || !Array.isArray(data.habits) || !Array.isArray(data.tx)) throw new Error('bad');
        if (!(await UI.confirm({ title: 'Restore this backup?', message: 'It replaces the data on this device.', ok: 'Restore', danger: true }))) return;
        S = Object.assign(blank(), data);
        S.settings = Object.assign(blank().settings, data.settings);
        applyTheme(); commit('Backup restored');
      } catch { toast('That file is not a LifeTrack backup', 'error'); }
    };
    r.readAsText(file);
  }

  // Re-render when the day changes or the app comes back to the foreground.
  let lastDay = todayStr();
  const tick = () => { if (todayStr() !== lastDay) { lastDay = todayStr(); processRecurring(); render(); } checkReminder(); checkAlarms(); };
  setInterval(tick, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); resync(); } });
  window.addEventListener('storage', e => { if (e.key === KEY) { S = load(); render(); } });

  document.querySelectorAll('.tabbar button[data-ico]').forEach(b => b.insertAdjacentHTML('afterbegin', UI.icon(b.dataset.ico, 24)));
  applyTheme();
  processRecurring();
  render();
  checkReminder(); checkAlarms();
  if (Sync && Sync.enabled) {
    Sync.onStatus = () => { renderChrome(); if (tab === 'more') render(); };
    renderChrome();
    Sync.init().then(async u => {
      booting = false;
      if (u) { await reconcile(false); processRecurring(); render(); fetchInbox(); loadToken(); }
      else { renderChrome(); if (!lget(SKIP_KEY)) showGate(); }
    }).catch(e => { booting = false; syncFailed = true; renderChrome(); console.warn('auth init failed', e); });
  }

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW failed', err));
  }
})();

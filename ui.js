/* LifeTrack UI kit: icons, toast, confirm dialog, inline form validation, empty states.
   Plain script, no dependencies. Exposes window.LTUI. */
window.LTUI = (() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- icons (24x24 stroke icons) ----------
  const PATHS = {
    today: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    tasks: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>',
    habits: '<path d="M13 2c1 4-3 5-3 9a3 3 0 0 0 6 0c0-1-.5-2-1-3 3 2 5 5 5 8a8 8 0 0 1-16 0c0-5 5-6 9-14Z"/>',
    money: '<rect x="2" y="6" width="20" height="13" rx="3"/><path d="M2 10h20M16 15h2"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2"/>',
    calendar: '<rect x="3" y="4" width="18" height="17" rx="3"/><path d="M3 10h18M8 2v4M16 2v4"/>',
    chevL: '<path d="m15 6-6 6 6 6"/>', chevR: '<path d="m9 6 6 6-6 6"/>',
    alert: '<path d="M12 3 2 20h20L12 3ZM12 10v5M12 17.5v.5"/>',
    cloud: '<path d="M7 18a4 4 0 0 1-.6-7.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9H7Z"/>',
    cloudOff: '<path d="M3 3l18 18M7 18a4 4 0 0 1-.6-7.96M10 6.3A6 6 0 0 1 18 9a4.5 4.5 0 0 1 2 8.5M17.5 18H7"/>',
    sms: '<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4V6a1 1 0 0 1 1-1Z"/>',
    swap: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
    people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4l2-2ZM10 21h4"/>',
    chart: '<path d="M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-8"/>',
    inbox: '<path d="M3 13l3-8h12l3 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6ZM3 13h5l1 3h6l1-3h5"/>',
  };
  const icon = (n, size = 20) => `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[n] || ''}</svg>`;

  // ---------- toast (polite live region) ----------
  let toastTimer;
  function toast(msg, kind, action) {
    const t = $('#toast'); if (!t || !msg) return;
    t.textContent = msg;
    if (action) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'toast-act'; b.textContent = action.label;
      b.addEventListener('click', () => { t.className = ''; action.fn(); });
      t.append(' ', b);
    }
    t.className = 'show' + (kind ? ' ' + kind : '') + (action ? ' has-act' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, action ? 6000 : kind === 'error' ? 4200 : 2400);
  }

  // ---------- confirm dialog (native <dialog>, falls back to window.confirm) ----------
  function confirmDialog({ title = 'Are you sure?', message = '', ok = 'Confirm', cancel = 'Cancel', danger = false } = {}) {
    const dlg = document.createElement('dialog');
    if (typeof dlg.showModal !== 'function') return Promise.resolve(window.confirm(message || title));
    dlg.className = 'dialog';
    dlg.setAttribute('aria-labelledby', 'dlgTitle');
    dlg.innerHTML = `<form method="dialog"><h2 id="dlgTitle">${esc(title)}</h2>${message ? `<p class="muted">${esc(message)}</p>` : ''}
      <div class="dialog-actions"><button value="no" class="btn btn-secondary">${esc(cancel)}</button><button value="yes" class="btn ${danger ? 'btn-danger' : ''}">${esc(ok)}</button></div></form>`;
    document.body.appendChild(dlg);
    const opener = document.activeElement;
    return new Promise(res => {
      dlg.addEventListener('close', () => { const yes = dlg.returnValue === 'yes'; dlg.remove(); if (opener && opener.focus && document.contains(opener)) try { opener.focus(); } catch {} res(yes); });
      dlg.showModal();
      const first = dlg.querySelector('button[value="no"]'); if (first) first.focus();
    });
  }

  // ---------- inline validation ----------
  const MSG = {
    valueMissing: el => el.type === 'checkbox' ? 'Please tick this box' : el.tagName === 'SELECT' ? 'Please choose an option' : 'This field is required',
    badInput: () => 'Enter a valid number',
    rangeUnderflow: el => el.min === '0.01' ? 'Enter an amount above 0' : `Must be at least ${el.min}`,
    rangeOverflow: el => `Must be at most ${el.max}`,
    tooShort: el => `Use at least ${el.minLength} characters`,
    typeMismatch: el => el.type === 'email' ? 'Enter a valid email address' : 'Enter a valid value',
    stepMismatch: () => 'Enter a valid number',
  };
  function errEl(el) {
    let e = el.parentNode.querySelector(`.field-error[data-for="${el.id || el.name}"]`);
    if (!e) {
      e = document.createElement('div'); e.className = 'field-error'; e.setAttribute('data-for', el.id || el.name);
      e.id = 'err_' + Math.random().toString(36).slice(2, 8);
      el.insertAdjacentElement('afterend', e);
    }
    return e;
  }
  function setError(el, msg) {
    if (!msg) { clearError(el); return; }
    const e = errEl(el); e.textContent = msg;
    el.setAttribute('aria-invalid', 'true');
    el.setAttribute('aria-describedby', e.id);
  }
  function clearError(el) {
    el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby');
    const e = el.parentNode.querySelector(`.field-error[data-for="${el.id || el.name}"]`); if (e) e.remove();
  }
  // Returns true when the form is valid; otherwise shows messages next to the fields and focuses the first one.
  function validate(form) {
    let first = null;
    for (const el of form.elements) {
      if (!el.name || el.disabled || el.type === 'hidden' || el.type === 'button' || el.type === 'submit' || el.tagName === 'FIELDSET') continue;
      clearError(el);
      let msg = '';
      if (el.willValidate && !el.checkValidity()) {
        const k = Object.keys(MSG).find(k => el.validity[k]);
        msg = k ? MSG[k](el) : (el.validationMessage || 'Check this value');
      } else if (el.required && /^(text|search|)$/.test(el.type) && !String(el.value).trim()) msg = 'This field is required';
      if (msg) { setError(el, msg); if (!first) first = el; }
    }
    if (first) { try { first.focus(); } catch {} return false; }
    return true;
  }
  document.addEventListener('input', e => { if (e.target.getAttribute && e.target.getAttribute('aria-invalid')) clearError(e.target); });
  document.addEventListener('change', e => { if (e.target.getAttribute && e.target.getAttribute('aria-invalid')) clearError(e.target); });

  // Give every control an accessible name (placeholder or name) and switch off the browser's own bubbles.
  function a11yPass(root) {
    root.querySelectorAll('form').forEach(f => f.setAttribute('novalidate', ''));
    root.querySelectorAll('input, select, textarea').forEach(el => {
      if (el.type === 'hidden' || el.closest('label') || el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')) return;
      if (el.id && root.querySelector(`label[for="${el.id}"]`)) return;
      const n = el.placeholder || el.title || el.name; if (n) el.setAttribute('aria-label', n);
    });
  }

  // ---------- small view helpers ----------
  const emptyState = ({ icon: ic = 'inbox', title, text = '', action = '' }) =>
    `<li class="empty"><span class="empty-ico">${icon(ic, 24)}</span><strong>${esc(title)}</strong>${text ? `<span class="muted">${esc(text)}</span>` : ''}${action}</li>`;
  const skeleton = (n = 3) => `<div class="skeleton-wrap" aria-hidden="true">${'<div class="skeleton"></div>'.repeat(n)}</div>`;
  const field = (label, control, hint = '', cls = '') => `<label class="fld ${cls}"><span class="fld-l">${esc(label)}</span>${control}${hint ? `<span class="fld-h">${esc(hint)}</span>` : ''}</label>`;

  return { icon, esc, toast, confirm: confirmDialog, validate, setError, clearError, a11yPass, emptyState, skeleton, field };
})();

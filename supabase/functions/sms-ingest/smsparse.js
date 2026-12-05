/* SMS parser for Ethiopian bank and Telebirr messages.
   Pure function, no network. Used by the app (paste box) and by the Supabase edge function.
   Returns null if the text does not look like a money message. */
(function (root) {
  'use strict';
  const AMT = '(?:ETB|Birr|Br\\.?)\\s*(-?[0-9][0-9,]*(?:\\.[0-9]+)?)';
  const num = s => { const n = parseFloat(String(s).replace(/,/g, '')); return isFinite(n) ? Math.round(n * 100) / 100 : null; };

  function pad(n) { return String(n).padStart(2, '0'); }
  function parseDate(text) {
    // dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy (Ethiopian banks write day first) or yyyy-mm-dd
    let m = text.match(/\b(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})\b/);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    m = text.match(/\b(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})\b/);
    if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
    return '';
  }
  function detectSource(text, sender) {
    const s = (sender || '').toLowerCase(), t = text.toLowerCase(), st = s + ' ' + t;
    if (/telebirr/.test(s) || s.trim() === '127' || /ethio ?telecom|for using telebirr|e-?money account/.test(t)) return 'telebirr';
    if (/\bcbe\b|commercial bank/.test(st)) return 'cbe';
    if (/hijra/.test(st)) return 'hijra';
    if (/awash/.test(st)) return 'awash';
    if (/dashen/.test(st)) return 'dashen';
    if (/abyssinia|\bboa\b/.test(st)) return 'abyssinia';
    if (/telebirr/.test(st)) return 'telebirr';
    if (/zemen|wegagen|\bnib\b|bunna|hibret|enat|oromia|cooperative|\bcoop\b|lion|amhara|siinqee|bank/.test(st)) return 'bank';
    return 'unknown';
  }
  // Words that mean money left / arrived. Order matters: check "received" style first only if no outgoing verb.
  const OUT = /\b(debit(?:ed)?|transferred|paid|purchased|withdrawn|withdrew|sent|recharged|bought|payment|deducted|spent)\b/i;
  const IN = /\b(credit(?:ed)?|received|deposited|refund(?:ed)?|reversed)\b/i;

  function direction(text) {
    const out = text.search(OUT), inn = text.search(IN);
    if (out < 0 && inn < 0) return '';
    if (out < 0) return 'in';
    if (inn < 0) return 'out';
    return out < inn ? 'out' : 'in'; // whichever phrase appears first
  }

  function counterparty(text, dir) {
    let m = text.match(/\bto account\s+[\d*]+\s*\(([^)]{2,50})\)/i); // CBE: to account 1***5645 (Name)
    if (m) return m[1].trim();
    if (/IPS-OUTGOING/i.test(text)) return 'Other bank';
    if (dir === 'out') {
      m = text.match(/\bto\s+([A-Za-z][A-Za-z .'\-]{1,50}?)(?=\s*(?:\(|\d{6,}|on\s|at\s|to\s|with\s|,|\.\s|\.$|$))/i)
        || text.match(/(?:purchased|bought)\s+from\s+([A-Za-z][A-Za-z0-9 .&'\-]{1,50}?)(?=\s*(?:on\s|at\s|,|\.\s|\.$|$))/i);
    } else {
      m = text.match(/\bfrom\s+([A-Za-z][A-Za-z .'\-]{1,50}?)(?=\s*(?:\(|\d{6,}|on\s|at\s|to\s|with\s|,|\.\s|\.$|$))/i);
    }
    return m ? m[1].replace(/\s+/g, ' ').trim() : '';
  }

  function parse(text, sender) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 2000) return null;
    const source = detectSource(text, sender);

    // Amount: the first amount that is not a balance / fee / charge.
    const all = [...text.matchAll(new RegExp(AMT, 'gi'))];
    if (!all.length) return null;
    let amount = null, balance = null, fee = null;
    for (const m of all) {
      const before = text.slice(Math.max(0, m.index - 40), m.index).toLowerCase();
      const v = num(m[1]);
      if (/balance\W*(?:is|of|:)?\W*$/.test(before)) { if (balance === null) balance = v; }
      else if (/\b(?:service charge|charges?|fee|vat|commission|tax)\W*(?:of|is|:)?\W*$/.test(before)) fee = (fee || 0) + (v || 0);
      else if (amount === null) amount = v;
    }
    // Balance may be written "balance is ETB 1,000" (handled) or "balance: 1,000.00"
    if (balance === null) { const b = text.match(/balance[^0-9]{0,25}([0-9][0-9,]*(?:\.[0-9]+)?)/i); if (b) balance = num(b[1]); }
    if (!amount) return null;

    let dir = direction(text);
    if (!dir) return null;
    if (amount < 0) { amount = -amount; dir = dir === 'in' ? 'out' : 'in'; } // Hijra: "credited ETB -400" is money leaving

    // Reference / transaction number
    let ref = '';
    let r = text.match(/(?:transaction\s*(?:number|no\.?|id)|ref(?:erence)?\s*(?:no\.?|number)?|receipt\s*no\.?|txn\s*id)\s*(?:is|:)?\s*([A-Z0-9]{6,})/i);
    if (r) ref = r[1].toUpperCase();
    if (!ref) { r = text.match(/mbreciept\.cbe\.com\.et\/v\d+-([A-Za-z0-9]{8,})/i) || text.match(/BranchReceipt\/([A-Z0-9]{8,})/i); if (r) ref = r[1].toUpperCase(); }

    const date = parseDate(text);
    const cp = counterparty(text, dir);

    // Is this probably a move between the user's own accounts?
    const ownHint = /\b(?:to|from)\s+your\s+(?:own\s+)?(?:telebirr|tele birr|bank|cbe|hijra|wallet|e-?money)/i.test(text)
      || /\b(?:telebirr|cbe birr|hijra|commercial bank|\bbank\b)/i.test(cp)
      || /\b(?:cash ?in|cash ?out|bank to wallet|wallet to bank)\b/i.test(text);

    let kind = 'expense';
    if (dir === 'in') kind = 'income';
    if (ownHint) kind = 'transfer';

    const note = [];
    if (/airtime|recharg|data package|top.?up of mobile/i.test(text)) note.push('airtime');

    return {
      source, direction: dir, kind, amount, fee: fee || 0, balance, date, ref,
      counterparty: cp,
      category: guessCategory(text, cp, dir),
      account: ({ telebirr: 'telebirr', cbe: 'cbe', hijra: 'hijra' })[source] || 'bank',
      // dedupe: the reference if present, else amount + date + balance
      key: ref ? 'ref:' + ref : ['a', amount, date, balance === null ? '' : balance, dir].join(':'),
    };
  }

  function guessCategory(text, cp, dir) {
    const t = (text + ' ' + cp).toLowerCase();
    if (dir === 'in') return /salary|payroll/.test(t) ? 'Salary' : 'Other';
    if (/airtime|recharg|ethio ?telecom|safaricom|internet|data package/.test(t)) return 'Phone & Internet';
    if (/ethiopian electric|eeu|water|utility|\bdstv\b|electric/.test(t)) return 'Utilities';
    if (/restaurant|cafe|coffee|pizza|burger|supermarket|market|food|kitchen|bakery/.test(t)) return 'Food';
    if (/ride|taxi|fuel|transport|bus|feres|zayride|gebeta|petrol|nopetrol/.test(t)) return 'Transport';
    if (/pharmacy|hospital|clinic|health|medical/.test(t)) return 'Health';
    if (/school|university|college|tuition/.test(t)) return 'Education';
    if (/\brent\b/.test(t)) return 'Rent';
    return 'Other';
  }

  root.LTParse = { parse };
  if (typeof module === 'object' && module.exports) module.exports = root.LTParse;
})(typeof globalThis !== 'undefined' ? globalThis : this);

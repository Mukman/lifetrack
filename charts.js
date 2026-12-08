/* LifeTrack charts: plain SVG, theme-aware via CSS variables (--s1..--s8, --good, --bad).
   Exposes window.LTCharts. Each function returns an HTML string. */
window.LTCharts = (() => {
  'use strict';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Categorical slots 1..7 in fixed order, slot 8 (neutral) is "Other".
  const slot = i => i >= 7 ? 'var(--s-other)' : `var(--s${i + 1})`;
  const compact = n => {
    const a = Math.abs(n);
    if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return String(Math.round(n));
  };
  // Round a maximum up to a "nice" tick so gridlines read well.
  const niceMax = v => { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };

  // Fold a sorted [[name, value]] list into at most `max` slices (rest becomes "Other").
  function fold(entries, max = 7) {
    if (entries.length <= max + 1) return entries.map(([n, v], i) => ({ name: n, value: v, color: slot(i) }));
    const top = entries.slice(0, max).map(([n, v], i) => ({ name: n, value: v, color: slot(i) }));
    const rest = entries.slice(max).reduce((a, [, v]) => a + v, 0);
    return [...top, { name: 'Other', value: rest, color: slot(7) }];
  }

  function donut(slices, total, money) {
    const R = 50, C = 2 * Math.PI * R; let off = 0;
    const arcs = slices.map(s => {
      const len = s.value / total * C;
      // 2px gap between slices (surface-colored stroke ring is simulated by shortening the arc)
      const gap = slices.length > 1 ? 1.5 : 0;
      const el = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${s.color}" stroke-width="20" stroke-dasharray="${Math.max(0, len - gap)} ${C - Math.max(0, len - gap)}" stroke-dashoffset="${-off}"><title>${esc(s.name)}: ${esc(money(s.value))} (${Math.round(s.value / total * 100)}%)</title></circle>`;
      off += len; return el;
    }).join('');
    return `<svg viewBox="0 0 140 140" class="donut" role="img" aria-label="Spending by category, total ${esc(money(total))}. Top: ${esc(slices[0].name)} ${Math.round(slices[0].value / total * 100)} percent">
      <g transform="rotate(-90 70 70)">${arcs}</g>
      <text x="70" y="66" text-anchor="middle" class="dk">Spent</text><text x="70" y="84" text-anchor="middle" class="dv">${esc(compact(total))}</text></svg>`;
  }

  // Grouped bars: income vs spending for several months, with gridlines and compact y-axis labels.
  function trend(months, money, fmtMonth, fmtShort) {
    const W = 340, H = 190, L = 34, T = 10, base = 160, plotH = base - T, plotW = W - L - 4;
    const top = niceMax(Math.max(1, ...months.map(m => Math.max(m.inc, m.exp))));
    const step = plotW / months.length, bw = Math.min(16, step / 2 - 4);
    const y = v => base - v / top * plotH;
    const grid = [0, .5, 1].map(f => `<line x1="${L}" x2="${W - 4}" y1="${y(top * f)}" y2="${y(top * f)}" class="gl${f === 0 ? ' base' : ''}"/><text x="${L - 6}" y="${y(top * f) + 3.5}" text-anchor="end" class="ax">${compact(top * f)}</text>`).join('');
    const bars = months.map((m, i) => {
      const cx = L + i * step + step / 2, hi = Math.max(m.inc ? 2 : 0, m.inc / top * plotH), he = Math.max(m.exp ? 2 : 0, m.exp / top * plotH);
      const tip = `${fmtMonth(m.k)}: income ${money(m.inc)}, spent ${money(m.exp)}`;
      return `<g><title>${esc(tip)}</title>
        <rect x="${cx - step / 2}" y="${T}" width="${step}" height="${plotH}" fill="transparent"/>
        <path d="${bar(cx - bw - 1, base, bw, hi)}" fill="var(--good)"/>
        <path d="${bar(cx + 1, base, bw, he)}" fill="var(--bad)"/>
        <text x="${cx}" y="${base + 16}" text-anchor="middle" class="ax">${fmtShort(m.k)}</text></g>`;
    }).join('');
    const sum = months.map(m => `${fmtMonth(m.k)} income ${money(m.inc)} spent ${money(m.exp)}`).join('; ');
    return `<svg viewBox="0 0 ${W} ${H}" class="trend" role="img" aria-label="Income and spending by month. ${esc(sum)}">${grid}${bars}</svg>
      <div class="legend"><span><i style="background:var(--good)"></i>Income</span><span><i style="background:var(--bad)"></i>Spent</span></div>`;
  }
  // Bar with 4px rounded data end, flat baseline.
  function bar(x, base, w, h) {
    if (h <= 0) return '';
    const r = Math.min(4, w / 2, h);
    return `M${x},${base}V${base - h + r}Q${x},${base - h} ${x + r},${base - h}H${x + w - r}Q${x + w},${base - h} ${x + w},${base - h + r}V${base}Z`;
  }

  // Last N days of spending as small columns; today is highlighted.
  function days(items, money) {
    const W = 320, H = 120, base = 92, plotH = 74, n = items.length, step = W / n, bw = Math.min(26, step - 10);
    const max = Math.max(1, ...items.map(d => d.v));
    const cols = items.map((d, i) => {
      const cx = i * step + step / 2, h = Math.max(d.v ? 3 : 0, d.v / max * plotH);
      return `<g><title>${esc(d.title)}: ${esc(money(d.v))}</title><rect x="${cx - step / 2}" y="0" width="${step}" height="${H}" fill="transparent"/>
        <path d="${bar(cx - bw / 2, base, bw, h)}" fill="${d.today ? 'var(--accent)' : 'var(--bar-muted)'}"/>
        ${d.v ? `<text x="${cx}" y="${base - h - 5}" text-anchor="middle" class="ax val">${compact(d.v)}</text>` : ''}
        <text x="${cx}" y="${base + 16}" text-anchor="middle" class="ax${d.today ? ' strong' : ''}">${esc(d.label)}</text></g>`;
    }).join('');
    const sum = items.map(d => `${d.title} ${money(d.v)}`).join('; ');
    return `<svg viewBox="0 0 ${W} ${H}" class="trend" role="img" aria-label="Spending, last ${n} days. ${esc(sum)}"><line x1="0" x2="${W}" y1="${base}" y2="${base}" class="gl base"/>${cols}</svg>`;
  }

  return { donut, trend, days, fold, compact, slot };
})();

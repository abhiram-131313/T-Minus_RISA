// charts.js — three small SVG charts built to the house rules: one axis, thin marks, hairline grid,
// a legend for two or more series, selective direct labels, hover and keyboard read-outs, and a table twin.
import { html, useState, useEffect, useRef, useMemo, fmtShort, num } from './kit.js';

function useWidth(min = 280) {
  const ref = useRef(null);
  const [w, setW] = useState(520);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const set = () => setW(Math.max(min, Math.floor(el.getBoundingClientRect().width)));
    set();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Axis ticks on round numbers: returns { max, ticks } with 4 to 6 steps. */
function niceScale(v) {
  const top = v > 0 ? v : 1;
  const raw = top / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= raw) || 10 * p;
  const whole = Number.isInteger(top) && step < 1 ? 1 : step;
  const max = Math.ceil(top / whole - 1e-9) * whole;
  const ticks = []; for (let t = 0; t <= max + whole / 2; t += whole) ticks.push(Math.round(t * 1e6) / 1e6);
  return { max, ticks };
}
function niceMax(v) { return niceScale(v).max; }

function TableToggle({ on, set }) {
  return html`<button class="btn quiet sm" onClick=${() => set(!on)} aria-pressed=${on}>${on ? 'Show chart' : 'Show as table'}</button>`;
}

/**
 * Actual vs goal over the season. rows: one per day for the whole season.
 * Only days up to `uptoIndex` are drawn, so nothing after the selected date leaks in.
 */
export function LineVsGoal({ title, rows, valueKey, goalKey, uptoIndex, format = (v) => num(v), actualName = 'Actual', goalName = 'Goal in force', second, eventDate, height = 190 }) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState(null);
  const [asTable, setAsTable] = useState(false);
  const m = { l: 40, r: 56, t: 12, b: 24 };
  const n = rows.length;
  const upto = Math.max(0, Math.min(n - 1, uptoIndex == null ? n - 1 : uptoIndex));
  const visible = rows.slice(0, upto + 1);
  const goalNow = goalKey ? visible.map((r) => r[goalKey]).filter((g) => g != null).pop() : null;
  const maxV = Math.max(1, ...visible.map((r) => r[valueKey] || 0), goalNow || 0, ...(second ? visible.map((r) => r[second.key] || 0) : [0]));
  const scale = niceScale(maxV);
  const yMax = scale.max;
  const x = (i) => m.l + (n > 1 ? (i / (n - 1)) * (W - m.l - m.r) : 0);
  const y = (v) => m.t + (1 - v / yMax) * (height - m.t - m.b);
  const path = (key) => visible.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r[key] || 0).toFixed(1)}`).join('');
  let goalPath = '';
  if (goalKey) {
    let started = false; let prev = null;
    visible.forEach((r, i) => {
      const g = r[goalKey];
      if (g == null) return;
      if (!started) { goalPath += `M${x(i).toFixed(1)},${y(g).toFixed(1)}`; started = true; } else { if (g !== prev) goalPath += `L${x(i).toFixed(1)},${y(prev).toFixed(1)}`; goalPath += `L${x(i).toFixed(1)},${y(g).toFixed(1)}`; }
      prev = g;
    });
    if (started && upto < n - 1) goalPath += `L${x(n - 1).toFixed(1)},${y(prev).toFixed(1)}`; // the goal in force stays in force
  }
  const ticks = scale.ticks;
  const monthTicks = [];
  rows.forEach((r, i) => { if (r.date.slice(8) === '01' || i === 0) monthTicks.push(i); });
  const evIndex = eventDate ? rows.findIndex((r) => r.date === eventDate) : -1;
  const last = visible[visible.length - 1] || {};
  const h = hover == null ? null : Math.min(hover, upto);
  const move = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left;
    setHover(Math.max(0, Math.min(upto, Math.round(((px - m.l) / (W - m.l - m.r)) * (n - 1)))));
  };
  const key = (e) => {
    if (e.key === 'ArrowLeft') { setHover(Math.max(0, (h == null ? upto : h) - 1)); e.preventDefault(); }
    if (e.key === 'ArrowRight') { setHover(Math.min(upto, (h == null ? upto : h) + 1)); e.preventDefault(); }
    if (e.key === 'Escape') setHover(null);
  };
  const tableRows = useMemo(() => visible.filter((_, i) => i % 7 === 0 || i === upto), [rows, upto]);

  return html`<figure class="panel pad" style=${{ margin: 0 }}>
    <div class="spread" style=${{ marginBottom: '6px' }}>
      <h3>${title}</h3>
      <${TableToggle} on=${asTable} set=${setAsTable} />
    </div>
    <div class="legend" style=${{ marginBottom: '6px' }}>
      <span><i class="line" style=${{ background: 'var(--series-1)' }}></i>${actualName}</span>
      ${goalKey && html`<span><i class="line" style=${{ background: 'var(--deemph)' }}></i>${goalName}</span>`}
      ${second && html`<span><i class="line" style=${{ background: 'var(--series-3)' }}></i>${second.name}</span>`}
    </div>
    ${asTable ? html`<div class="table-wrap" style=${{ maxHeight: `${height + 20}px` }}><table class="t"><thead><tr><th>Date</th><th class="right">${actualName}</th>${goalKey && html`<th class="right">${goalName}</th>`}${second && html`<th class="right">${second.name}</th>`}</tr></thead>
      <tbody>${tableRows.map((r) => html`<tr><td>${fmtShort(r.date)}</td><td class="right num">${format(r[valueKey])}</td>${goalKey && html`<td class="right num">${r[goalKey] == null ? '—' : format(r[goalKey])}</td>`}${second && html`<td class="right num">${format(r[second.key])}</td>`}</tr>`)}</tbody></table></div>`
    : html`<div class="chart" ref=${ref}>
      <svg height=${height} role="img" aria-label=${`${title}. ${actualName} ${format(last[valueKey])}${goalNow != null ? `, goal ${format(goalNow)}` : ''}. Use left and right arrow keys to read values.`} tabindex="0"
        onPointerMove=${move} onPointerLeave=${() => setHover(null)} onKeyDown=${key} onBlur=${() => setHover(null)}>
        ${ticks.map((t) => html`<g><line x1=${m.l} x2=${W - m.r} y1=${y(t)} y2=${y(t)} stroke=${t === 0 ? 'var(--axis)' : 'var(--grid)'} stroke-width="1" /><text class="axis-text" x=${m.l - 6} y=${y(t) + 4} text-anchor="end">${format(t)}</text></g>`)}
        ${monthTicks.map((i) => html`<text class="axis-text" x=${x(i)} y=${height - 6} text-anchor=${i === 0 ? 'start' : 'middle'}>${fmtShort(rows[i].date)}</text>`)}
        ${evIndex >= 0 && html`<g><line x1=${x(evIndex)} x2=${x(evIndex)} y1=${m.t} y2=${height - m.b} stroke="var(--axis)" stroke-width="1" /><text class="axis-text" x=${x(evIndex) + 4} y=${m.t + 9}>Fest</text></g>`}
        ${goalPath && html`<path d=${goalPath} fill="none" stroke="var(--deemph)" stroke-width="2" stroke-linejoin="round" />`}
        ${second && html`<path d=${path(second.key)} fill="none" stroke="var(--series-3)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />`}
        <path d=${path(valueKey)} fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
        <circle cx=${x(upto)} cy=${y(last[valueKey] || 0)} r="5" fill="var(--series-1)" stroke="var(--surface)" stroke-width="2" />
        <text class="bar-label" x=${x(upto) + 9} y=${y(last[valueKey] || 0) + 4}>${format(last[valueKey])}</text>
        ${h != null && html`<g><line x1=${x(h)} x2=${x(h)} y1=${m.t} y2=${height - m.b} stroke="var(--ink-2)" stroke-width="1" /><circle cx=${x(h)} cy=${y(rows[h][valueKey] || 0)} r="4" fill="var(--series-1)" stroke="var(--surface)" stroke-width="2" /></g>`}
      </svg>
      ${h != null && html`<div class="tt" style=${{ left: `${Math.max(70, Math.min(W - 70, x(h)))}px`, top: `${m.t + 2}px`, transform: 'translate(-50%, 0)' }}>
        ${fmtShort(rows[h].date)}<br />
        <span class="k" style=${{ background: 'var(--series-1)' }}></span><b>${format(rows[h][valueKey])}</b> ${actualName.toLowerCase()}
        ${goalKey && rows[h][goalKey] != null && html`<br /><span class="k" style=${{ background: 'var(--deemph)' }}></span><b>${format(rows[h][goalKey])}</b> goal`}
        ${second && html`<br /><span class="k" style=${{ background: 'var(--series-3)' }}></span><b>${format(rows[h][second.key])}</b> ${second.name.toLowerCase()}`}
      </div>`}
    </div>`}
  </figure>`;
}

/** Ordered steps as horizontal bars from one baseline. steps: [{ label, n, note, group }]. */
export function StepBars({ steps, groups, format = (v) => num(v), labelWidth = 232 }) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState(null);
  const lw = Math.min(labelWidth, Math.max(120, W * 0.42));
  const rowH = 34; const barH = 16;
  const max = Math.max(1, ...steps.map((s) => s.n || 0));
  const plotW = Math.max(60, W - lw - 150);
  const colorOf = (g) => (groups && groups[g] ? groups[g].color : 'var(--series-1)');
  return html`<div>
    ${groups && Object.keys(groups).length > 1 && html`<div class="legend" style=${{ marginBottom: '8px' }}>${Object.values(groups).map((g) => html`<span><i style=${{ background: g.color }}></i>${g.name}</span>`)}</div>`}
    <div class="chart" ref=${ref}>
      <svg height=${steps.length * rowH + 4} role="img" aria-label=${`Steps: ${steps.map((s) => `${s.label} ${format(s.n)}`).join('; ')}`}>
        <line x1=${lw} x2=${lw} y1="0" y2=${steps.length * rowH} stroke="var(--axis)" stroke-width="1" />
        ${steps.map((s, i) => {
          const w = Math.max(s.n > 0 ? 2 : 0, (s.n / max) * plotW);
          const yy = i * rowH + (rowH - barH) / 2;
          return html`<g tabindex="0" onPointerEnter=${() => setHover(i)} onPointerLeave=${() => setHover(null)} onFocus=${() => setHover(i)} onBlur=${() => setHover(null)} style=${{ outline: 'none' }}>
            <rect x="0" y=${i * rowH} width=${W} height=${rowH} fill=${hover === i ? 'var(--wash)' : 'transparent'} />
            <text class="bar-name" x=${lw - 10} y=${i * rowH + rowH / 2 + 4} text-anchor="end">${s.label}</text>
            <path d=${`M${lw},${yy} h${Math.max(0, w - 4)} a4,4 0 0 1 4,4 v${barH - 8} a4,4 0 0 1 -4,4 h-${Math.max(0, w - 4)} z`} fill=${colorOf(s.group)} opacity=${hover == null || hover === i ? 1 : 0.55} />
            <text class="bar-label" x=${lw + w + 8} y=${i * rowH + rowH / 2 + 4}>${format(s.n)}</text>
            ${s.note && html`<text class="bar-note" x=${lw + w + 8 + String(format(s.n)).length * 7.5 + 8} y=${i * rowH + rowH / 2 + 4}>${s.note}</text>`}
          </g>`;
        })}
      </svg>
    </div>
  </div>`;
}

/** A few wholes split into parts on one shared axis. rows: [{ label, parts: [{ key, value }] }]. */
export function StackedBars({ rows, parts, format = (v) => num(v), height = 34 }) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState(null);
  const lw = Math.min(170, Math.max(96, W * 0.3));
  const barH = 22;
  const totals = rows.map((r) => r.parts.reduce((a, p) => a + Math.max(0, p.value || 0), 0));
  const sc = niceScale(Math.max(1, ...totals));
  const max = sc.max;
  const plotW = Math.max(80, W - lw - 86);
  const ticks = sc.ticks;
  const H = rows.length * height + 22;
  return html`<div>
    <div class="legend" style=${{ marginBottom: '8px' }}>${parts.map((p) => html`<span><i style=${{ background: p.color }}></i>${p.name}</span>`)}</div>
    <div class="chart" ref=${ref}>
      <svg height=${H} role="img" aria-label=${rows.map((r, i) => `${r.label}: ${format(totals[i])}`).join('; ')}>
        ${ticks.map((t) => html`<g><line x1=${lw + (t / max) * plotW} x2=${lw + (t / max) * plotW} y1="0" y2=${rows.length * height} stroke=${t === 0 ? 'var(--axis)' : 'var(--grid)'} stroke-width="1" /><text class="axis-text" x=${lw + (t / max) * plotW} y=${H - 6} text-anchor="middle">${format(t)}</text></g>`)}
        ${rows.map((r, i) => {
          let x0 = lw;
          const yy = i * height + (height - barH) / 2;
          return html`<g>
            <text class="bar-name" x=${lw - 10} y=${i * height + height / 2 + 4} text-anchor="end">${r.label}</text>
            ${r.parts.map((p, j) => {
              const w = (Math.max(0, p.value || 0) / max) * plotW;
              if (w <= 0) return null;
              const meta = parts.find((q) => q.key === p.key) || {};
              const gx = x0; x0 += w;
              const lastPart = r.parts.slice(j + 1).every((q) => !(q.value > 0));
              const inner = Math.max(0, w - 2);
              const d = lastPart ? `M${gx},${yy} h${Math.max(0, inner - 4)} a4,4 0 0 1 4,4 v${barH - 8} a4,4 0 0 1 -4,4 h-${Math.max(0, inner - 4)} z` : `M${gx},${yy} h${inner} v${barH} h-${inner} z`;
              const id = `${i}-${j}`;
              return html`<g tabindex="0" onPointerEnter=${() => setHover({ id, x: gx + w / 2, y: yy, text: `${meta.name}: ${format(p.value)}`, row: r.label })} onPointerLeave=${() => setHover(null)} onFocus=${() => setHover({ id, x: gx + w / 2, y: yy, text: `${meta.name}: ${format(p.value)}`, row: r.label })} onBlur=${() => setHover(null)} style=${{ outline: 'none' }}>
                <path d=${d} fill=${meta.color} opacity=${!hover || hover.id === id ? 1 : 0.6} />
                ${w > 52 && html`<text x=${gx + 6} y=${yy + barH / 2 + 4} font-size="11" font-weight="600" fill=${meta.dark ? '#0b0b0b' : '#fff'} style=${{ pointerEvents: 'none', fontVariantNumeric: 'tabular-nums' }}>${format(p.value)}</text>`}
              </g>`;
            })}
            <text class="bar-label" x=${x0 + 6} y=${i * height + height / 2 + 4}>${format(totals[i])}</text>
          </g>`;
        })}
      </svg>
      ${hover && html`<div class="tt" style=${{ left: `${Math.max(90, Math.min(W - 90, hover.x))}px`, top: `${hover.y - 6}px` }}>${hover.row}<br /><b>${hover.text}</b></div>`}
    </div>
  </div>`;
}

/** Thin split of one whole, read beside its figures. */
export function SegBar({ parts }) {
  const total = parts.reduce((a, p) => a + Math.max(0, p.value || 0), 0) || 1;
  return html`<div class="segbar" role="img" aria-label=${parts.map((p) => `${p.name} ${Math.round(((p.value || 0) / total) * 100)}%`).join(', ')}>
    ${parts.filter((p) => p.value > 0).map((p) => html`<i style=${{ width: `${(p.value / total) * 100}%`, background: p.color }} title=${`${p.name}: ${p.text || p.value}`}></i>`)}
  </div>`;
}

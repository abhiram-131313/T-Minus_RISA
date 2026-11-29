// ruler.js — the season ruler: the countdown and the date every number on screen is "as of".
import { html, useState, useEffect, useRef, useApp, fmtShort, fmtDate } from './kit.js';
import { addDays, ts, DAY, cutoffMs } from '../engine.js';

export function SeasonRuler() {
  const { state, snap, asOf, setAsOf } = useApp();
  const ev = snap.event;
  const start = ev.history_start; const end = ev.history_end;
  const [playing, setPlaying] = useState(false);
  const [w, setW] = useState(600);
  const box = useRef(null);
  useEffect(() => {
    const el = box.current; if (!el) return undefined;
    const set = () => setW(Math.max(200, el.getBoundingClientRect().width));
    set();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(set); ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!start || !end) return html`<div class="ruler"><div class="tminus"><b>—</b><span>No season dates in the event table</span></div></div>`;
  const nDays = Math.round((ts(end) - ts(start)) / DAY) + 1;
  const latestIdx = nDays; // one extra stop to the right of the last day
  const idx = asOf === 'latest' ? latestIdx : Math.max(0, Math.min(nDays - 1, Math.round((ts(asOf) - ts(start)) / DAY)));
  const dateAt = (i) => addDays(start, i);
  const setIdx = (i) => setAsOf(i >= latestIdx ? 'latest' : dateAt(i));

  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => {
      const cur = asOfRef.current;
      const i = cur === 'latest' ? latestIdx : Math.round((ts(cur) - ts(start)) / DAY);
      if (i >= latestIdx - 1) { setAsOf('latest'); setPlaying(false); } else setAsOf(dateAt(i + 1));
    }, 140);
    return () => clearInterval(id);
  }, [playing]);
  const asOfRef = useRef(asOf); asOfRef.current = asOf;

  const pad = 10;
  const x = (i) => pad + (i / latestIdx) * (w - 2 * pad);
  const d = snap.days_to_event;
  const big = d == null ? '—' : d > 0 ? `T–${d}` : d === 0 ? 'T–0' : `T+${-d}`;
  const sub = d == null ? '' : d > 0 ? (d === 1 ? 'day to the fest' : 'days to the fest') : d === 0 ? 'fest day' : (d === -1 ? 'day after the fest' : 'days after the fest');
  const evStart = ev.starts_ms != null ? Math.round((ev.starts_ms - ts(start)) / DAY - 0.5) : null;
  const evEnd = ev.ends_ms != null ? Math.round((ev.ends_ms - ts(start)) / DAY - 0.5) : evStart;
  const targets = (state.tables.targets || []).map((t) => ({ i: Math.floor((ts(t.effective_at) - ts(start)) / DAY), t })).filter((m) => m.i > 0 && m.i < nDays && ts(m.t.effective_at) <= cutoffMs(asOf));
  const weeks = []; for (let i = 0; i < nDays; i += 7) weeks.push(i);
  const labelEvery = w < 520 ? 28 : 14;
  const yLine = 30;

  return html`<div class="ruler" role="region" aria-label="Season date">
    <div class="tminus"><b class="num" data-testid="tminus">${big}</b><span>${sub}</span></div>
    <div class="track" ref=${box}>
      <svg aria-hidden="true">
        ${evStart != null && html`<g><rect x=${x(evStart)} y=${yLine - 12} width=${Math.max(4, x(evEnd + 1) - x(evStart))} height="24" rx="3" fill="var(--accent-wash)" /><text class="axis-text" x=${(x(evStart) + x(evEnd + 1)) / 2} y=${yLine - 16} text-anchor="middle" style=${{ fontWeight: 600 }}>Fest</text></g>`}
        <line x1=${x(0)} x2=${x(latestIdx)} y1=${yLine} y2=${yLine} stroke="var(--line-strong)" stroke-width="4" stroke-linecap="round" />
        <line x1=${x(0)} x2=${x(idx)} y1=${yLine} y2=${yLine} stroke="var(--accent)" stroke-width="4" stroke-linecap="round" />
        ${weeks.map((i) => html`<g><line x1=${x(i)} x2=${x(i)} y1=${yLine + 5} y2=${yLine + 10} stroke="var(--ink-3)" stroke-width="1" />
          ${i % labelEvery === 0 && x(i) < x(latestIdx) - 78 && html`<text class="axis-text" x=${x(i)} y=${yLine + 22} text-anchor=${i === 0 ? 'start' : 'middle'}>${fmtShort(dateAt(i))}</text>`}</g>`)}
        ${targets.map((m) => html`<g><path d=${`M${x(m.i)},${yLine - 4} v-12 h9 l-3,3.5 3,3.5 h-9`} fill="var(--ink)" stroke="var(--ink)" stroke-width="1" stroke-linejoin="round" /><title>${`Targets changed on ${fmtDate(m.t.effective_at)}: ${m.t.target_version}`}</title></g>`)}
        <text class="axis-text" x=${x(latestIdx)} y=${yLine + 22} text-anchor="end" style=${{ fontWeight: asOf === 'latest' ? 700 : 400 }}>Latest</text>
        <circle cx=${x(idx)} cy=${yLine} r="8" fill="var(--accent)" stroke="var(--surface)" stroke-width="3" />
      </svg>
      <input type="range" min="0" max=${latestIdx} step="1" value=${idx} aria-label="As-of date. Drag or use arrow keys; the last stop is Latest."
        aria-valuetext=${asOf === 'latest' ? 'Latest, all records' : fmtDate(asOf)} onInput=${(e) => { setPlaying(false); setIdx(Number(e.target.value)); }} />
      <span class="focusring"></span>
    </div>
    <div class="ruler-side">
      <div class="asof-label" data-testid="asof-label">${asOf === 'latest' ? `Showing all records (data to ${fmtDate(snap.horizon_date)})` : `As of ${fmtDate(asOf)}, end of day IST`}</div>
      <div class="row">
        <input class="input sm" type="date" min=${start} max=${end} value=${asOf === 'latest' ? '' : asOf} aria-label="Pick an as-of date" onChange=${(e) => { setPlaying(false); setAsOf(e.target.value || 'latest'); }} />
        <button class="btn sm" onClick=${() => { if (!playing && idx >= latestIdx - 1) setAsOf(start); setPlaying(!playing); }} aria-pressed=${playing}>${playing ? 'Pause' : 'Replay season'}</button>
        <button class="btn sm" disabled=${asOf === 'latest'} onClick=${() => { setPlaying(false); setAsOf('latest'); }}>Latest</button>
      </div>
    </div>
  </div>`;
}

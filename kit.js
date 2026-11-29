// kit.js — shared UI pieces: status marks, provenance marks, meters, dialogs, formatting.
import { h, createContext } from 'preact';
import { useState, useEffect, useMemo, useRef, useCallback, useContext } from 'preact/hooks';
import htm from 'htm';
import { inr, pct, istDate } from '../engine.js';

export const html = htm.bind(h);
export { useState, useEffect, useMemo, useRef, useCallback, useContext };
export { inr, pct };

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

export const fmtDate = (v) => {
  if (!v) return '—';
  const d = String(v).slice(0, 10);
  const [y, m, day] = d.split('-').map(Number);
  if (!y) return String(v);
  return `${day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
};
export const fmtShort = (v) => { const s = fmtDate(v); return s === '—' ? s : s.slice(0, s.lastIndexOf(' ')); };
export const num = (n, d = 0) => (n == null || Number.isNaN(n) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }));
export const today = () => istDate(Date.now());
export const titleCase = (s) => String(s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const STATUS_WORD = { scale: 'Scale', scale_test: 'Promising, unproven', change: 'Change', stop: 'Stop', insufficient: 'Not enough data', hold: 'Hold' };
function StatusIcon({ kind }) {
  const s = 11;
  if (kind === 'scale') return html`<svg width=${s} height=${s} viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5 11 10.5H1Z" fill="var(--good)" /></svg>`;
  if (kind === 'scale_test') return html`<svg width=${s} height=${s} viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.2 10.3 10H1.7Z" fill="none" stroke="var(--good)" stroke-width="1.6" /></svg>`;
  if (kind === 'change') return html`<svg width=${s} height=${s} viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1 11 6 6 11 1 6Z" fill="var(--serious)" /></svg>`;
  if (kind === 'stop') return html`<svg width=${s} height=${s} viewBox="0 0 12 12" aria-hidden="true"><rect x="1.5" y="1.5" width="9" height="9" rx="1.5" fill="var(--critical)" /></svg>`;
  return html`<svg width=${s} height=${s} viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4" fill="none" stroke="var(--ink-3)" stroke-width="1.6" /></svg>`;
}
export function Status({ kind, label }) {
  const k = kind || 'insufficient';
  return html`<span class=${`status ${k}`}><${StatusIcon} kind=${k} />${label || STATUS_WORD[k] || titleCase(k)}</span>`;
}
export const statusWord = (k) => STATUS_WORD[k] || titleCase(k);

/** Where a number comes from: the dataset, the team's own entries, or an assumption. */
export function Prov({ kind, text }) {
  const word = { source: 'From the dataset', app: 'Entered in the app', assume: 'Assumption' }[kind];
  return html`<span class=${`prov p-${kind}`} title=${word}><i></i>${text === '' ? '' : (text || word)}</span>`;
}

export function Meter({ value, max, tick, thin, title, goal, color }) {
  const m = max > 0 ? max : 1;
  const w = Math.max(0, Math.min(1, (value || 0) / m));
  const met = goal && max > 0 && value >= max;
  return html`<div class=${`meter ${thin ? 'thin' : ''} ${met ? 'over' : ''}`} role="img" aria-label=${title || `${value} of ${max}`} title=${title || `${value} of ${max}`}>
    <i style=${{ width: `${w * 100}%`, ...(color && !met ? { background: color } : {}) }}></i>
    ${tick != null && html`<span class="tick" style=${{ left: `calc(${Math.min(1, tick / m) * 100}% - 1px)` }}></span>`}
  </div>`;
}

export function InlineBar({ value, text, n, max = 1, color }) {
  const w = value == null ? 0 : Math.max(0, Math.min(1, value / max));
  return html`<div class="inlinebar" title=${n != null ? `n = ${n}` : ''}>
    <span class="num right">${text}</span>
    <div class="track2"><div class="bar" style=${{ width: `${w * 100}%`, background: color || 'var(--series-1)' }}></div></div>
  </div>`;
}

export function Modal({ title, sub, onClose, children, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const first = el && el.querySelector('input, select, textarea, button');
    if (first) first.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return html`<div class="scrim" onMouseDown=${(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div class="modal" ref=${ref} role="dialog" aria-modal="true" aria-label=${title} style=${wide ? { width: 'min(760px, 100%)' } : null}>
      <h2>${title}</h2>
      ${sub && html`<p class="muted" style=${{ marginBottom: '14px' }}>${sub}</p>`}
      ${children}
    </div>
  </div>`;
}

export function Field({ label, children, hint }) {
  return html`<label class="field"><span>${label}</span>${children}${hint && html`<span class="faint" style=${{ fontWeight: 400 }}>${hint}</span>`}</label>`;
}

export function OwnerSelect({ value, onChange, team, cls = 'select', allowBlank = true }) {
  return html`<select class=${cls} value=${value || ''} onChange=${(e) => onChange(e.target.value || null)} aria-label="Owner">
    ${allowBlank && html`<option value="">Unassigned</option>`}
    ${team.map((t) => html`<option value=${t.owner_id}>${t.owner_name}</option>`)}
  </select>`;
}

export function Caret({ open }) {
  return html`<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" style=${{ transform: open ? 'rotate(90deg)' : 'none' }}><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>`;
}

/** Number input that commits on blur or Enter, so typing does not re-run analytics on every key. */
export function NumInput({ value, onCommit, cls = 'input sm num', step, min, max, width = 84, placeholder, label }) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  const commit = () => {
    if (v === '' || v == null) { if (value != null && value !== '') onCommit(null); return; }
    const n = Number(v);
    if (!Number.isNaN(n) && n !== value) onCommit(n);
  };
  return html`<input class=${cls} type="number" style=${{ width: `${width}px` }} value=${v} step=${step} min=${min} max=${max} placeholder=${placeholder} aria-label=${label}
    onInput=${(e) => setV(e.target.value)} onBlur=${commit} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} />`;
}

export function TextInput({ value, onCommit, cls = 'input sm', placeholder, label, width }) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  return html`<input class=${cls} style=${width ? { width: `${width}px` } : null} value=${v} placeholder=${placeholder} aria-label=${label}
    onInput=${(e) => setV(e.target.value)} onBlur=${() => { if (v !== (value ?? '')) onCommit(v); }} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} />`;
}

export function Empty({ children }) {
  return html`<div class="note" style=${{ textAlign: 'center', padding: '18px' }}>${children}</div>`;
}

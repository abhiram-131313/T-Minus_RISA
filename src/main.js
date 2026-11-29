// main.js — the shell: top bar, season ruler, pages, copilot. All screens read one snapshot
// computed for the date on the ruler, so they cannot disagree with each other.
import { render, Component } from 'preact';
import { html, useState, useEffect, useMemo, useCallback, AppCtx, fmtDate } from './ui/kit.js';
import { createStore } from './store.js';
import { snapshot, projection, timeline, addDays } from './engine.js';
import { detectProvider } from './ai/agent.js';
import { SeasonRuler } from './ui/ruler.js';
import { Overview } from './ui/overview.js';
import { Campaigns } from './ui/campaigns.js';
import { Pipeline } from './ui/pipeline.js';
import { Plan } from './ui/plan.js';
import { Work } from './ui/work.js';
import { Data } from './ui/data.js';
import { Copilot } from './ui/copilot.js';

const ROUTES = [['overview', 'Overview', Overview], ['campaigns', 'Campaigns', Campaigns], ['pipeline', 'Pipeline', Pipeline], ['plan', 'Plan', Plan], ['work', 'Work', Work], ['data', 'Data', Data]];
const routeFromHash = () => { const h = (globalThis.location.hash || '').replace('#', ''); return ROUTES.some((r) => r[0] === h) ? h : 'overview'; };

class Boundary extends Component {
  constructor() { super(); this.state = { error: null }; }
  componentDidCatch(error) { this.setState({ error }); }
  render(props, state) {
    if (state.error) return html`<div class="page"><p class="note warn">This screen hit an error: ${String(state.error.message || state.error)}. Your data is safe. Switch tabs, or reset the workspace from Data if it persists.</p></div>`;
    return props.children;
  }
}

function App({ store }) {
  const [, force] = useState(0);
  useEffect(() => store.subscribe(() => force((x) => x + 1)), []);
  const state = store.state;
  const version = store.version;
  const asOf = state.app.settings.asOf || 'latest';
  const [route, setRoute] = useState(routeFromHash());
  const [tabs, setTabs] = useState({});
  const [toastMsg, setToastMsg] = useState(null);
  const [copilotOpen, setCopilotOpen] = useState(() => (globalThis.innerWidth || 1400) >= 1180 && state.app.settings.copilotOpen !== false);
  const [pendingAsk, setPendingAsk] = useState(null);
  const [provider, setProvider] = useState({ kind: 'none', ready: false, checking: true });

  useEffect(() => { const on = () => setRoute(routeFromHash()); globalThis.addEventListener('hashchange', on); return () => globalThis.removeEventListener('hashchange', on); }, []);
  const refreshProvider = useCallback(async () => { const p = await detectProvider(); setProvider(p); return p; }, []);
  useEffect(() => { refreshProvider(); }, []);

  const snap = useMemo(() => snapshot(state.tables, state.app, asOf, { withRows: true }), [version, asOf]);
  const proj = useMemo(() => projection(state.tables, state.app, asOf, snap), [snap]);
  const tl = useMemo(() => {
    const ev = snap.event; if (!ev.history_start || !ev.history_end) return [];
    const latest = snapshot(state.tables, state.app, 'latest').horizon_date;
    const cap = addDays(ev.history_end, 60);
    const end = latest > ev.history_end ? (latest < cap ? latest : cap) : ev.history_end;
    return timeline(state.tables, state.app, ev.history_start, end);
  }, [version]);

  const toast = useCallback((m) => { setToastMsg(m); clearTimeout(toast.t); toast.t = setTimeout(() => setToastMsg(null), 2600); }, []);
  const go = useCallback((r, tab) => { if (tab) setTabs((t) => ({ ...t, [r]: tab })); if (globalThis.location.hash !== `#${r}`) globalThis.location.hash = r; setRoute(r); }, []);
  const setAsOf = useCallback((v) => store.setSetting('asOf', v || 'latest'), []);
  const openCopilot = (open) => { setCopilotOpen(open); store.setSetting('copilotOpen', open); };
  const askCopilot = useCallback((q) => { setCopilotOpen(true); setPendingAsk(q); }, []);

  const ctx = { store, state, version, asOf, setAsOf, snap, proj, tl, route, go, toast, askCopilot, pendingAsk, clearPendingAsk: () => setPendingAsk(null), provider, refreshProvider,
    tab: tabs[route], setTab: (t) => setTabs({ ...tabs, [route]: t }), closeCopilot: () => openCopilot(false) };
  const Page = (ROUTES.find((r) => r[0] === route) || ROUTES[0])[2];
  const saved = store.saveError ? store.saveError : !store.canPersist ? 'Changes last until this tab closes' : store.lastSaved ? `Saved in this browser ${new Date(store.lastSaved).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Changes save in this browser';

  return html`<${AppCtx.Provider} value=${ctx}>
    <div class="app">
      <div class="topbar">
        <div class="brand">T-Minus<small>${snap.event.name} sponsorship</small></div>
        <nav class="nav" aria-label="Sections">${ROUTES.map(([k, label]) => html`<a href=${`#${k}`} aria-current=${route === k ? 'page' : null} onClick=${(e) => { e.preventDefault(); go(k); }}>${label}</a>`)}</nav>
        <span class="grow"></span>
        <span class="save" data-testid="save-state" title=${store.saveError || ''}>${saved}</span>
        <button class="btn" aria-pressed=${copilotOpen} onClick=${() => openCopilot(!copilotOpen)} data-testid="copilot-toggle">Copilot</button>
      </div>
      <${SeasonRuler} />
      <div class="body">
        <${Boundary} key=${route}><${Page} /><//>
        ${copilotOpen && html`<${Copilot} />`}
      </div>
    </div>
    ${toastMsg && html`<div class="toast" role="status">${toastMsg}</div>`}
  <//>`;
}

const store = createStore();
globalThis.__tminus = { store }; // handy for inspection from the browser console
render(html`<${App} store=${store} />`, document.getElementById('root'));

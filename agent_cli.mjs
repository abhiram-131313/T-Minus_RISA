// Command-line harness for the copilot's tools and prompt, used to test them without a browser.
//   node tests/agent_cli.mjs prompt                      print the standing instructions
//   node tests/agent_cli.mjs context [as_of]             print the snapshot sent with a question
//   node tests/agent_cli.mjs tool <name> '<json args>'   run one tool and print its result
// Add --changed to apply a fixed set of edits first (a confirmed deal, a receipt, some spend).
import { createStore } from '../src/store.js';
import { buildTools, overviewPayload, campaignsPayload, workspaceNotes } from '../src/ai/tools.js';
import { buildSystemPrompt, turnContext } from '../src/ai/prompt.js';
import { snapshot } from '../src/engine.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = new Set(process.argv.slice(2).filter((a) => a.startsWith('--')));
const asOfFlag = [...flags].find((f) => f.startsWith('--asof='));
const selected = asOfFlag ? asOfFlag.split('=')[1] : 'latest';
const store = createStore({ persist: false });
if (flags.has('--changed')) {
  store.moveOpportunity({ opportunity_id: 'O053', stage: 'partner_confirmed', confirmed_value_inr: 90000, effective_at: '2025-04-05T12:00:00+05:30' });
  store.addPayment({ opportunity_id: 'O003', kind: 'receipt', amount_inr: 120000, date: '2025-03-01', note: 'NEFT' });
  store.addPayment({ opportunity_id: 'O001', kind: 'invoice', amount_inr: 200000, date: '2025-03-08' });
  store.setCampaignPlan('SC03', { spend_to_date_inr: 12000, budget_planned_inr: 15000 });
  store.setTarget({ qualified_brands_goal: 55, confirmed_partnerships_goal: 30, target_version: 'Stretch plan', effective_at: '2025-04-01T09:00:00+05:30' });
}
const proposals = [];
const tools = buildTools({ store, asOf: () => selected, addProposal: (p) => proposals.push(p) });
const [cmd, a, b] = args;
if (cmd === 'prompt') console.log(await buildSystemPrompt(store));
else if (cmd === 'context') {
  const s = snapshot(store.state.tables, store.state.app, a || selected);
  console.log(turnContext(overviewPayload(store.state, a || selected), campaignsPayload(store.state, a || selected), workspaceNotes(store, a || selected), s.as_of_label));
} else if (cmd === 'tool') {
  const tool = tools.find((t) => t.name === a);
  if (!tool) { console.log(JSON.stringify({ error: `Unknown tool ${a}. Tools: ${tools.map((t) => t.name).join(', ')}` })); process.exit(0); }
  let parsed = {}; try { parsed = b ? JSON.parse(b) : {}; } catch (e) { console.log(JSON.stringify({ error: `Arguments are not valid JSON: ${e.message}` })); process.exit(0); }
  const out = await tool.execute(parsed);
  console.log(JSON.stringify(out, null, 1));
  if (proposals.length) console.log('\n[card shown to user, NOT saved]', JSON.stringify(proposals, null, 1));
} else if (cmd === 'tools') console.log(JSON.stringify(tools.map(({ name, description, parameters }) => ({ name, description, parameters })), null, 1));
else console.log('usage: prompt | context [as_of] | tools | tool <name> <json>   [--changed] [--asof=YYYY-MM-DD]');

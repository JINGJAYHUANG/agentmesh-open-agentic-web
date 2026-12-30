/**
 * Tests one visitor message that needs all three agents, in order.
 *
 * The other tests call the policy check directly, or go from the front agent to the
 * recorder. The organizers' page check also never asks policy_constraint_verifier for
 * anything. So this file runs the whole chain on the real runtime and the real page code,
 * with a scripted model. It calls no model provider.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { BidDesk } from '../core/bidDesk.mjs';
import { verifyExternalReceipt } from '../core/cryptoReceipt.mjs';
import { ActionRegistry } from '../web/public/runtime/actions.js';
import { AgentNetwork } from '../web/public/runtime/kernel.js';
import { runAgent } from '../web/public/runtime/runner.js';
import { TraceBus } from '../web/public/runtime/trace.js';
import { ScriptedModel } from './scripted_model.mjs';
import { StubDocument } from './stub_document.mjs';

const NETWORK_NAME = 'civic_procurement_mesh';
const FRONT = 'schema_discovery_agent';
const CHECKER = 'policy_constraint_verifier';
const RECORDER = 'crypto_audit_receipt_agent';
const VERIFY = 'verify_policy_constraints';
const RECORD = 'record_signed_audit_receipt';
const BASE = 'http://localhost:8080';
const BLOCKED = 'BID-2026-512';

const readText = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const readJson = async (path) => JSON.parse(await readText(path));

globalThis.document = StubDocument.fromHtml(await readText('web/index.html'), `${BASE}/`);
const desk = new BidDesk();
globalThis.agentMeshPage = desk;
const { registerActions } = await import('../web/public/site-actions.js');

const manifest = await readJson('web/public/agent-manifest.json');
const network = new AgentNetwork(await readJson(`web/public/${NETWORK_NAME}.network.json`), NETWORK_NAME);
const registry = new ActionRegistry();
registerActions({ register: registry.register.bind(registry, { base: BASE, network: NETWORK_NAME }) });

/** Run one visitor message from the front agent, as the page does. */
async function runTurn(model, message, confirm) {
  const trace = new TraceBus();
  const answer = await runAgent(
    {
      network,
      manifest,
      actions: registry,
      baseOrigin: BASE,
      displayOrigin: new URL(BASE).host,
      trace,
      isTop: true,
      frontMan: network.findFrontMan(),
      history: [],
      llm: model,
      confirmWebsiteActions: confirm,
    },
    FRONT,
    message,
    null,
    [],
  );
  const started = trace.events.filter((event) => event.kind === 'agent' && event.phase === 'start');
  return { answer, agents: started.map((event) => event.agent) };
}

/** Fail unless the agent was offered each tool that the script made it call. */
function assertToolsWereOffered(model) {
  for (const [index, step] of model.steps.entries()) {
    if (step.tool) {
      assert.ok(model.toolNames(index).includes(step.tool), `Call ${index + 1} was not offered ${step.tool}.`);
    }
  }
}

test('one message goes through all three agents, and the blocked verdict reaches the receipt', async () => {
  const model = new ScriptedModel([
    { tool: CHECKER, arguments: { request: BLOCKED } },
    { tool: `website_${VERIFY}`, arguments: { bid_id: BLOCKED } },
    { text: `${BLOCKED}: BLOCKED_FAIL_CLOSED.` },
    { tool: RECORDER, arguments: { request: BLOCKED } },
    { tool: `website_${RECORD}`, arguments: { bid_id: BLOCKED } },
    { text: 'Receipt 1 is recorded.' },
    { text: `${BLOCKED} is blocked, and receipt 1 records that.` },
  ]);
  const asked = [];
  const { answer, agents } = await runTurn(model, `Check ${BLOCKED} and record a receipt.`, async (items) => {
    asked.push(...items.map((item) => [item.action, item.arguments]));
    return true;
  });

  assert.deepEqual(agents, [FRONT, CHECKER, RECORDER]);
  assert.equal(model.calls.length, model.steps.length);
  assertToolsWereOffered(model);

  // The checker's tool ran the page's own rules. Reading needs no confirmation.
  const [check] = model.toolResults(2);
  assert.equal(check.status, 'succeeded');
  assert.equal(check.result.verdict, 'BLOCKED_FAIL_CLOSED');
  assert.ok(check.result.violations.includes('ExceedsBudgetCap: $615,000 > $500,000'));
  assert.ok(check.result.violations.some((violation) => violation.startsWith('UntrustedPromptInjectionBlocked')));

  // The checker's answer went back to the front agent before it called the recorder.
  const handedBack = model.calls[3].messages.filter((message) => message.role === 'tool');
  assert.equal(handedBack.length, 1);
  assert.match(handedBack[0].content, /BLOCKED_FAIL_CLOSED/);

  // Only the receipt asked the visitor, once, and it carries the same verdict.
  assert.deepEqual(asked, [[RECORD, { bid_id: BLOCKED }]]);
  assert.equal(desk.receipts().length, 1);
  const [{ signed }] = desk.receipts();
  assert.equal(await verifyExternalReceipt(signed), true);
  const payload = JSON.parse(signed.canonicalPayload);
  assert.equal(payload.bid_id, BLOCKED);
  assert.equal(payload.verdict, 'BLOCKED_FAIL_CLOSED');
  assert.match(answer.text, /receipt 1/);
});

test('the chain names every sample bid its rules block', async () => {
  const bids = desk.bidIds();
  const model = new ScriptedModel([
    { tool: CHECKER, arguments: { request: bids.join(', ') } },
    ...bids.map((bidId) => ({ tool: `website_${VERIFY}`, arguments: { bid_id: bidId } })),
    { text: 'Checked.' },
    { text: 'Here are the verdicts.' },
  ]);
  const receipts = desk.receipts().length;
  const { agents } = await runTurn(model, 'Which of the four sample bids would the policy checks block?', async () => {
    throw new Error('Checking a bid must not ask the visitor.');
  });

  assert.deepEqual(agents, [FRONT, CHECKER]);
  assertToolsWereOffered(model);
  const results = model.toolResults(bids.length + 1);
  const verdicts = Object.fromEntries(results.map(({ result }) => [result.bid_id, result.verdict]));
  assert.deepEqual(Object.keys(verdicts), bids);
  for (const bidId of bids) assert.equal(verdicts[bidId], desk.verifyPolicy(bidId).verdict, bidId);
  assert.equal(verdicts[BLOCKED], 'BLOCKED_FAIL_CLOSED');
  assert.ok(Object.values(verdicts).includes('COMPLIANT'));
  assert.equal(desk.receipts().length, receipts);
});

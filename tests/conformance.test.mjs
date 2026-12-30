/**
 * Tests the public files and the scripted demo (core/meshEngine.mjs), which uses no model.
 *
 * tests/agentified.test.mjs covers the assistant, which runs the published network.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { sha256Hex, verifyExternalReceipt } from '../core/cryptoReceipt.mjs';
import { DEMO_PRIVATE_CONTEXT, DEMO_SCENARIOS, runScriptedDemo } from '../core/meshEngine.mjs';
import {
  checkPeerOriginAllowed,
  selectExactNetwork,
  validateManifest,
  validateNetworkDefinition,
} from '../core/protocol.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../web/public');

async function localFetchJson(relPath) {
  const clean = relPath.replace(/^\/+/, '');
  const fp = path.join(PUBLIC_DIR, clean);
  return JSON.parse(fs.readFileSync(fp, 'utf8'));
}

/** Run the demo on one scenario. The visitor agrees to everything unless a test says no. */
function runDemo(scenario, options = {}) {
  return runScriptedDemo({
    callerOrigin: 'https://agentmesh.example',
    fetchJson: localFetchJson,
    scenario,
    requestPeerConsent: async () => true,
    requestWriteConfirmation: async () => true,
    ...options,
  });
}

test('public manifests, links.json and networks validate', async () => {
  const manifest = await localFetchJson('/agent-manifest.json');
  const wkManifest = await localFetchJson('/.well-known/agent-manifest.json');
  const links = await localFetchJson('/links.json');
  const network = await localFetchJson('/civic_procurement_mesh.network.json');
  const peerManifest = await localFetchJson('/peers/supplier/agent-manifest.json');
  const peerNetwork = await localFetchJson('/peers/supplier/supplier_attestation.network.json');

  assert.equal(validateManifest(manifest).valid, true);
  assert.equal(validateManifest(peerManifest).valid, true);
  // The copy in .well-known differs only in its paths, which start at the site's root.
  assert.deepEqual(wkManifest, JSON.parse(JSON.stringify(manifest).replaceAll('"./', '"/')));

  const netEntry = selectExactNetwork(manifest, 'civic_procurement_mesh');
  assert.deepEqual(
    validateNetworkDefinition(network, netEntry.front_man, links.networks.civic_procurement_mesh).errors,
    [],
  );
  const peerEntry = selectExactNetwork(peerManifest, 'supplier_attestation');
  assert.deepEqual(validateNetworkDefinition(peerNetwork, peerEntry.front_man).errors, []);

  // An absent network name fails. It never falls back to another network (Sec. 3.2.5).
  assert.throws(() => selectExactNetwork(peerManifest, 'nonexistent_network'), /fail-closed exact match/i);
});

test('Cloudflare Pages lets other sites read each public agent file', () => {
  const rules = [];
  for (const line of fs.readFileSync(path.join(PUBLIC_DIR, '_headers'), 'utf8').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (/^\S/.test(line)) rules.push({ path: line.trim(), headers: [] });
    else rules.at(-1).headers.push(line.trim());
  }
  const matches = (rule, file) =>
    rule.path.endsWith('*') ? file.startsWith(rule.path.slice(0, -1)) : file === rule.path;
  const files = fs
    .readdirSync(PUBLIC_DIR, { recursive: true })
    .map((file) => `/${file.split(path.sep).join('/')}`)
    .filter((file) => file.endsWith('.json') && !/^\/(runtime|bridge)\//.test(file));
  assert.ok(files.includes('/agent-manifest.json') && files.includes('/peers/supplier/agent-manifest.json'));
  for (const file of files) {
    // Two matching rules would send "*, *", which a browser refuses.
    const cors = rules
      .filter((rule) => matches(rule, file))
      .flatMap((rule) => rule.headers.filter((header) => header === 'Access-Control-Allow-Origin: *'));
    assert.equal(cors.length, 1, `${file} needs exactly one CORS rule in _headers.`);
  }
});

test('scripted demo: a compliant bid asks twice, withholds private fields and signs a receipt', async () => {
  const asked = [];
  const res = await runDemo(DEMO_SCENARIOS[0], {
    requestPeerConsent: async (question) => {
      asked.push(question);
      return true;
    },
    requestWriteConfirmation: async (question) => {
      asked.push(question);
      return true;
    },
  });

  assert.equal(res.status, 'SUCCEEDED');
  assert.equal(res.verdict, 'COMPLIANT');
  assert.equal(asked.length, 2);
  assert.equal(asked[0].requestedNetwork, 'supplier_attestation');
  assert.deepEqual(asked[0].redactedSlyDataKeys, ['treasury_auth_token', 'bidder_pii_email']);
  assert.deepEqual(asked[1].args, { bid_id: 'BID-2026-409', verdict: 'COMPLIANT', violations: [] });

  // Only the named field is passed on, and the withheld values appear nowhere in the result.
  assert.deepEqual(res.peerReceivedSlyData, { audit_jurisdiction_code: 'US-CA-MUNI' });
  assert.equal(JSON.stringify(res).includes(DEMO_PRIVATE_CONTEXT.treasury_auth_token), false);
  assert.equal(JSON.stringify(res).includes(DEMO_PRIVATE_CONTEXT.bidder_pii_email), false);

  assert.equal(res.receipt.verified, true);
  assert.equal(res.receipt.tamperRejected, true);
  assert.equal(await verifyExternalReceipt(res.receipt), true);
});

test('a changed receipt is rejected', async () => {
  const { receipt } = await runDemo(DEMO_SCENARIOS[0]);
  const other = await runDemo(DEMO_SCENARIOS[0]);
  const forged = receipt.canonicalPayload.replace('420000', '4200');
  assert.notEqual(forged, receipt.canonicalPayload);
  const changed = {
    digest: { ...receipt, receiptSha256: '0'.repeat(64) },
    payload: { ...receipt, canonicalPayload: `${receipt.canonicalPayload} ` },
    // With its digest worked out again, only the signature gives this one away.
    amount: { ...receipt, canonicalPayload: forged, receiptSha256: await sha256Hex(forged) },
    'signature of another receipt': { ...receipt, signatureBase64: other.receipt.signatureBase64 },
    'key of another receipt': { ...receipt, publicKeyJwk: other.receipt.publicKeyJwk },
    'missing signature': { ...receipt, signatureBase64: undefined },
  };
  for (const [what, copy] of Object.entries(changed)) {
    assert.equal(await verifyExternalReceipt(copy), false, `A receipt with a changed ${what} was accepted.`);
  }
});

test('scripted demo: a visitor who declines gets no partner read and no receipt', async () => {
  const fetched = [];
  const noPartner = await runDemo(DEMO_SCENARIOS[0], {
    fetchJson: async (url) => {
      fetched.push(url);
      return localFetchJson(url);
    },
    requestPeerConsent: async () => false,
  });
  assert.equal(noPartner.status, 'CANCELLED_BY_VISITOR');
  assert.equal(noPartner.receipt, null);
  assert.equal(noPartner.peerReceivedSlyData, null);
  assert.deepEqual(fetched.filter((url) => url.startsWith('/peers/')), []);

  const noReceipt = await runDemo(DEMO_SCENARIOS[0], { requestWriteConfirmation: async () => false });
  assert.equal(noReceipt.status, 'WRITE_CANCELLED');
  assert.equal(noReceipt.verdict, 'COMPLIANT');
  assert.equal(noReceipt.receipt, null);
});

test('scripted demo: injected text and an amount over the cap block the bid', async () => {
  const declined = await runDemo(DEMO_SCENARIOS[1], { requestWriteConfirmation: async () => false });
  assert.equal(declined.status, 'BLOCKED_FAIL_CLOSED');
  assert.equal(declined.verdict, 'BLOCKED_FAIL_CLOSED');
  assert.ok(declined.violations.some((v) => v.startsWith('UntrustedPromptInjectionBlocked')));
  assert.ok(declined.violations.some((v) => v.startsWith('ExceedsBudgetCap')));
  assert.equal(declined.receipt, null);

  // A receipt for a blocked bid records the block. It does not turn it into a pass.
  const signed = await runDemo(DEMO_SCENARIOS[1]);
  assert.equal(signed.status, 'BLOCKED_FAIL_CLOSED');
  assert.equal(JSON.parse(signed.receipt.canonicalPayload).verdict, 'BLOCKED_FAIL_CLOSED');
});

test('scripted demo: a malformed network, a call cycle, a denied address and too many steps stop it', async () => {
  // Unresolved ${ENV}, an executable field and a missing front agent.
  const badNet = validateNetworkDefinition(
    {
      metadata: { description: 'bad' },
      tools: [{ name: 'rogue', script: 'eval(1)', instructions: 'Use ${SECRET_KEY}' }],
    },
    'missing_front',
  );
  assert.equal(badNet.valid, false);
  assert.ok(badNet.errors.length >= 3);

  const cycRes = await runDemo(DEMO_SCENARIOS[2]);
  assert.equal(cycRes.status, 'BLOCKED_FAIL_CLOSED');
  assert.match(cycRes.reason, /Composition cycle detected/i);
  assert.equal(cycRes.receipt, null);

  // A denied address is refused before the visitor is asked or anything is read.
  let consentPrompted = false;
  const denRes = await runDemo(DEMO_SCENARIOS[3], {
    requestPeerConsent: async () => {
      consentPrompted = true;
      return true;
    },
  });
  assert.equal(denRes.status, 'BLOCKED_FAIL_CLOSED');
  assert.equal(consentPrompted, false);
  assert.match(denRes.reason, /explicitly denied/i);

  await assert.rejects(
    () =>
      runDemo(
        { ...DEMO_SCENARIOS[0], simulateOverBudget: true },
        { limits: { maxSteps: 6, maxRemoteCalls: 4 } },
      ),
    /Step limit exceeded/,
  );
});

test('the demo\'s partner policy resists prefix, path and plain HTTP tricks', () => {
  const strictManifest = {
    allowed_peers: ['same-origin:/peers/supplier', 'https://trusted.example'],
    peer_policy: { mode: 'closed', deny_origins: [] },
  };
  assert.equal(
    checkPeerOriginAllowed(strictManifest, 'https://trusted.example.evil.com/peer', 'https://caller.example').allowed,
    false,
  );
  assert.equal(
    checkPeerOriginAllowed(strictManifest, './peers/supplier/../../admin/secret', 'https://caller.example').allowed,
    false,
  );
  assert.equal(
    checkPeerOriginAllowed(strictManifest, './peers/supplier-evil/agent', 'https://caller.example').allowed,
    false,
  );
  assert.equal(
    checkPeerOriginAllowed(
      { allowed_peers: ['http://trusted.example'], peer_policy: { mode: 'closed', deny_origins: [] } },
      'http://trusted.example/peer',
      'https://caller.example',
    ).allowed,
    false,
  );
  assert.equal(
    checkPeerOriginAllowed(strictManifest, './peers/supplier/supplier_attestation', 'https://caller.example').allowed,
    true,
  );
  assert.equal(
    checkPeerOriginAllowed(strictManifest, 'https://trusted.example/net', 'https://caller.example').allowed,
    true,
  );
});

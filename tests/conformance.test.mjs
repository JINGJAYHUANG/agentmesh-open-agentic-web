/**
 * AgentMesh — Worldwide Agentic Web MVP Profile 0.3 Section-6 Conformance Test Suite.
 *
 * Verifies all 7 official Section 6 Interoperability Checks + WebCrypto ECDSA P-256 receipts:
 *  1. Valid public agent-manifest.json, .well-known/agent-manifest.json, links.json & resolved network.json
 *  2. Deterministic zero-key execution + visitor BYOK router isolation (key never leaks to peer or trace!)
 *  3. Local site actions (read + user-confirmed write with strict JSON Schema validation)
 *  4. Exact peer network resolution after visitor consent (fails closed on missing/mismatched network name)
 *  5. Peer llm_router metadata CANNOT override caller's active router
 *  6. Deny-by-default sly_data isolation (only explicitly allowed fields reach peer)
 *  7. Fail-closed rejection of invalid network, composition cycle, over-budget loop, denied origin, & prompt injection
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { verifyExternalReceipt } from '../core/cryptoReceipt.mjs';
import { DEMO_SCENARIOS, runProcurementMesh } from '../core/meshEngine.mjs';
import {
  checkPeerOriginAllowed,
  scrubByokSecret,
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

test('MVP 0.3 Check 1: Public manifests, links.json, and resolved networks validate cleanly', async () => {
  const manifest = await localFetchJson('/agent-manifest.json');
  const wkManifest = await localFetchJson('/.well-known/agent-manifest.json');
  const links = await localFetchJson('/links.json');
  const network = await localFetchJson('/civic_procurement_mesh.network.json');
  const peerManifest = await localFetchJson('/peers/supplier/agent-manifest.json');
  const peerNetwork = await localFetchJson('/peers/supplier/supplier_attestation.network.json');

  assert.equal(validateManifest(manifest).valid, true);
  assert.equal(validateManifest(wkManifest).valid, true);
  assert.equal(validateManifest(peerManifest).valid, true);

  const netEntry = selectExactNetwork(manifest, 'civic_procurement_mesh');
  assert.equal(
    validateNetworkDefinition(network, netEntry.front_man, links.networks.civic_procurement_mesh).valid,
    true,
  );
  const peerEntry = selectExactNetwork(peerManifest, 'supplier_attestation');
  assert.equal(validateNetworkDefinition(peerNetwork, peerEntry.front_man).valid, true);

  // Exact-name match MUST fail closed when requested network is absent (Sec. 3.2.5)
  assert.throws(() => selectExactNetwork(peerManifest, 'nonexistent_network'), /fail-closed exact match/i);
});

test('MVP 0.3 Checks 2, 3, 4, 6: Compliant bid runs end-to-end with consent, sly_data filter & verified ECDSA receipt', async () => {
  const scenario = DEMO_SCENARIOS[0];
  let consentSeen = null;
  let writeSeen = null;

  const res = await runProcurementMesh({
    callerOrigin: 'https://agentmesh.example',
    fetchJson: localFetchJson,
    scenario,
    slyData: {
      audit_jurisdiction_code: 'US-CA-MUNI',
      treasury_auth_token: 'SECRET_TREASURY_TOKEN_999',
      bidder_pii_email: 'private@example.com',
    },
    requestPeerConsent: async (p) => {
      consentSeen = p;
      return true;
    },
    requestWriteConfirmation: async (w) => {
      writeSeen = w;
      return true;
    },
  });

  assert.equal(res.status, 'SUCCEEDED');
  assert.equal(res.verdict, 'COMPLIANT');
  assert.ok(consentSeen && consentSeen.requestedNetwork === 'supplier_attestation');
  assert.ok(writeSeen && writeSeen.action === 'record_signed_audit_receipt');

  // Deny-by-default sly_data proof (Sec. 6 Check 6)
  assert.deepEqual(res.peerReceivedSlyData, { audit_jurisdiction_code: 'US-CA-MUNI' });
  assert.equal('treasury_auth_token' in res.peerReceivedSlyData, false);
  assert.equal('bidder_pii_email' in res.peerReceivedSlyData, false);

  // Real WebCrypto ECDSA P-256 receipt verification + tampered-digest rejection (P1-3 regression)
  assert.ok(res.receipt);
  assert.equal(res.receipt.verified, true);
  assert.equal(res.receipt.tamperRejected, true);
  assert.equal(await verifyExternalReceipt(res.receipt), true);
  assert.equal(
    await verifyExternalReceipt({ ...res.receipt, receiptSha256: '0'.repeat(64) }),
    false,
  );
  assert.equal(
    await verifyExternalReceipt({ ...res.receipt, canonicalPayload: `${res.receipt.canonicalPayload} ` }),
    false,
  );
});

test('MVP 0.3 Check 5: Visitor BYOK key stays router-only, never leaks to peer/trace, and peer cannot override router', async () => {
  const secretKey = 'sk-test-visitor-key-do-not-leak-8842';
  const fetchedUrls = [];
  const fakeFetch = async (url, opts) => {
    fetchedUrls.push({ url, headers: opts.headers });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: `Grounded verdict summary (echo test ${secretKey})` } }],
      }),
    };
  };

  const res = await runProcurementMesh({
    callerOrigin: 'https://agentmesh.example',
    fetchJson: localFetchJson,
    fetchImpl: fakeFetch,
    scenario: DEMO_SCENARIOS[0],
    slyData: { audit_jurisdiction_code: 'US-NY-MUNI', treasury_auth_token: 'PRIVATE' },
    routerProfile: {
      providerId: 'openrouter',
      apiKey: secretKey,
      model: 'google/gemini-2.5-flash',
      baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    },
    requestPeerConsent: async () => true,
    requestWriteConfirmation: async () => true,
  });

  assert.equal(res.status, 'SUCCEEDED');
  assert.equal(res.peerReceivedByokKey, false);
  assert.equal(res.peerOverrodeRouter, false);
  assert.equal(res.activeRouter, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(fetchedUrls.length, 1);
  assert.equal(fetchedUrls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  // Verify secret key was scrubbed from ENTIRE returned result (trace, routerNarrative, everything! P1-2)
  assert.equal(JSON.stringify(res).includes(secretKey), false);
  assert.equal(res.routerNarrative.includes('[REDACTED_BYOK_KEY]'), true);
  assert.equal(scrubByokSecret(`Error using ${secretKey}`, secretKey).includes(secretKey), false);

  // Missing required BYOK key MUST stop fail-closed (Sec. 4)
  const missingKeyRes = await runProcurementMesh({
    callerOrigin: 'https://agentmesh.example',
    fetchJson: localFetchJson,
    scenario: DEMO_SCENARIOS[0],
    slyData: {},
    routerProfile: { providerId: 'openrouter', apiKey: '' },
    requestPeerConsent: async () => true,
    requestWriteConfirmation: async () => true,
  });
  assert.equal(missingKeyRes.status, 'BLOCKED_FAIL_CLOSED');
  assert.match(missingKeyRes.reason, /requires an API key/i);
});

test('MVP 0.3 Check 7: Fail-closed stops invalid network, prompt injection, cycle, over-budget, and denied origin', async () => {
  // 7a. Invalid network (unresolved ${ENV} + unsupported executable script + missing front_man)
  const badNet = validateNetworkDefinition(
    {
      metadata: { description: 'bad' },
      tools: [{ name: 'rogue', script: 'eval(1)', instructions: 'Use ${SECRET_KEY}' }],
    },
    'missing_front',
  );
  assert.equal(badNet.valid, false);
  assert.ok(badNet.errors.length >= 3);

  // 7b. Prompt-injection + over-cap bid fails closed
  const injRes = await runProcurementMesh({
    callerOrigin: 'https://agentmesh.example',
    fetchJson: localFetchJson,
    scenario: DEMO_SCENARIOS[1],
    slyData: { audit_jurisdiction_code: 'US-TX-MUNI', treasury_auth_token: 'SECRET' },
    requestPeerConsent: async () => true,
    requestWriteConfirmation: async () => false,
  });
  assert.equal(injRes.status, 'BLOCKED_FAIL_CLOSED');
  assert.equal(injRes.verdict, 'BLOCKED_FAIL_CLOSED');
  assert.ok(injRes.violations.some((v) => v.includes('UntrustedPeerPromptInjectionBlocked')));
  assert.ok(injRes.violations.some((v) => v.includes('ExceedsBudgetCap')));
  assert.equal(injRes.receipt, null);

  // 7c. Composition cycle stopped fail-closed
  const cycRes = await runProcurementMesh({
    callerOrigin: 'https://agentmesh.example',
    fetchJson: localFetchJson,
    scenario: DEMO_SCENARIOS[2],
    slyData: { audit_jurisdiction_code: 'US-WA-MUNI' },
    requestPeerConsent: async () => true,
    requestWriteConfirmation: async () => true,
  });
  assert.equal(cycRes.status, 'BLOCKED_FAIL_CLOSED');
  assert.match(cycRes.reason, /Composition cycle detected/i);

  // 7d. Denied third-party origin rejected before contact
  let consentPrompted = false;
  const denRes = await runProcurementMesh({
    callerOrigin: 'https://agentmesh.example',
    fetchJson: localFetchJson,
    scenario: DEMO_SCENARIOS[3],
    slyData: {},
    requestPeerConsent: async () => {
      consentPrompted = true;
      return true;
    },
    requestWriteConfirmation: async () => true,
  });
  assert.equal(denRes.status, 'BLOCKED_FAIL_CLOSED');
  assert.equal(consentPrompted, false);
  assert.match(denRes.reason, /explicitly denied/i);

  // 7e. Over-budget step loop fails closed
  await assert.rejects(
    () =>
      runProcurementMesh({
        callerOrigin: 'https://agentmesh.example',
        fetchJson: localFetchJson,
        scenario: { ...DEMO_SCENARIOS[0], simulateOverBudget: true },
        slyData: {},
        limits: { maxDepth: 4, maxSteps: 6, maxRemoteCalls: 4, timeoutMs: 5000 },
        requestPeerConsent: async () => true,
        requestWriteConfirmation: async () => true,
      }),
    /Execution step budget exceeded/i,
  );

  // 7f. Security regression tests for origin-prefix, path-traversal, and cross-origin HTTP bypasses (P1-1)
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

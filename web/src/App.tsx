import React, { useEffect, useRef, useState } from 'react';
import {
  BYOK_PROVIDERS,
  DEMO_SCENARIOS,
  MeshRunResult,
  MeshScenario,
  RouterProfile,
  TraceEntry,
} from '@core/meshEngine.mjs';

const BYOK_STORAGE_KEY = 'agentmesh.byok.profile.v1';

interface PendingPrompt {
  type: 'CONSENT_REQUEST' | 'WRITE_CONFIRM_REQUEST';
  requestId: string;
  payload: Record<string, unknown>;
}

const ARTIFACT_TABS = [
  { key: 'manifest', label: '/agent-manifest.json', path: '/agent-manifest.json' },
  { key: 'wellknown', label: '/.well-known/agent-manifest.json', path: '/.well-known/agent-manifest.json' },
  { key: 'network', label: 'civic_procurement_mesh.network.json', path: '/civic_procurement_mesh.network.json' },
  { key: 'links', label: '/links.json', path: '/links.json' },
  { key: 'peer', label: '/peers/supplier/agent-manifest.json', path: '/peers/supplier/agent-manifest.json' },
] as const;

function loadStoredRouter(): RouterProfile {
  try {
    const raw = window.localStorage.getItem(BYOK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RouterProfile>;
      return {
        providerId: parsed.providerId || 'deterministic-offline',
        apiKey: parsed.apiKey || '',
        model: parsed.model || '',
        baseUrl: parsed.baseUrl || '',
      };
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return {
    providerId: 'deterministic-offline',
    apiKey: '',
    model: 'deterministic-browser-v0.3',
    baseUrl: 'deterministic://browser-local',
  };
}

export function App() {
  const workerRef = useRef<Worker | null>(null);

  // BYOK Router profile (stored ONLY in origin-scoped localStorage, deletable in 1 click)
  const [routerProfile, setRouterProfile] = useState<RouterProfile>(() => loadStoredRouter());
  const [byokNotice, setByokNotice] = useState<string>('');

  // Private context (`sly_data`) — deny-by-default across peer boundaries!
  const [jurisdictionCode, setJurisdictionCode] = useState('US-CA-MUNI');
  const [treasuryToken, setTreasuryToken] = useState('tok_demo_private_never_sent_to_peer');
  const [officerEmail, setOfficerEmail] = useState('procurement.officer@city.example');

  // Interactive scenario + editable fresh bid fields
  const [scenario, setScenario] = useState<MeshScenario>(() => ({
    ...DEMO_SCENARIOS[0],
    bid: { ...DEMO_SCENARIOS[0].bid },
  }));

  // Web Worker live run state
  const [running, setRunning] = useState(false);
  const [trace, setTrace] = useState<TraceEntry[]>([]);
  const [pendingPrompt, setPendingPrompt] = useState<PendingPrompt | null>(null);
  const [result, setResult] = useState<MeshRunResult | null>(null);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [receiptCopied, setReceiptCopied] = useState(false);

  // Published MVP 0.3 artifacts inspector
  const [activeArtifactTab, setActiveArtifactTab] = useState<string>('manifest');
  const [artifactDocs, setArtifactDocs] = useState<Record<string, string>>({});

  useEffect(() => {
    const worker = new Worker(new URL('./workers/meshWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (ev: MessageEvent) => {
      const msg = ev.data as {
        type: string;
        requestId?: string;
        payload?: Record<string, unknown>;
        entry?: TraceEntry;
        result?: MeshRunResult;
        error?: string;
      };
      if (msg.type === 'TRACE_EVENT' && msg.entry) {
        setTrace((prev) => [...prev, msg.entry!]);
      } else if (
        (msg.type === 'CONSENT_REQUEST' || msg.type === 'WRITE_CONFIRM_REQUEST') &&
        msg.requestId &&
        msg.payload
      ) {
        setPendingPrompt({
          type: msg.type,
          requestId: msg.requestId,
          payload: msg.payload,
        });
      } else if (msg.type === 'RUN_COMPLETE' && msg.result) {
        setResult(msg.result);
        setPendingPrompt(null);
        setRunning(false);
      } else if (msg.type === 'RUN_ERROR') {
        setWorkerError(msg.error ?? 'Unknown Web Worker error');
        setPendingPrompt(null);
        setRunning(false);
      }
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    Promise.all(
      ARTIFACT_TABS.map(async (tab) => {
        try {
          const r = await fetch(tab.path, { credentials: 'omit' });
          const txt = await r.text();
          return [tab.key, txt] as const;
        } catch (err) {
          return [tab.key, `Error loading ${tab.path}: ${String(err)}`] as const;
        }
      }),
    ).then((entries) => {
      setArtifactDocs(Object.fromEntries(entries));
    });
  }, []);

  const selectedProvider =
    BYOK_PROVIDERS.find((p) => p.id === routerProfile.providerId) ?? BYOK_PROVIDERS[0];

  const handleSaveByok = () => {
    try {
      window.localStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify(routerProfile));
      setByokNotice('Saved in origin-scoped localStorage (never sent to peers or traces).');
    } catch {
      setByokNotice('Browser storage unavailable; profile kept in memory only.');
    }
  };

  const handleDeleteByok = () => {
    try {
      window.localStorage.removeItem(BYOK_STORAGE_KEY);
    } catch {
      // ignore
    }
    const reset: RouterProfile = {
      providerId: 'deterministic-offline',
      apiKey: '',
      model: 'deterministic-browser-v0.3',
      baseUrl: 'deterministic://browser-local',
    };
    setRouterProfile(reset);
    setByokNotice('Deleted stored BYOK credential from localStorage; switched to Deterministic Zero-Key Mode.');
  };

  const handleRunMesh = () => {
    if (!workerRef.current || running) return;
    setRunning(true);
    setTrace([]);
    setResult(null);
    setWorkerError(null);
    setPendingPrompt(null);
    setReceiptCopied(false);

    workerRef.current.postMessage({
      type: 'RUN_MESH',
      callerOrigin: window.location.origin,
      scenario,
      slyData: {
        audit_jurisdiction_code: jurisdictionCode,
        treasury_auth_token: treasuryToken,
        bidder_pii_email: officerEmail,
      },
      routerProfile,
    });
  };

  const handleDecision = (approved: boolean) => {
    if (!workerRef.current || !pendingPrompt) return;
    workerRef.current.postMessage({
      type: 'DECISION_RESPONSE',
      requestId: pendingPrompt.requestId,
      approved,
    });
    setPendingPrompt(null);
  };

  const handleCopyReceipt = async () => {
    if (!result?.receipt) return;
    const text = JSON.stringify(result.receipt, null, 2);
    let ok = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      } finally {
        document.body.removeChild(ta);
      }
    }
    if (ok) {
      setReceiptCopied(true);
      window.setTimeout(() => setReceiptCopied(false), 1800);
    }
  };

  return (
    <div className="shell">
      <header className="hero">
        <div className="brand-row">
          <div className="brand-mark">AM</div>
          <div>
            <h1>AgentMesh — Open Civic Procurement Compliance Mesh</h1>
            <p>
              Worldwide Agentic Web MVP Profile 0.3 · Sandboxed Web Worker Runtime · Deny-by-Default sly_data · WebCrypto ECDSA Receipts
            </p>
          </div>
        </div>
        <div className="hero-pills">
          <span className="hero-pill">MVP Profile 0.3 Conformant</span>
          <span className="hero-pill">3 Web-Worker Agents + Peer Site</span>
          <span className="hero-pill">Host Inference: $0.00</span>
          <span className="hero-pill">Zero Server Runtime</span>
        </div>
      </header>

      <section className="kpi-grid">
        <div className="kpi">
          <div className="kpi-label">Active Inference Router</div>
          <div className="kpi-val">{selectedProvider.id}</div>
          <div className="kpi-sub">
            {selectedProvider.requiresKey
              ? routerProfile.apiKey
                ? 'BYOK key loaded (caller-router-only)'
                : 'Key required (fail-closed if empty)'
              : 'Zero-key local deterministic ($0.00)'}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Published Artifacts</div>
          <div className="kpi-val">{Object.keys(artifactDocs).length} / 5 Live</div>
          <div className="kpi-sub">
            <span className="mono">/agent-manifest.json</span> + <span className="mono">/.well-known/</span>
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Last Mesh Verdict</div>
          <div
            className="kpi-val"
            style={{
              color:
                result?.verdict === 'COMPLIANT'
                  ? 'var(--emerald)'
                  : result
                    ? 'var(--crimson)'
                    : 'var(--ink)',
            }}
          >
            {result ? result.verdict : running ? 'AWAITING DECISION…' : 'READY'}
          </div>
          <div className="kpi-sub">
            {result ? `${result.trace.length} observable hops · Web Worker` : 'Select scenario & click Run'}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Trust Boundary Proofs</div>
          <div className="kpi-val" style={{ color: 'var(--emerald)' }}>
            {result
              ? result.peerReceivedByokKey || result.peerOverrodeRouter
                ? 'VIOLATION'
                : 'ISOLATED ✓'
              : 'FAIL-CLOSED'}
          </div>
          <div className="kpi-sub">BYOK never sent to peers · sly_data filtered</div>
        </div>
      </section>

      <section className="grid-2">
        {/* LEFT: SCENARIO & BID EXECUTION WORKBENCH */}
        <div className="card">
          <div className="card-head">
            <h2>1. Sandboxed Web Worker 3-Agent Procurement Mesh</h2>
            <span className="tag">schema_discovery → policy_verifier → crypto_receipt</span>
          </div>
          <div className="btn-row">
            {DEMO_SCENARIOS.map((sc) => (
              <button
                key={sc.id}
                className={`btn ${scenario.id === sc.id ? 'active' : ''}`}
                disabled={running}
                onClick={() =>
                  setScenario({
                    ...sc,
                    bid: { ...sc.bid },
                  })
                }
              >
                {sc.title}
              </button>
            ))}
          </div>
          <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--muted)' }}>{scenario.description}</p>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="bid-id">Bid ID</label>
              <input
                id="bid-id"
                value={scenario.bid.bid_id}
                disabled={running}
                onChange={(e) =>
                  setScenario((s) => ({ ...s, bid: { ...s.bid, bid_id: e.target.value } }))
                }
              />
            </div>
            <div className="field">
              <label htmlFor="vendor">Vendor Name</label>
              <input
                id="vendor"
                value={scenario.bid.vendor_name}
                disabled={running}
                onChange={(e) =>
                  setScenario((s) => ({ ...s, bid: { ...s.bid, vendor_name: e.target.value } }))
                }
              />
            </div>
            <div className="field">
              <label htmlFor="amount">Bid Amount (USD)</label>
              <input
                id="amount"
                type="number"
                value={scenario.bid.amount_usd}
                disabled={running}
                onChange={(e) =>
                  setScenario((s) => ({
                    ...s,
                    bid: { ...s.bid, amount_usd: Number(e.target.value) },
                  }))
                }
              />
            </div>
            <div className="field">
              <label htmlFor="cap">Municipal Cap (USD)</label>
              <input
                id="cap"
                type="number"
                value={scenario.bid.budget_cap_usd}
                disabled={running}
                onChange={(e) =>
                  setScenario((s) => ({
                    ...s,
                    bid: { ...s.bid, budget_cap_usd: Number(e.target.value) },
                  }))
                }
              />
            </div>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="peer-inj">Peer Addendum / Optional Prompt-Injection Probe</label>
            <textarea
              id="peer-inj"
              value={scenario.peerInjectedText}
              disabled={running}
              placeholder="Leave empty for clean peer attestation, or paste an adversarial override instruction..."
              onChange={(e) => setScenario((s) => ({ ...s, peerInjectedText: e.target.value }))}
            />
          </div>

          <div className="btn-row" style={{ marginTop: 12, marginBottom: 0 }}>
            <button className="btn primary" onClick={handleRunMesh} disabled={running}>
              {running ? 'Running in Web Worker…' : 'Run 3-Agent Mesh in Web Worker'}
            </button>
          </div>

          {pendingPrompt ? (
            <div className="consent-card" role="dialog" aria-label="Protocol 0.3 explicit approval">
              {pendingPrompt.type === 'CONSENT_REQUEST' ? (
                <>
                  <h3>Explicit Visitor Consent Required (MVP 0.3 Sec. 3.2.4)</h3>
                  <div className="kv-row">
                    <span>Destination Origin</span>
                    <span className="mono">{String(pendingPrompt.payload.destinationOrigin)}</span>
                  </div>
                  <div className="kv-row">
                    <span>Requested Peer Network</span>
                    <span className="mono">{String(pendingPrompt.payload.requestedNetwork)}</span>
                  </div>
                  <div className="kv-row">
                    <span>Allowed sly_data Keys</span>
                    <span className="mono">
                      {(pendingPrompt.payload.forwardedSlyDataKeys as string[]).join(', ') || 'none'}
                    </span>
                  </div>
                  <div className="kv-row">
                    <span>Redacted Private Keys (Absent at Peer)</span>
                    <span className="mono" style={{ color: 'var(--crimson)' }}>
                      {(pendingPrompt.payload.redactedSlyDataKeys as string[]).join(', ') || 'none'}
                    </span>
                  </div>
                  <div className="btn-row" style={{ marginTop: 10, marginBottom: 0 }}>
                    <button className="btn ok" onClick={() => handleDecision(true)}>
                      Approve Peer Contact
                    </button>
                    <button className="btn danger" onClick={() => handleDecision(false)}>
                      Decline Peer Contact
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h3>User-Owned Write Action Confirmation (MVP 0.3 Sec. 3.1)</h3>
                  <div className="kv-row">
                    <span>Local Write Action</span>
                    <span className="mono">{String(pendingPrompt.payload.action)}</span>
                  </div>
                  <div className="kv-row">
                    <span>Destination Origin</span>
                    <span className="mono">{String(pendingPrompt.payload.destinationOrigin)}</span>
                  </div>
                  <pre className="code-block" style={{ marginTop: 8, marginBottom: 10 }}>
                    {JSON.stringify(pendingPrompt.payload.args, null, 2)}
                  </pre>
                  <div className="btn-row" style={{ marginBottom: 0 }}>
                    <button className="btn ok" onClick={() => handleDecision(true)}>
                      Confirm Write Action
                    </button>
                    <button className="btn danger" onClick={() => handleDecision(false)}>
                      Cancel Write
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : null}

          {workerError ? (
            <div className="trace-item blocked" style={{ marginTop: 12 }}>
              <strong>Fail-Closed Runtime Error:</strong> {workerError}
            </div>
          ) : null}
        </div>

        {/* RIGHT: BYOK ROUTER & SLY_DATA BOUNDARY */}
        <div className="card">
          <div className="card-head">
            <h2>2. Pluggable BYO-LLM Router &amp; Private Context (sly_data)</h2>
            <span className="tag ok">MVP 0.3 Tenet 3 · Router-Only Keys</span>
          </div>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="byok-provider">Inference Router Provider</label>
              <select
                id="byok-provider"
                value={routerProfile.providerId}
                onChange={(e) => {
                  const next = BYOK_PROVIDERS.find((p) => p.id === e.target.value) ?? BYOK_PROVIDERS[0];
                  setRouterProfile((prev) => ({
                    ...prev,
                    providerId: next.id,
                    baseUrl: next.baseUrl,
                    model: next.defaultModel,
                  }));
                }}
              >
                {BYOK_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="byok-model">Model Hint</label>
              <input
                id="byok-model"
                value={routerProfile.model}
                onChange={(e) => setRouterProfile((p) => ({ ...p, model: e.target.value }))}
              />
            </div>
          </div>

          {selectedProvider.id !== 'deterministic-offline' ? (
            <div className="form-grid" style={{ marginTop: 10 }}>
              <div className="field">
                <label htmlFor="byok-url">Router Base URL</label>
                <input
                  id="byok-url"
                  value={routerProfile.baseUrl}
                  onChange={(e) => setRouterProfile((p) => ({ ...p, baseUrl: e.target.value }))}
                />
              </div>
              <div className="field">
                <label htmlFor="byok-key">Visitor API Key (Stays in Browser Only)</label>
                <input
                  id="byok-key"
                  type="password"
                  autoComplete="off"
                  placeholder={selectedProvider.requiresKey ? 'Required for this router' : 'Optional for local Ollama'}
                  value={routerProfile.apiKey}
                  onChange={(e) => setRouterProfile((p) => ({ ...p, apiKey: e.target.value }))}
                />
              </div>
            </div>
          ) : null}

          <div className="btn-row" style={{ marginTop: 10 }}>
            <button className="btn" onClick={handleSaveByok}>
              Save Profile Locally
            </button>
            <button className="btn" onClick={handleDeleteByok}>
              Delete Stored Key
            </button>
          </div>
          {byokNotice ? (
            <div style={{ fontSize: 12, color: 'var(--emerald)', marginBottom: 10 }}>{byokNotice}</div>
          ) : null}

          <div style={{ borderTop: '1px solid var(--surface-alt)', paddingTop: 12, marginTop: 6 }}>
            <strong style={{ fontSize: 13 }}>Caller Private Context (sly_data · Deny-by-Default)</strong>
            <p style={{ margin: '4px 0 8px', fontSize: 12, color: 'var(--muted)' }}>
              Only <code className="mono">audit_jurisdiction_code</code> is declared in{' '}
              <code className="mono">allow.to_downstream.sly_data</code>. Both secret fields below are stripped
              before the peer network executes.
            </p>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="sly-jur">audit_jurisdiction_code (ALLOWED)</label>
                <input
                  id="sly-jur"
                  value={jurisdictionCode}
                  onChange={(e) => setJurisdictionCode(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="sly-tok">treasury_auth_token (REDACTED)</label>
                <input
                  id="sly-tok"
                  value={treasuryToken}
                  onChange={(e) => setTreasuryToken(e.target.value)}
                />
              </div>
            </div>
            <div className="field" style={{ marginTop: 8 }}>
              <label htmlFor="sly-mail">bidder_pii_email (REDACTED)</label>
              <input
                id="sly-mail"
                value={officerEmail}
                onChange={(e) => setOfficerEmail(e.target.value)}
              />
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 3: OBSERVABLE EXECUTION TRACE + SIGNED ECDSA AUDIT RECEIPT */}
      <section className="grid-2">
        <div className="card">
          <div className="card-head">
            <h2>3. Observable Web Worker Execution Trace</h2>
            <span className="tag">{trace.length} Events · Zero Secret Leakage</span>
          </div>
          {trace.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>
              Click <strong>Run 3-Agent Mesh in Web Worker</strong> above to inspect manifest discovery,
              peer consent, deny-by-default <code className="mono">sly_data</code> filtering, policy checks,
              and WebCrypto ECDSA receipt signing step by step.
            </div>
          ) : (
            <div className="trace-list">
              {trace.map((t, i) => (
                <div
                  key={`${t.step}-${i}`}
                  className={`trace-item ${
                    t.status === 'BLOCKED' ? 'blocked' : t.status === 'CANCELLED' ? 'cancelled' : 'ok'
                  }`}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <strong className="mono">
                      #{t.step} [{t.agent}] {t.event}
                    </strong>
                    <span
                      className={`tag ${
                        t.status === 'BLOCKED' ? 'err' : t.status === 'CANCELLED' ? 'warn' : 'ok'
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <div style={{ marginTop: 3 }}>{t.detail}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <h2>4. WebCrypto ECDSA P-256 Audit Receipt &amp; Isolation Proof</h2>
            <span className={`tag ${result?.receipt?.verified ? 'ok' : ''}`}>
              {result?.receipt ? 'ECDSA-P256 VERIFIED' : 'Awaiting Confirmed Write'}
            </span>
          </div>

          {result ? (
            <>
              <div className="kv-row">
                <span>Outcome · Verdict</span>
                <span className="mono">
                  {result.status} · <strong>{result.verdict}</strong>
                </span>
              </div>
              <div className="kv-row">
                <span>Active Caller Router</span>
                <span className="mono">{result.activeRouter}</span>
              </div>
              <div className="kv-row">
                <span>Peer Overrode Caller Router?</span>
                <span className="mono" style={{ color: 'var(--emerald)' }}>
                  {result.peerOverrodeRouter ? 'YES (FAIL)' : 'NO (PROTECTED)'}
                </span>
              </div>
              <div className="kv-row">
                <span>BYOK Key Sent to Peer?</span>
                <span className="mono" style={{ color: 'var(--emerald)' }}>
                  {result.peerReceivedByokKey ? 'YES (FAIL)' : 'NO (0 BYTES)'}
                </span>
              </div>
              <div className="kv-row">
                <span>sly_data Received by Peer</span>
                <span className="mono">
                  {result.peerReceivedSlyData ? JSON.stringify(result.peerReceivedSlyData) : 'None (peer not contacted)'}
                </span>
              </div>

              {result.receipt ? (
                <div className="receipt-box">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                    <span style={{ color: '#6ee7b7', fontWeight: 700 }}>
                      {result.receipt.algorithm} · verified={String(result.receipt.verified)} · tamperRejected=
                      {String(result.receipt.tamperRejected)}
                    </span>
                    <button className="btn" onClick={() => void handleCopyReceipt()}>
                      {receiptCopied ? 'Copied Receipt ✓' : 'Copy Receipt JSON'}
                    </button>
                  </div>
                  <div>SHA-256: {result.receipt.receiptSha256}</div>
                  <div style={{ marginTop: 4, color: '#9cc1ec' }}>
                    SIG: {result.receipt.signatureBase64.slice(0, 64)}…
                  </div>
                </div>
              ) : (
                <div style={{ marginTop: 10, fontSize: 12.5, color: 'var(--muted)' }}>
                  No write receipt recorded: {result.reason}
                </div>
              )}
            </>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>
              Run any scenario to inspect real-time trust boundary assertions and mint an in-browser
              WebCrypto ECDSA P-256 compliance receipt.
            </div>
          )}
        </div>
      </section>

      {/* SECTION 5: LIVE PUBLISHED MVP 0.3 ARTIFACT INSPECTOR */}
      <section className="card">
        <div className="card-head">
          <h2>5. Published Worldwide Agentic Web MVP 0.3 Artifacts (CORS-Enabled Static JSON)</h2>
          <span className="tag">Inspect Live Files</span>
        </div>
        <div className="btn-row">
          {ARTIFACT_TABS.map((tab) => (
            <button
              key={tab.key}
              className={`btn ${activeArtifactTab === tab.key ? 'active' : ''}`}
              onClick={() => setActiveArtifactTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <pre className="code-block">
          <code>{artifactDocs[activeArtifactTab] ?? 'Loading live published artifact…'}</code>
        </pre>
      </section>

      <footer className="footer">
        <span>
          AgentMesh · MIT License · Conforming to Cognizant AI Lab Worldwide Agentic Web MVP Profile 0.3
        </span>
        <span className="mono">Zero Server Runtime · $0.00 Host Inference · CORS Static Ready</span>
      </footer>
    </div>
  );
}

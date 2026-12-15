/**
 * Sandboxed Web Worker Runtime for AgentMesh (Worldwide Agentic Web MVP Profile 0.3).
 *
 * Fetches public manifests & resolved network JSON from the caller origin, runs the
 * 3-agent compliance mesh in an isolated worker thread, and pauses on explicit
 * visitor peer-consent and user-owned write-confirmation handshakes.
 */

import { MeshScenario, RouterProfile, runProcurementMesh } from '@core/meshEngine.mjs';
import { scrubByokSecret } from '@core/protocol.mjs';

interface PendingDecision {
  resolve: (approved: boolean) => void;
}

const pendingDecisions = new Map<string, PendingDecision>();
let reqCounter = 0;

function askMainThread(type: 'CONSENT_REQUEST' | 'WRITE_CONFIRM_REQUEST', payload: Record<string, unknown>): Promise<boolean> {
  const requestId = `req-${++reqCounter}`;
  return new Promise<boolean>((resolve) => {
    pendingDecisions.set(requestId, { resolve });
    self.postMessage({ type, requestId, payload });
  });
}

self.addEventListener('message', async (ev: MessageEvent) => {
  const msg = ev.data as {
    type: string;
    requestId?: string;
    approved?: boolean;
    callerOrigin?: string;
    scenario?: MeshScenario;
    slyData?: Record<string, unknown>;
    routerProfile?: RouterProfile;
  };

  if (msg.type === 'DECISION_RESPONSE' && msg.requestId) {
    const entry = pendingDecisions.get(msg.requestId);
    if (entry) {
      pendingDecisions.delete(msg.requestId);
      entry.resolve(Boolean(msg.approved));
    }
    return;
  }

  if (msg.type === 'RUN_MESH' && msg.scenario && msg.callerOrigin) {
    try {
      const origin = msg.callerOrigin;
      const result = await runProcurementMesh({
        callerOrigin: origin,
        fetchJson: async (relPath: string) => {
          const url = new URL(relPath, origin).toString();
          const resp = await fetch(url, { credentials: 'omit' });
          if (!resp.ok) {
            throw new Error(`HTTP ${resp.status} fetching ${relPath}`);
          }
          return resp.json();
        },
        scenario: msg.scenario,
        slyData: msg.slyData ?? {},
        routerProfile: msg.routerProfile,
        requestPeerConsent: (payload) => askMainThread('CONSENT_REQUEST', payload),
        requestWriteConfirmation: (payload) => askMainThread('WRITE_CONFIRM_REQUEST', payload),
        onTrace: (entry) => {
          self.postMessage({ type: 'TRACE_EVENT', entry });
        },
      });
      self.postMessage({ type: 'RUN_COMPLETE', result });
    } catch (err) {
      const rawErr = err instanceof Error ? err.message : String(err);
      self.postMessage({
        type: 'RUN_ERROR',
        error: scrubByokSecret(rawErr, msg.routerProfile?.apiKey ?? ''),
      });
    }
  }
});

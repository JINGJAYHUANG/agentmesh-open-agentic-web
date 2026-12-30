/**
 * Runs the scripted demo (core/meshEngine.mjs) in a Web Worker. It uses no model and no
 * agent. It pauses while the page asks the visitor, and it fetches files from this site only.
 */

import { runScriptedDemo, type DemoScenario } from '@core/meshEngine.mjs';

type Question = 'CONSENT_REQUEST' | 'WRITE_CONFIRM_REQUEST';

const pendingAnswers = new Map<string, (approved: boolean) => void>();
let questionCount = 0;

function askVisitor(type: Question, payload: Record<string, unknown>): Promise<boolean> {
  questionCount += 1;
  const requestId = `question-${questionCount}`;
  return new Promise((resolve) => {
    pendingAnswers.set(requestId, resolve);
    self.postMessage({ type, requestId, payload });
  });
}

async function run(callerOrigin: string, scenario: DemoScenario) {
  try {
    const result = await runScriptedDemo({
      callerOrigin,
      scenario,
      fetchJson: async (path) => {
        const response = await fetch(new URL(path, callerOrigin), { credentials: 'omit' });
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
        return response.json();
      },
      requestPeerConsent: (payload) => askVisitor('CONSENT_REQUEST', payload),
      requestWriteConfirmation: (payload) => askVisitor('WRITE_CONFIRM_REQUEST', payload),
      onTrace: (entry) => self.postMessage({ type: 'TRACE_EVENT', entry }),
    });
    self.postMessage({ type: 'RUN_COMPLETE', result });
  } catch (error) {
    self.postMessage({ type: 'RUN_ERROR', error: error instanceof Error ? error.message : String(error) });
  }
}

self.addEventListener('message', (event: MessageEvent) => {
  const message = event.data as {
    type: string;
    requestId?: string;
    approved?: boolean;
    callerOrigin?: string;
    scenario?: DemoScenario;
  };
  if (message.type === 'DECISION_RESPONSE' && message.requestId) {
    pendingAnswers.get(message.requestId)?.(message.approved === true);
    pendingAnswers.delete(message.requestId);
  } else if (message.type === 'RUN_DEMO' && message.scenario && message.callerOrigin) {
    void run(message.callerOrigin, message.scenario);
  }
});

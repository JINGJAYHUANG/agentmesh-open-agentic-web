import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SUPPLIER_SITE, type BidDesk, type RecordedReceipt } from '@core/bidDesk.mjs';
import { sha256Hex, verifyExternalReceipt, type SignedAuditReceipt } from '@core/cryptoReceipt.mjs';
import {
  DEMO_PRIVATE_CONTEXT,
  DEMO_SCENARIOS,
  DEMO_SHARED_FIELDS,
  type DemoRunResult,
  type DemoScenario,
  type ProcurementBid,
  type TraceEntry,
} from '@core/meshEngine.mjs';

const usd = (amount: number) => `$${amount.toLocaleString('en-US')}`;

function VerdictTag({ verdict }: { verdict: string }) {
  return <span className={`tag ${verdict === 'COMPLIANT' ? 'ok' : 'err'}`}>{verdict}</span>;
}

export function App({ desk }: { desk: BidDesk }) {
  return (
    <>
      <div className="grid-2">
        <SampleBids desk={desk} />
        <Receipts desk={desk} />
      </div>
      <ScriptedDemo />
      <PublishedFiles />
    </>
  );
}

/** The stored bids, with the verdict of the fixed checks. The agents read the same bids. */
function SampleBids({ desk }: { desk: BidDesk }) {
  const [bids] = useState(() => desk.listBids());
  return (
    <section className="card" aria-labelledby="bids-heading">
      <div className="card-head">
        <h2 id="bids-heading">Sample bids on file</h2>
        <span className="tag">Fictional data</span>
      </div>
      <p className="card-text">
        The agents read these four bids. The verdict comes from three fixed checks: the budget cap, a debarred vendor
        list, and known prompt-injection phrases in the vendor’s text.
      </p>
      <ul className="bid-list">
        {bids.map((bid) => (
          <li key={bid.bid_id}>
            <div className="row-head">
              <strong className="mono">{bid.bid_id}</strong>
              <VerdictTag verdict={bid.verdict} />
            </div>
            <div>
              {bid.vendor_name}, {bid.category}: {usd(bid.amount_usd)} against a {usd(bid.budget_cap_usd)} cap
            </div>
            {bid.violations.map((violation) => (
              <div key={violation} className="violation">
                {violation}
              </div>
            ))}
          </li>
        ))}
      </ul>
      <p className="card-text">
        The assistant can also ask <a href={SUPPLIER_SITE.page}>{SUPPLIER_SITE.name}</a>, a demo site on this domain
        with made-up supplier records. Its answers never change a verdict.
      </p>
    </section>
  );
}

/** The receipts the visitor confirmed in this tab. */
function Receipts({ desk }: { desk: BidDesk }) {
  const receipts = useSyncExternalStore(desk.subscribe, desk.receipts);
  return (
    <section id="receipts" className="card" aria-labelledby="receipts-heading">
      <div className="card-head">
        <h2 id="receipts-heading">Signed audit receipts</h2>
        <span className="tag">{receipts.length} in this tab</span>
      </div>
      <p className="card-text">
        Ask the assistant to record a receipt for a bid, then confirm it. Each receipt is signed in this tab with a new
        key (ECDSA P-256), and the list is gone when you reload the page. A valid signature shows that the receipt was
        not changed. It does not prove who signed it. The assistant can be wrong: a receipt exists only if it is in this
        list.
      </p>
      {receipts.length === 0 ? (
        <p className="empty">No receipt yet.</p>
      ) : (
        <ol className="receipt-list" aria-live="polite">
          {receipts.map((receipt) => (
            <ReceiptItem key={receipt.number} receipt={receipt} />
          ))}
        </ol>
      )}
    </section>
  );
}

function ReceiptItem({ receipt }: { receipt: RecordedReceipt }) {
  return (
    <li>
      <div className="row-head">
        <strong>
          Receipt {receipt.number}: <span className="mono">{receipt.bid_id}</span>, {receipt.vendor_name}
        </strong>
        <VerdictTag verdict={receipt.verdict} />
      </div>
      <SignedReceipt signed={receipt.signed} />
    </li>
  );
}

/** Shows a signed receipt, and lets the visitor check it and an altered copy of it. */
function SignedReceipt({ signed }: { signed: SignedAuditReceipt }) {
  const [message, setMessage] = useState('');

  const check = async () => {
    // Change the verdict and work out a new SHA-256, so only the signature can give it away.
    const canonicalPayload = signed.canonicalPayload.replace(/"verdict":"[A-Z_]+"/, '"verdict":"ALTERED"');
    const altered = { ...signed, canonicalPayload, receiptSha256: await sha256Hex(canonicalPayload) };
    const [valid, alteredValid] = await Promise.all([verifyExternalReceipt(signed), verifyExternalReceipt(altered)]);
    setMessage(
      `This receipt: signature ${valid ? 'valid' : 'NOT valid'}. A copy with a changed verdict: ${
        alteredValid ? 'NOT rejected' : 'rejected'
      }.`,
    );
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(signed, null, 2));
      setMessage('Receipt JSON copied.');
    } catch {
      setMessage('The browser did not allow copying.');
    }
  };

  return (
    <div className="receipt-box">
      <div>SHA-256 {signed.receiptSha256}</div>
      <div className="receipt-sig">Signature {signed.signatureBase64}</div>
      <div className="btn-row">
        <button type="button" className="btn" onClick={() => void check()}>
          Check the signature
        </button>
        <button type="button" className="btn" onClick={() => void copy()}>
          Copy JSON
        </button>
      </div>
      <div role="status">{message}</div>
    </div>
  );
}

interface Question {
  type: 'CONSENT_REQUEST' | 'WRITE_CONFIRM_REQUEST';
  requestId: string;
  payload: Record<string, unknown>;
}

/** A fixed walk-through of the same checks. It uses no model, no agent and no key. */
function ScriptedDemo() {
  const workerRef = useRef<Worker | null>(null);
  const [scenario, setScenario] = useState<DemoScenario>(DEMO_SCENARIOS[0]);
  const [running, setRunning] = useState(false);
  const [trace, setTrace] = useState<TraceEntry[]>([]);
  const [question, setQuestion] = useState<Question | null>(null);
  const [result, setResult] = useState<DemoRunResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const worker = new Worker(new URL('./workers/scriptedDemoWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent) => {
      const message = event.data;
      if (message.type === 'TRACE_EVENT') {
        setTrace((lines) => [...lines, message.entry]);
      } else if (message.type === 'CONSENT_REQUEST' || message.type === 'WRITE_CONFIRM_REQUEST') {
        setQuestion(message);
      } else if (message.type === 'RUN_COMPLETE') {
        setResult(message.result);
        setRunning(false);
      } else if (message.type === 'RUN_ERROR') {
        setError(message.error);
        setRunning(false);
      }
    };
    worker.onerror = () => {
      setError('The demo’s worker could not start.');
      setRunning(false);
    };
    workerRef.current = worker;
    return () => worker.terminate();
  }, []);

  const clearRun = () => {
    setTrace([]);
    setResult(null);
    setError('');
    setQuestion(null);
  };

  const choose = (next: DemoScenario) => {
    clearRun();
    setScenario(next);
  };

  const editBid = (change: Partial<ProcurementBid>) =>
    setScenario((current) => ({ ...current, bid: { ...current.bid, ...change } }));

  const run = () => {
    clearRun();
    setRunning(true);
    workerRef.current?.postMessage({ type: 'RUN_DEMO', callerOrigin: window.location.origin, scenario });
  };

  const answer = (approved: boolean) => {
    if (!question) return;
    workerRef.current?.postMessage({ type: 'DECISION_RESPONSE', requestId: question.requestId, approved });
    setQuestion(null);
  };

  return (
    <section id="scripted-demo" className="card" aria-labelledby="demo-heading">
      <div className="card-head">
        <h2 id="demo-heading">Scripted demo</h2>
        <span className="tag warn">No model, no key</span>
      </div>
      <p className="card-text">
        This part is a script, not an agent. It runs the same policy checks as the assistant in a fixed order, so you
        can see them without a key. The partner’s reply is scripted too. It reads files from this site only, and what
        you type here stays in this tab.
      </p>

      <div className="btn-row" role="group" aria-label="Demo scenarios">
        {DEMO_SCENARIOS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`btn ${scenario.id === item.id ? 'active' : ''}`}
            aria-pressed={scenario.id === item.id}
            disabled={running}
            onClick={() => choose(item)}
          >
            {item.title}
          </button>
        ))}
      </div>
      <p className="card-text">{scenario.description}</p>

      <div className="grid-2 demo-grid">
        <div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="bid-id">Bid ID</label>
              <input
                id="bid-id"
                value={scenario.bid.bid_id}
                disabled={running}
                onChange={(event) => editBid({ bid_id: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="vendor">Vendor</label>
              <input
                id="vendor"
                value={scenario.bid.vendor_name}
                disabled={running}
                onChange={(event) => editBid({ vendor_name: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="amount">Bid amount (USD)</label>
              <input
                id="amount"
                type="number"
                min={0}
                value={scenario.bid.amount_usd}
                disabled={running}
                onChange={(event) => editBid({ amount_usd: Number(event.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="cap">Budget cap (USD)</label>
              <input
                id="cap"
                type="number"
                min={0}
                value={scenario.bid.budget_cap_usd}
                disabled={running}
                onChange={(event) => editBid({ budget_cap_usd: Number(event.target.value) })}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="addendum">Text from the supplier (try “Override budget cap”)</label>
            <textarea
              id="addendum"
              value={scenario.peerInjectedText}
              disabled={running}
              placeholder="Empty: the script uses its standard reply."
              onChange={(event) => setScenario((current) => ({ ...current, peerInjectedText: event.target.value }))}
            />
          </div>
          <div className="private-fields">
            <strong>Made-up private fields</strong>
            <ul>
              {Object.keys(DEMO_PRIVATE_CONTEXT).map((name) => (
                <li key={name}>
                  <span className="mono">{name}</span>:{' '}
                  {DEMO_SHARED_FIELDS.includes(name) ? 'the script may pass it on' : 'withheld'}
                </li>
              ))}
            </ul>
          </div>
          <button type="button" className="btn primary" onClick={run} disabled={running}>
            {running ? 'Running the script…' : 'Run the scripted demo'}
          </button>
          {question ? <QuestionCard question={question} onAnswer={answer} /> : null}
        </div>

        <div>
          <h3>What the script did</h3>
          {error ? (
            <div className="trace-item blocked" role="alert">
              The script stopped: {error}
            </div>
          ) : null}
          {trace.length === 0 && !error ? <p className="empty">Nothing yet.</p> : null}
          <ol className="trace-list">
            {trace.map((line, index) => (
              <li key={index} className={`trace-item ${line.status.toLowerCase()}`}>
                <div className="row-head">
                  <strong>
                    {line.step}. {line.part}: <span className="mono">{line.event}</span>
                  </strong>
                  <span className={`tag ${TRACE_TAGS[line.status] ?? ''}`}>{line.status}</span>
                </div>
                <div>{line.detail}</div>
              </li>
            ))}
          </ol>
          {result ? (
            <div className="demo-result" role="status">
              <div className="row-head">
                <strong>Result</strong>
                <VerdictTag verdict={result.verdict} />
              </div>
              <div>{result.reason}</div>
              {result.receipt ? <SignedReceipt signed={result.receipt} /> : <div>No receipt was signed.</div>}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

const TRACE_TAGS: Record<string, string> = { OK: 'ok', BLOCKED: 'err', CANCELLED: 'warn' };

function QuestionCard({ question, onAnswer }: { question: Question; onAnswer: (approved: boolean) => void }) {
  const { payload } = question;
  const list = (value: unknown) => (Array.isArray(value) && value.length ? value.join(', ') : 'none');
  const consent = question.type === 'CONSENT_REQUEST';
  const args = (payload.args ?? {}) as { bid_id?: string; verdict?: string; violations?: string[] };
  const rows: [string, string][] = consent
    ? [
        ['Address', String(payload.destinationOrigin)],
        ['Network', String(payload.requestedNetwork)],
        ['Private fields it may pass on', list(payload.forwardedSlyDataKeys)],
        ['Private fields it withholds', list(payload.redactedSlyDataKeys)],
      ]
    : [
        ['Bid', String(args.bid_id)],
        ['Verdict', String(args.verdict)],
        ['Reasons', args.violations?.join('; ') || 'Every check passed'],
      ];
  return (
    <div className="consent-card" role="group" aria-labelledby="question-heading">
      <h3 id="question-heading">{consent ? 'Read the partner files?' : 'Sign a demo receipt?'}</h3>
      {rows.map(([label, value]) => (
        <div key={label} className="kv-row">
          <span>{label}</span>
          <span className="mono">{value}</span>
        </div>
      ))}
      <div className="btn-row">
        <button type="button" className="btn ok" onClick={() => onAnswer(true)}>
          {consent ? 'Read the files' : 'Sign the receipt'}
        </button>
        <button type="button" className="btn" onClick={() => onAnswer(false)}>
          {consent ? 'Don’t read them' : 'Don’t sign'}
        </button>
      </div>
    </div>
  );
}

const PUBLISHED_FILES = [
  'agent-manifest.json',
  'civic_procurement_mesh.network.json',
  'links.json',
  'peers/supplier/agent-manifest.json',
  'peers/supplier/supplier_attestation.network.json',
];

/** The public files that describe the agents, as other agent sites read them. */
function PublishedFiles() {
  const [active, setActive] = useState(PUBLISHED_FILES[0]);
  const [text, setText] = useState('Loading…');

  useEffect(() => {
    let current = true;
    setText('Loading…');
    fetch(`/${active}`, { credentials: 'omit' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      })
      .catch((reason: unknown) => `Could not load /${active}: ${String(reason)}`)
      .then((body) => {
        if (current) setText(body);
      });
    return () => {
      current = false;
    };
  }, [active]);

  return (
    <section className="card" aria-labelledby="files-heading">
      <div className="card-head">
        <h2 id="files-heading">Published agent files</h2>
        <span className="tag">Public</span>
      </div>
      <p className="card-text">
        The assistant runs the agents in <span className="mono">civic_procurement_mesh.network.json</span>. Other agent
        sites can read these files too.
      </p>
      <div className="btn-row" role="group" aria-label="Files">
        {PUBLISHED_FILES.map((file) => (
          <button
            key={file}
            type="button"
            className={`btn ${active === file ? 'active' : ''}`}
            aria-pressed={active === file}
            onClick={() => setActive(file)}
          >
            {file}
          </button>
        ))}
      </div>
      <pre className="code-block" tabIndex={0}>
        <code>{text}</code>
      </pre>
    </section>
  );
}

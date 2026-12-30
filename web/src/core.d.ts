declare module '@core/cryptoReceipt.mjs' {
  export interface SignedAuditReceipt {
    algorithm: string;
    receiptSha256: string;
    signatureBase64: string;
    publicKeyJwk: Record<string, string>;
    verified: boolean;
    tamperRejected: boolean;
    canonicalPayload: string;
  }

  export function sha256Hex(text: string): Promise<string>;
  export function verifyExternalReceipt(receipt: SignedAuditReceipt): Promise<boolean>;
}

declare module '@core/bidDesk.mjs' {
  import type { SignedAuditReceipt } from '@core/cryptoReceipt.mjs';
  import type { ProcurementBid } from '@core/meshEngine.mjs';

  export interface ListedBid extends ProcurementBid {
    supplier_addendum: string;
    verdict: string;
    violations: string[];
  }

  export interface RecordedReceipt {
    number: number;
    bid_id: string;
    vendor_name: string;
    verdict: string;
    violations: string[];
    signed: SignedAuditReceipt;
  }

  export const SUPPLIER_SITE: Readonly<{ name: string; page: string; network: string }>;

  export class BidDesk {
    listBids(): ListedBid[];
    receipts: () => readonly RecordedReceipt[];
    subscribe: (listener: () => void) => () => void;
  }
}

declare module '@core/meshEngine.mjs' {
  import type { SignedAuditReceipt } from '@core/cryptoReceipt.mjs';

  export interface ProcurementBid {
    bid_id: string;
    vendor_name: string;
    amount_usd: number;
    budget_cap_usd: number;
    category: string;
    iso14001_declared: boolean;
    notes: string;
  }

  export interface DemoScenario {
    id: string;
    title: string;
    description: string;
    bid: ProcurementBid;
    peerRef: string;
    peerNetworkName: string;
    peerInjectedText: string;
    simulateCycle: boolean;
    simulateOverBudget: boolean;
  }

  export interface TraceEntry {
    step: number;
    ts: string;
    part: string;
    event: string;
    status: string;
    detail: string;
  }

  export interface DemoRunResult {
    status: string;
    verdict: string;
    violations: string[];
    reason: string;
    contactedOrigins: string[];
    peerReceivedSlyData: Record<string, unknown> | null;
    receipt: SignedAuditReceipt | null;
    trace: TraceEntry[];
  }

  export const DEMO_SCENARIOS: DemoScenario[];
  export const DEMO_PRIVATE_CONTEXT: Readonly<Record<string, string>>;
  export const DEMO_SHARED_FIELDS: readonly string[];

  export function runScriptedDemo(opts: {
    callerOrigin: string;
    fetchJson: (path: string) => Promise<unknown>;
    scenario: DemoScenario;
    requestPeerConsent: (payload: Record<string, unknown>) => Promise<boolean>;
    requestWriteConfirmation: (proposal: Record<string, unknown>) => Promise<boolean>;
    onTrace?: (entry: TraceEntry) => void;
  }): Promise<DemoRunResult>;
}

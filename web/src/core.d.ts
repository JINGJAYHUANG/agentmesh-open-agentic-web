declare module '@core/meshEngine.mjs' {
  export interface ProcurementBid {
    bid_id: string;
    vendor_name: string;
    amount_usd: number;
    budget_cap_usd: number;
    category: string;
    iso14001_declared: boolean;
    notes: string;
  }

  export interface MeshScenario {
    id: string;
    title: string;
    description: string;
    bid: ProcurementBid;
    peerRef: string;
    peerNetworkName: string;
    peerInjectedText: string;
    simulateCycle: boolean;
    simulateOverBudget: boolean;
    simulateDeniedOrigin: boolean;
  }

  export interface ByokProviderDef {
    id: string;
    label: string;
    baseUrl: string;
    defaultModel: string;
    requiresKey: boolean;
  }

  export interface RouterProfile {
    providerId: string;
    apiKey: string;
    model: string;
    baseUrl: string;
  }

  export interface TraceEntry {
    step: number;
    ts: string;
    agent: string;
    event: string;
    action?: string;
    status: string;
    detail: string;
  }

  export interface SignedAuditReceipt {
    algorithm: string;
    receiptSha256: string;
    signatureBase64: string;
    publicKeyJwk: Record<string, string>;
    verified: boolean;
    tamperRejected: boolean;
    canonicalPayload: string;
  }

  export interface MeshRunResult {
    status: string;
    verdict: string;
    violations?: string[];
    reason: string;
    activeRouter: string;
    routerNarrative?: string;
    contactedOrigins: string[];
    peerReceivedSlyData: Record<string, unknown> | null;
    peerReceivedByokKey: boolean;
    peerOverrodeRouter: boolean;
    receipt: SignedAuditReceipt | null;
    trace: TraceEntry[];
  }

  export const DEMO_SCENARIOS: MeshScenario[];
  export const BYOK_PROVIDERS: ByokProviderDef[];

  export function runProcurementMesh(opts: {
    callerOrigin: string;
    fetchJson: (relPath: string) => Promise<unknown>;
    fetchImpl?: typeof fetch;
    scenario: MeshScenario;
    slyData: Record<string, unknown>;
    routerProfile?: RouterProfile;
    requestPeerConsent: (payload: Record<string, unknown>) => Promise<boolean>;
    requestWriteConfirmation: (proposal: Record<string, unknown>) => Promise<boolean>;
    onTrace?: (entry: TraceEntry) => void;
  }): Promise<MeshRunResult>;
}

declare module '@core/protocol.mjs' {
  export function scrubByokSecret<T>(value: T, secretKey: string): T;
}

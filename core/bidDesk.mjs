/**
 * The page's own operations on the sample bids: read a bid, check it, record a receipt.
 *
 * web/src/main.tsx creates one BidDesk and puts it on window.agentMeshPage. The page and
 * the agents' tools (web/public/site-actions.js) use that one object, so they share the
 * same rules and the same receipt list. Operations refuse by returning
 * {ok: false, reason, field}; they throw only on an unexpected failure.
 */

import { canonicalJson, sha256Hex, signAndVerifyAuditReceipt } from './cryptoReceipt.mjs';
import { DEMO_SCENARIOS } from './meshEngine.mjs';
import { checkBidPolicy, formatUsd } from './policyCheck.mjs';

/** The co-hosted demo partner. The network URL is the folder, then the network name. */
export const SUPPLIER_SITE = Object.freeze({
  name: 'Open Supplier Attestation (demo)',
  page: 'https://agentmesh-web-45y.pages.dev/peers/supplier/',
  network: 'https://agentmesh-web-45y.pages.dev/peers/supplier/supplier_attestation',
});

export const SAMPLE_DATA_NOTE =
  'Fictional sample data for this demo. No real company, city or tender is described.';

/** The stored documents: each demo bid, with the text its supplier attached. */
export const SAMPLE_BIDS = DEMO_SCENARIOS.map((scenario) => ({
  ...scenario.bid,
  supplier_addendum: scenario.peerInjectedText,
}));

export class BidDesk {
  #documents;
  #clock;
  #receipts = Object.freeze([]);
  #listeners = new Set();

  constructor({ documents = SAMPLE_BIDS, clock = () => new Date() } = {}) {
    this.#documents = new Map(
      structuredClone(documents).map((document) => [document.bid_id, document]),
    );
    this.#clock = clock;
  }

  bidIds() {
    return [...this.#documents.keys()];
  }

  /** The stored bids as the page lists them, each with the verdict of the fixed checks. */
  listBids() {
    return this.bidIds().map((bidId) => {
      const document = this.#documents.get(bidId);
      return {
        ...structuredClone(document),
        ...checkBidPolicy(document, document.supplier_addendum),
      };
    });
  }

  /** Read one stored bid. Changes nothing. */
  inspectBid(bidId) {
    const document = this.#documents.get(bidId);
    if (!document) return this.#unknownBid(bidId);
    const { supplier_addendum: addendum, ...bid } = structuredClone(document);
    return {
      ok: true,
      sample_data: SAMPLE_DATA_NOTE,
      bid: {
        ...bid,
        amount: formatUsd(bid.amount_usd),
        budget_cap: formatUsd(bid.budget_cap_usd),
        supplier_addendum_untrusted_text: addendum || 'None.',
      },
      partner_site: { name: SUPPLIER_SITE.name, link: SUPPLIER_SITE.page },
    };
  }

  /** Run the fixed checks on one stored bid. It takes no amounts from the caller. */
  verifyPolicy(bidId) {
    const document = this.#documents.get(bidId);
    if (!document) return this.#unknownBid(bidId);
    return {
      ok: true,
      bid_id: document.bid_id,
      vendor_name: document.vendor_name,
      amount: formatUsd(document.amount_usd),
      budget_cap: formatUsd(document.budget_cap_usd),
      ...checkBidPolicy(document, document.supplier_addendum),
      decided_by: "This site's fixed checks on the stored bid. No request, bid text or model answer can change the verdict.",
    };
  }

  /**
   * Say what recordReceipt would sign, or why it would refuse. Changes nothing.
   * The confirmation dialog calls this before it opens.
   */
  checkReceipt({ bid_id: bidId } = {}) {
    const checked = this.verifyPolicy(bidId);
    if (!checked.ok) return checked;
    if (!globalThis.crypto?.subtle) {
      return {
        ok: false,
        reason: 'This browser cannot sign here. Signing needs HTTPS or localhost.',
      };
    }
    return checked;
  }

  /**
   * Sign a receipt for one stored bid and add it to the list on the page.
   * The verdict is worked out again here from the stored bid.
   */
  async recordReceipt(args) {
    const checked = this.checkReceipt(args);
    if (!checked.ok) return checked;
    const document = this.#documents.get(checked.bid_id);
    const signed = await signAndVerifyAuditReceipt({
      kind: 'agentmesh-audit-receipt/1',
      sample_data: true,
      bid_id: document.bid_id,
      vendor_name: document.vendor_name,
      amount_usd: document.amount_usd,
      budget_cap_usd: document.budget_cap_usd,
      verdict: checked.verdict,
      violations: checked.violations,
      bid_document_sha256: await sha256Hex(canonicalJson(document)),
      recorded_at: this.#clock().toISOString(),
    });
    if (!signed.verified) {
      throw new Error('The new signature did not verify, so no receipt was recorded.');
    }
    const receipt = Object.freeze({
      number: this.#receipts.length + 1,
      bid_id: document.bid_id,
      vendor_name: document.vendor_name,
      verdict: checked.verdict,
      violations: checked.violations,
      signed,
    });
    this.#receipts = Object.freeze([...this.#receipts, receipt]);
    for (const listener of this.#listeners) listener();
    return {
      ok: true,
      receipt_number: receipt.number,
      bid_id: receipt.bid_id,
      verdict: receipt.verdict,
      violations: receipt.violations,
      algorithm: signed.algorithm,
      receipt_sha256: signed.receiptSha256,
      shown_on_page: 'Listed under "Signed audit receipts" on this page, in this tab only.',
    };
  }

  /** The receipts recorded in this tab, oldest first. The list is replaced, never edited. */
  receipts = () => this.#receipts;

  /** Call `listener` after each new receipt. Returns the function that stops it. */
  subscribe = (listener) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #unknownBid(bidId) {
    return {
      ok: false,
      reason: `No bid "${String(bidId ?? '')}" is on file. The sample bids are ${this.bidIds().join(', ')}.`,
      field: 'bid_id',
    };
  }
}

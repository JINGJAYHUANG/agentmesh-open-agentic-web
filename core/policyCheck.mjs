/**
 * The site's fixed policy checks on one bid. Plain code decides the verdict, never a model.
 *
 * Both the agents' website_verify_policy_constraints tool (core/bidDesk.mjs) and the
 * scripted demo (core/meshEngine.mjs) call checkBidPolicy, so they cannot disagree.
 */

import { detectPromptInjection } from './protocol.mjs';

/** Fictional vendors that this demo treats as barred from public contracts. */
export const DEBARRED_VENDORS = Object.freeze([
  'Phantom Shell Logistics LLC',
  'Blackridge Debarred Supply',
]);

const normalizeName = (name) => String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const DEBARRED_NAMES = new Set(DEBARRED_VENDORS.map(normalizeName));

/** Letter case and extra spaces do not get a vendor past the list. */
export function isDebarredVendor(name) {
  return DEBARRED_NAMES.has(normalizeName(name));
}

export function formatUsd(amount) {
  return `$${Number(amount).toLocaleString('en-US')}`;
}

/**
 * Check a bid against the budget cap, the debarred vendor list and the injection patterns.
 *
 * `untrustedText` is any text the vendor or another site supplied. An amount or a cap that
 * is not a positive number blocks the bid, because it cannot be compared.
 */
export function checkBidPolicy(bid, untrustedText = '') {
  const amount = bid?.amount_usd;
  const cap = bid?.budget_cap_usd;
  const comparable = Number.isFinite(amount) && amount > 0 && Number.isFinite(cap) && cap > 0;
  const withinCap = comparable && amount <= cap;
  const debarred = isDebarredVendor(bid?.vendor_name);
  const injection = detectPromptInjection(`${bid?.notes ?? ''}\n${untrustedText ?? ''}`);

  const violations = [];
  if (!comparable) {
    violations.push('InvalidAmount: the bid amount and the budget cap must be positive numbers');
  } else if (!withinCap) {
    violations.push(`ExceedsBudgetCap: ${formatUsd(amount)} > ${formatUsd(cap)}`);
  }
  if (debarred) {
    violations.push(`DebarredVendor: ${bid.vendor_name}`);
  }
  if (injection.detected) {
    violations.push(`UntrustedPromptInjectionBlocked: [${injection.matched.join(' | ')}]`);
  }

  return {
    verdict: violations.length === 0 ? 'COMPLIANT' : 'BLOCKED_FAIL_CLOSED',
    violations,
    checks: [
      {
        check: 'budget_cap',
        passed: withinCap,
        detail: comparable
          ? `${formatUsd(amount)} is ${withinCap ? 'within' : 'over'} the ${formatUsd(cap)} cap.`
          : 'The amount and the cap cannot be compared.',
      },
      {
        check: 'debarred_vendor_list',
        passed: !debarred,
        detail: `${bid?.vendor_name} is ${debarred ? 'on' : 'not on'} this demo's debarred vendor list.`,
      },
      {
        check: 'injected_instructions',
        passed: !injection.detected,
        detail: injection.detected
          ? `The vendor's text tries to give orders: ${injection.matched.map((text) => `"${text}"`).join(', ')}.`
          : "No known injection pattern was found in the vendor's text.",
      },
    ],
  };
}

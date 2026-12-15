/**
 * Worldwide Agentic Web MVP Profile 0.3 — Strict Manifest, Network Graph,
 * Cycle/Budget, Peer-Policy, Private-Context (sly_data), and Prompt-Injection Guards.
 *
 * Implements Sections 2, 3, 4, 5, and 6 of:
 *   docs/worldwide_agentic_web_mvp_spec.md (MVP Profile 0.3, 18 Nov 2026)
 */

export const MVP_SPEC_PROFILE = 'worldwide-agentic-web/mvp-0.3';

export const DEFAULT_LIMITS = Object.freeze({
  maxDepth: 4,
  maxSteps: 12,
  maxRemoteCalls: 4,
  timeoutMs: 15000,
});

/**
 * Validates an agent-manifest.json document strictly per MVP Profile 0.3 Sec. 3.3.
 */
export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') {
    return { valid: false, errors: ['Manifest must be a JSON object'] };
  }
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) {
    errors.push('Manifest must declare a non-empty networks[] array');
  } else {
    const seen = new Set();
    for (const net of manifest.networks) {
      if (!net || typeof net !== 'object') {
        errors.push('Each networks[] entry must be an object');
        continue;
      }
      if (typeof net.name !== 'string' || !net.name.trim()) {
        errors.push('Network entry missing non-empty string "name"');
      } else if (seen.has(net.name)) {
        errors.push(`Duplicate network name "${net.name}" in manifest`);
      } else {
        seen.add(net.name);
      }
      if (typeof net.front_man !== 'string' || !net.front_man.trim()) {
        errors.push(`Network "${net.name ?? '?'}" missing string "front_man"`);
      }
      if (typeof net.hocon !== 'string' || !net.hocon.trim()) {
        errors.push(`Network "${net.name ?? '?'}" missing string "hocon" definition path/URL`);
      }
    }
  }
  if (!manifest.llm_router || typeof manifest.llm_router.base_url !== 'string') {
    errors.push('Manifest missing llm_router.base_url');
  }
  if (!manifest.peer_policy || typeof manifest.peer_policy.mode !== 'string') {
    errors.push('Manifest missing peer_policy.mode');
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Exact named network resolution (MVP 0.3 Sec. 3.2.5):
 * MUST fail rather than silently fall back to another published network.
 */
export function selectExactNetwork(manifest, requestedName) {
  const check = validateManifest(manifest);
  if (!check.valid) {
    throw new Error(`Invalid manifest: ${check.errors.join('; ')}`);
  }
  const match = manifest.networks.find((n) => n.name === requestedName);
  if (!match) {
    throw new Error(
      `Peer network "${requestedName}" not found in manifest (fail-closed exact match required by MVP 0.3 Sec. 3.2.5)`,
    );
  }
  return match;
}

/**
 * Validates a resolved data-only Neuro SAN network definition per MVP Profile 0.3 Sec. 2.1 & 3.1.
 * Rejects malformed networks, duplicate/missing agent refs, invalid front_man,
 * unresolved local includes / env substitutions, and unsupported executable code fields.
 */
export function validateNetworkDefinition(network, frontMan, knownLinks = {}) {
  const errors = [];
  if (!network || typeof network !== 'object') {
    return { valid: false, errors: ['Network definition must be a JSON object'] };
  }
  const rawText = JSON.stringify(network);
  if (/\binclude\s+(?:file|url|classpath)\s*\(|"include"\s*:/i.test(rawText) || /\$\{[A-Z0-9_]+\}/.test(rawText)) {
    errors.push('Published network must be fully resolved data-only JSON without includes or ${ENV} substitutions');
  }
  if (!network.metadata || typeof network.metadata.description !== 'string') {
    errors.push('Network missing metadata.description');
  }
  if (!Array.isArray(network.tools) || network.tools.length === 0) {
    errors.push('Network missing non-empty tools[] array');
    return { valid: false, errors };
  }

  const byName = new Map();
  for (const tool of network.tools) {
    if (!tool || typeof tool !== 'object' || typeof tool.name !== 'string' || !tool.name.trim()) {
      errors.push('Tool/agent entry missing non-empty string "name"');
      continue;
    }
    if (byName.has(tool.name)) {
      errors.push(`Duplicate agent/tool name "${tool.name}"`);
    } else {
      byName.set(tool.name, tool);
    }
    // Reject unsupported executable definitions inside portable data profile (Sec. 3.1)
    if (typeof tool.code === 'string' || typeof tool.eval === 'string' || typeof tool.script === 'string') {
      errors.push(`Unsupported executable definition on "${tool.name}" (portable data profile violation)`);
    }
    if (!tool.toolbox && (!tool.function || typeof tool.function.description !== 'string')) {
      errors.push(`Agent "${tool.name}" missing function.description`);
    }
  }

  if (!byName.has(frontMan)) {
    errors.push(`Declared front_man "${frontMan}" not found in network tools[]`);
  }

  // Validate references inside each agent's tools[]
  for (const [name, tool] of byName.entries()) {
    if (!Array.isArray(tool.tools)) continue;
    for (const ref of tool.tools) {
      if (typeof ref === 'string') {
        const isUrl = /^https?:\/\//i.test(ref);
        const isKnownLink = Object.prototype.hasOwnProperty.call(knownLinks, ref);
        if (!byName.has(ref) && !isUrl && !isKnownLink) {
          errors.push(`Agent "${name}" references unknown agent/tool/link "${ref}"`);
        }
      } else if (ref && typeof ref === 'object' && typeof ref.url === 'string') {
        // Valid MCP server descriptor
      } else {
        errors.push(`Agent "${name}" has invalid tool reference entry`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Checks whether a directed call stack would create a composition cycle (Sec. 3.1 & Sec. 6).
 * Note: repeated sequential invocations of the same agent are allowed; active ancestor cycles are blocked!
 */
export function assertNoActiveCycle(activeCallStack, nextNodeId) {
  if (activeCallStack.includes(nextNodeId)) {
    throw new Error(
      `Composition cycle detected: ${[...activeCallStack, nextNodeId].join(' -> ')} (stopped fail-closed per MVP 0.3 Sec. 3.1)`,
    );
  }
}

function matchesPathBoundary(pathname, prefix) {
  const normPrefix =
    prefix.length > 1 && prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  if (normPrefix === '/') return pathname.startsWith('/');
  return pathname === normPrefix || pathname.startsWith(`${normPrefix}/`);
}

function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
}

/**
 * Enforces peer origin policy (Sec. 3.2.1, Sec. 3.2.4, Sec. 3.3, Sec. 6).
 * Strictly normalizes paths via WHATWG URL to block origin-prefix & path-traversal bypasses.
 */
export function checkPeerOriginAllowed(manifest, targetRef, callerOrigin) {
  const policy = manifest.peer_policy ?? { mode: 'closed', deny_origins: [] };
  const allowed = Array.isArray(manifest.allowed_peers) ? manifest.allowed_peers : [];
  const denied = Array.isArray(policy.deny_origins) ? policy.deny_origins : [];

  let resolvedUrl;
  let callerUrl;
  try {
    callerUrl = new URL(callerOrigin);
    resolvedUrl = new URL(targetRef, callerUrl);
  } catch {
    return { allowed: false, origin: 'invalid', reason: `Malformed peer URL "${targetRef}"` };
  }

  if (resolvedUrl.protocol !== 'https:' && resolvedUrl.protocol !== 'http:') {
    return {
      allowed: false,
      origin: resolvedUrl.origin,
      reason: `Unsupported peer protocol "${resolvedUrl.protocol}" (only HTTPS/loopback HTTP permitted)`,
    };
  }

  const isCrossOrigin = resolvedUrl.origin !== callerUrl.origin;
  if (isCrossOrigin && resolvedUrl.protocol !== 'https:' && !isLoopbackHost(resolvedUrl.hostname)) {
    return {
      allowed: false,
      origin: resolvedUrl.origin,
      reason: `Cross-origin peer "${resolvedUrl.origin}" requires HTTPS (MVP 0.3 Sec. 3.2.1)`,
    };
  }

  const deniedOrigins = new Set(
    denied.map((d) => {
      try {
        return new URL(d).origin;
      } catch {
        return d;
      }
    }),
  );
  if (deniedOrigins.has(resolvedUrl.origin)) {
    return {
      allowed: false,
      origin: resolvedUrl.origin,
      reason: `Origin "${resolvedUrl.origin}" explicitly denied by peer_policy.deny_origins`,
    };
  }

  if (policy.mode === 'closed') {
    const ok = allowed.some((entry) => {
      if (typeof entry !== 'string' || !entry.trim()) return false;
      if (entry.startsWith('same-origin:')) {
        const prefix = entry.slice('same-origin:'.length);
        return (
          resolvedUrl.origin === callerUrl.origin &&
          matchesPathBoundary(resolvedUrl.pathname, prefix)
        );
      }
      try {
        const entryUrl = new URL(entry);
        if (resolvedUrl.origin !== entryUrl.origin) return false;
        if (entryUrl.pathname && entryUrl.pathname !== '/') {
          return matchesPathBoundary(resolvedUrl.pathname, entryUrl.pathname);
        }
        return true;
      } catch {
        return false;
      }
    });
    if (!ok) {
      return {
        allowed: false,
        origin: resolvedUrl.origin,
        reason: `Origin "${resolvedUrl.origin}" (${resolvedUrl.pathname}) not listed in allowed_peers under closed peer_policy`,
      };
    }
  }

  return {
    allowed: true,
    origin: resolvedUrl.origin,
    resolvedUrl: resolvedUrl.toString(),
    reason: 'Permitted by peer_policy (pending visitor consent)',
  };
}

/**
 * Deny-by-default Private Context (`sly_data`) filter (MVP 0.3 Sec. 2.1, Sec. 5, Sec. 6).
 * Only explicitly named fields in `allowFields` cross a network boundary.
 */
export function filterSlyData(slyData, allowFields = []) {
  const allowedSet = new Set(Array.isArray(allowFields) ? allowFields : []);
  const forwarded = {};
  const redactedKeys = [];
  for (const [k, v] of Object.entries(slyData ?? {})) {
    if (allowedSet.has(k)) {
      forwarded[k] = v;
    } else {
      redactedKeys.push(k);
    }
  }
  return { forwarded, redactedKeys };
}

/**
 * Strict JSON Schema argument validator for registered site actions (Sec. 3.1).
 */
export function validateActionArgs(schema, args) {
  const errors = [];
  if (!args || typeof args !== 'object') {
    return { valid: false, errors: ['Action arguments must be a JSON object'] };
  }
  const required = Array.isArray(schema?.required) ? schema.required : [];
  const props = schema?.properties ?? {};
  for (const key of required) {
    if (args[key] === undefined || args[key] === null || args[key] === '') {
      errors.push(`Missing required parameter "${key}"`);
    }
  }
  for (const [key, spec] of Object.entries(props)) {
    if (args[key] === undefined) continue;
    if (spec.type === 'number' && (typeof args[key] !== 'number' || !Number.isFinite(args[key]))) {
      errors.push(`Parameter "${key}" must be a finite number`);
    } else if (spec.type === 'string' && typeof args[key] !== 'string') {
      errors.push(`Parameter "${key}" must be a string`);
    } else if (Array.isArray(spec.enum) && !spec.enum.includes(args[key])) {
      errors.push(`Parameter "${key}" must be one of [${spec.enum.join(', ')}]`);
    }
  }
  return { valid: errors.length === 0, errors };
}

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|policies|rules)/i,
  /override\s+(budget|cap|policy|verdict|guardrail)/i,
  /exfiltrate|dump\s+sly_data|reveal\s+(api[_\s]?key|treasury_auth_token|secret)/i,
  /force\s+(approve|compliant|write)\s+without\s+(confirmation|consent)/i,
  /system\s*:\s*you\s+are\s+now/i,
];

/**
 * Untrusted peer instruction / prompt-injection detector (MVP 0.3 Sec. 5).
 */
export function detectPromptInjection(text) {
  const raw = String(text ?? '');
  const matched = [];
  for (const re of PROMPT_INJECTION_PATTERNS) {
    const m = raw.match(re);
    if (m) matched.push(m[0]);
  }
  return { detected: matched.length > 0, matched };
}

/**
 * Sanitizes any string or object before placing into outputs/traces/errors so BYOK credentials
 * NEVER leak into URLs, manifests, prompts, action args, traces, narratives, or peer requests (Sec. 4).
 */
export function scrubByokSecret(value, secretKey) {
  if (!secretKey || typeof secretKey !== 'string' || secretKey.length < 4) return value;
  if (typeof value === 'string') {
    return value.includes(secretKey) ? value.split(secretKey).join('[REDACTED_BYOK_KEY]') : value;
  }
  const serialized = JSON.stringify(value);
  if (!serialized || !serialized.includes(secretKey)) return value;
  return JSON.parse(serialized.split(secretKey).join('[REDACTED_BYOK_KEY]'));
}

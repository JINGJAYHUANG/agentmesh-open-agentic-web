# AgentMesh — Worldwide Agentic Web MVP Profile 0.3 Civic Procurement Compliance Mesh

**Live Agentic Website:** [https://agentmesh-web-45y.pages.dev/](https://agentmesh-web-45y.pages.dev/) · [Manifest](https://agentmesh-web-45y.pages.dev/agent-manifest.json) · [Well-Known Manifest](https://agentmesh-web-45y.pages.dev/.well-known/agent-manifest.json) · [Co-Hosted Peer Site](https://agentmesh-web-45y.pages.dev/peers/supplier/agent-manifest.json)

> **Submission Prose Notice (Devpost Rule):** This `README.md` contains strictly factual technical specifications, conformance mappings, and test instructions. Any final narrative project description submitted to Devpost must be authored directly by a human participant.

## Technical Overview

**AgentMesh** is a browser-native, zero-server multi-agent system conforming to the **Cognizant AI Lab Worldwide Agentic Web MVP Profile 0.3** (`docs/worldwide_agentic_web_mvp_spec.md`). It demonstrates an autonomous 3-agent **Open Supply-Chain & Civic Procurement Compliance Mesh** executing inside an isolated browser **Web Worker** alongside a co-hosted **Peer Agent Site** (`/peers/supplier/`), with:

- **Zero Server Runtime (`$0.00` Cloudflare Pages static hosting + CORS `_headers`)**
- **Pluggable Inference (Tenet 3):** Works out of the box in **Deterministic Zero-Key Mode (`$0.00`)** plus visitor-controlled **BYO-LLM Router Selection** (`OpenRouter`, `OpenAI`, `Google Gemini OpenAI-Compat`, `Anthropic`, `Local Ollama`) stored exclusively in origin-scoped `localStorage` with 1-click deletion and router-only key isolation.
- **Real WebCrypto Audit Receipts:** Generates canonical `SHA-256` + `ECDSA P-256` signed compliance receipts verified in-browser (including 1-bit tamper rejection).

## MVP Profile 0.3 Conformance Artifacts

| File | Spec Reference | Purpose |
| --- | --- | --- |
| `web/public/agent-manifest.json` | Sec. 3.3 | Primary machine-readable network manifest (`networks[]`, `front_man`, `hocon`, `llm_router`, `allowed_peers`, `peer_policy`, `linking`, `deployment`, `actions`, `execution_limits`) |
| `web/public/.well-known/agent-manifest.json` | Discovery alias | Well-known manifest endpoint matching root manifest |
| `web/public/.well-known/nsdeploy-agent.json` & `agent-mcp.json` | Sec. 3.3 | Static bundle MCP disclosure metadata |
| `web/public/civic_procurement_mesh.network.json` | Sec. 2.1 & 2.2 | Resolved data-only Neuro SAN JSON network (`schema_discovery_agent`, `policy_constraint_verifier`, `crypto_audit_receipt_agent`, local read/write site actions, `allow.to_downstream.sly_data`) |
| `web/public/links.json` | Sec. 3.3 | Symbolic peer-network link map (`supplier_attestation -> ./peers/supplier/supplier_attestation`) |
| `web/public/peers/supplier/*` | Sec. 3.2 | Co-hosted peer agent site (`agent-manifest.json`, `supplier_attestation.network.json`, `links.json`) proving exact network resolution, consent, `sly_data` filtering, and router non-override |
| `web/public/_headers` | Sec. 3.4 | Cloudflare Pages CORS headers (`Access-Control-Allow-Origin: *`) for cross-origin public artifact GETs |

## Section 6 Interoperability & Conformance Verification

```bash
pnpm install
pnpm run verify   # Runs node --test tests/conformance.test.mjs && tsc --noEmit && vite build
pnpm run dev      # Launches local browser workbench at http://127.0.0.1:4195
```

`tests/conformance.test.mjs` verifies all 7 MVP Profile 0.3 Section 6 checks:
1. Manifest, `links.json`, and resolved data-only network validation + exact peer network matching (fail-closed on missing network name).
2. End-to-end deterministic execution + visitor peer consent + user-owned local write confirmation + verified ECDSA P-256 receipt.
3. Visitor BYOK router-only key isolation (0 bytes sent to peers, scrubbed from traces, peer `llm_router` cannot override caller router, missing required key fails closed).
4. Deny-by-default private context (`sly_data`) filtering (`audit_jurisdiction_code` forwarded; `treasury_auth_token` & `bidder_pii_email` stripped).
5. Fail-closed stops for malformed networks (`${ENV}` / executable fields / missing `front_man`), untrusted peer prompt injection, active composition cycles, over-budget step loops, and denied origins.

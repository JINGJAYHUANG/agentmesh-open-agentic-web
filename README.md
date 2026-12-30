# AgentMesh: three agents that check sample public bids

**Live site:** <https://agentmesh-web-45y.pages.dev/> · [Manifest](https://agentmesh-web-45y.pages.dev/agent-manifest.json) · [Network](https://agentmesh-web-45y.pages.dev/civic_procurement_mesh.network.json) · [Demo supplier site](https://agentmesh-web-45y.pages.dev/peers/supplier/)

> **Submission Prose Notice (Devpost Rule):** This `README.md` contains technical facts and test instructions only. Any final narrative project description submitted to Devpost must be authored directly by a human participant.

AgentMesh is a static website with an assistant built in. A visitor asks about four sample procurement bids. Three agents read the bids, run the site's policy checks and record signed audit receipts. The agents run in the visitor's browser on the visitor's own AI provider key.

**All bids, vendors, amounts and supplier records are fictional.**

## The agents

The network is `civic_procurement_mesh`. Its source is `web/public/civic_procurement_mesh.hocon`.

| Agent | Site action it can call | Effect |
| --- | --- | --- |
| `schema_discovery_agent` (talks with the visitor) | `inspect_procurement_bid`: returns a stored bid | read |
| `policy_constraint_verifier` | `verify_policy_constraints`: runs the fixed checks on a stored bid | read |
| `crypto_audit_receipt_agent` | `record_signed_audit_receipt`: signs a receipt and lists it on the page | irreversible, so the visitor confirms it in a dialog |

- **Code decides the verdict, not the model.** The checks are the budget cap, a list of debarred vendors, and known prompt-injection phrases in the vendor's text (`core/policyCheck.mjs`).
- **An action takes only a bid ID.** The site reads the amounts from the stored bid and works out the verdict again before it signs.
- **A receipt** has a SHA-256 digest and an ECDSA P-256 signature made with a new key. The list lives in the open tab and is gone after a reload.

## What leaves the browser

- With a key, the visitor's messages and the bid data the agents read go to the visitor's AI provider. The default is Otari (`https://api.otari.ai/api/v1`). The visitor can choose another one in "AI model settings".
- Any cost goes to the visitor's account with that provider. This site pays for no model and has no key in its files.
- The runtime saves the key in the browser for this site. To remove it, open "AI model settings", then "Advanced settings", select "Delete setup" and close the tab. The open tab keeps its own copy until then.
- The site has no server of its own, and its files contain no analytics code. GitHub Pages serves the files, behind a Cloudflare address.

## Linked site

The front agent can also ask a partner network:

`https://agentmesh-web-45y.pages.dev/peers/supplier/supplier_attestation`

This is a small demo site by the same team, in `web/public/peers/supplier/`. Its one agent answers from four fictional supplier records. Its answers never change a verdict.

The browser runtime asks the visitor before it contacts a partner on another domain. This partner is on the site's own domain, so **on the live site there is no such question**. On any other address, such as `localhost`, the question appears.

To link to this site, use `https://agentmesh-web-45y.pages.dev/civic_procurement_mesh`. The site shares no actions with other sites, so a linked site gets the agents' instructions but not the bids.

## Scripted demo

The page also has a "Scripted demo" that needs no key. It is a script, not an agent, and it uses no model. It runs the same policy checks in a fixed order on bids the visitor can edit, and shows how the script stops on a declined partner, a denied address, a call cycle or too many steps. The partner's reply in it is scripted. Its receipts are separate from the assistant's list.

## Run it

You need Node.js 22 or newer and pnpm.

```bash
pnpm install
pnpm test      # node --test "tests/*.test.mjs"
pnpm build     # type check, then build into web/dist
pnpm dev       # http://127.0.0.1:4195
```

The tests use a scripted model. They need no key and call no provider.

- `tests/agentified.test.mjs` tests the assistant: the network, the actions, the confirmation dialog and the receipts, with the real runtime.
- `tests/conformance.test.mjs` tests the public files and the scripted demo.

## Check it with the challenge's checker

Clone <https://github.com/cognizant-ai-labs/agentic-web>. In that folder, serve the build in one terminal and check it in another:

```bash
node skills/agentify-website/scripts/serve_site.mjs <this repo>/web/dist --port 8080
node conformance/check_site.mjs http://localhost:8080/ --local-site
```

Without a key, the checker answers the model requests from a script. That shows that the page runs its network, not how well a real model answers.

## Change the agents

Edit `web/public/civic_procurement_mesh.hocon`, then build the network file and run the tests:

```bash
cd web/public
node <agentic-web>/skills/agentify-website/scripts/build_network.mjs civic_procurement_mesh.hocon --manifest agent-manifest.json
```

After a change to `agent-manifest.json`, copy it to `.well-known/agent-manifest.json` with each `"./` changed to `"/`. A test compares the two.

## Files

| Path | What it is |
| --- | --- |
| `core/bidDesk.mjs` | The page's own operations: read a bid, check it, record a receipt |
| `core/policyCheck.mjs` | The fixed policy checks |
| `core/cryptoReceipt.mjs` | Signing and checking receipts |
| `core/meshEngine.mjs`, `core/protocol.mjs` | The scripted demo and its guards |
| `web/index.html`, `web/src/` | The page: Vite, React and TypeScript |
| `web/public/site-actions.js` | The three actions the agents can call |
| `web/public/site.js`, `assistant.css` | Starts the assistant and shows the receipt dialog |
| `web/public/agent-manifest.json`, `links.json`, `.well-known/` | Public files that describe the site to other agent sites |
| `web/public/bridge/` | The runtime's bridge page. It shares no actions |
| `web/public/runtime/` | The official browser runtime, unchanged |
| `web/public/_headers` | Headers for a direct Cloudflare Pages deployment. The live site does not use them: its Cloudflare address already adds the CORS header to every file |

## Deploy

Deploy the folder `web/dist` after `pnpm build`, with its hidden folder `.well-known/`. The live site is the `gh-pages` branch of this repository, which also needs an empty `.nojekyll` file. Serve the site over HTTPS: browsers sign receipts only on HTTPS or `localhost`.

## Limits

- The prompt-injection check is a short list of known phrases. New wording can get past it. The budget cap and the vendor list still apply, because no text can change them.
- A valid signature shows that a receipt was not changed. It does not prove who signed it, because each key is new and nothing ties it to a person or an office.
- What the assistant says depends on the visitor's model. The verdicts on the page and in the receipts do not. In 24 test questions to two small local models (7B and 9B), two answers claimed a receipt that did not exist. A receipt exists only if it is in the list on the page.
- The site cannot add, edit, approve or award a bid.

## License

The site is under the MIT License (`LICENSE`). These parts come from Cognizant AI Lab's [agentic-web](https://github.com/cognizant-ai-labs/agentic-web) under the Apache License 2.0 (`web/public/runtime/LICENSE.txt`):

- `web/public/runtime/`, unchanged
- `web/public/site.js`, `web/public/assistant.css`, `web/public/bridge/`, `tests/scripted_model.mjs`, `tests/stub_*.mjs`, `tests/agentified.test.mjs` and the network's shared rules, from its `agentify-website` templates, adapted for this site

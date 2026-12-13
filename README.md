# AidRoute v0.2.1

An open agentic web demo for accessible route planning, built to the Minimum Viable Specification for a Worldwide Agentic Web (MVP Profile 0.3). A **Planner Agent** proposes a walking route; a separate **Evidence/Closure Verification Agent** checks every cited ID against a published fixture before anything is shown; a **Venue Hours peer** on another origin is loaded and run in your own browser only after you agree; and nothing is selected without you confirming it.

Runs entirely in the browser. No backend, no accounts, no analytics, no project-owned API key, zero npm dependencies.

## Synthetic data disclosure

**Harborfield is a fictional city.** Every node, segment, lift, crossing, closure and opening hour in `fixtures/harborfield-v1.json` and `venue/venue_hours.network.json` is invented test data. Do not use it for real navigation. The app collects, stores and transmits **no personal travel data**: choices live in page memory and vanish on reload. The fixture loader refuses any fixture not labelled `"synthetic": true`.

## Published documents (MVP Profile 0.3)

| File | Shape |
| --- | --- |
| `agent-manifest.json` | Reference (nsDeploy) shape: `brand` (string), `about`, `networks[{name, front_man, hocon, description, tags, sample_queries}]`, `llm_router`, `allowed_peers`, `peer_policy` (`mode: "closed"`), `agent_mcp`, `linking` (`nsdeploy-link/v1` exports and imports), `deployment` (`mode: "static"`), `actions` (`version: 1`, `module`, `agentTools`) |
| `aidroute.network.json` | Neuro SAN HOCON as JSON: `metadata`, `llm_config`, `max_steps`, `commondefs`, `link_slots`, `tools`. Front man `aidroute_planner` → `evidence_closure_verifier` (coded `class`), the toolbox site actions `website_get_route_graph` / `website_get_status` / `website_get_user_constraints`, and the link slot `harborfield_venue_hours`. `allow.to_downstream.sly_data: []` denies private context to peers. No `model_name`: the caller's router picks the model. |
| `links.json` | `{ "version": 1, "networks": { "aidroute": { "harborfield_venue_hours": "./venue/harborfield_venue_hours" } } }`. Per section 3.2 the final path component is the network name and the folder before it holds the peer's `agent-manifest.json`. |
| `venue/agent-manifest.json`, `venue/venue_hours.network.json` | Peer site: network `harborfield_venue_hours`, front man `venue_hours_agent`, and a data-only table agent whose instructions carry the published hours, so any runtime can answer it without code. Purpose `venue-hours-lookup`. |
| `runtime/site-actions.js` | Exports `registerActions` (nsDeploy actions protocol v1): the three read actions register as `local-only` reads. The write action `website_select_route` is never an agent tool. |
| `_headers`, `venue/_headers` | `Access-Control-Allow-Origin: *` on the public agent files only; strict CSP, `Referrer-Policy: no-referrer`, `nosniff` everywhere |

The runtime validates all of these fail-closed. The JSON Schema subset it uses rejects unknown keywords, so a document cannot rely on a check that is silently skipped.

## How peer loading works (section 3.2)

1. You press **Venue hours**. AidRoute resolves `links.json` → `harborfield_venue_hours` and checks the result against `allowed_peers`. A peer outside the list stops here with a visible error and nothing is fetched.
2. A page-owned dialog names the peer's origin and the purpose. If you decline, nothing is fetched.
3. After consent, two plain `GET`s (no cookies, no referrer, no custom headers, no redirects, 64 KB cap) fetch the peer's `agent-manifest.json` and the network named **exactly** `harborfield_venue_hours`. The peer's `peer_policy` must accept this caller's origin and purpose.
4. The peer network is validated. Peers may only use data-only table agents: no site actions, no coded tools, no verifier.
5. It runs **in this tab with your router**. The peer's `llm_config` and `llm_router` are ignored. The step budget is the smaller of the caller's and the peer's `max_steps`. Private context (`sly_data`: access needs, selected route) reaches the peer only if the caller's front man allowlists a key, and secret-like keys can never be allowlisted. The venue ID never leaves the tab.

Composition cycles (`aidroute → harborfield_venue_hours → aidroute`), depth over `peer_policy.max_depth`, step budgets, invalid networks and denied origins all stop with a named error code.

## No-Key Guided Conformance Tour

1. **Live planning**: Central Station → Maritime Museum, step-free, via the footbridge lifts (400 m).
2. **Lift closure reroute**: lift `L-BRIDGE-E` is reported out of service; the verified reroute goes via Old Market and Lantern Park (660 m).
3. **Venue hours, with consent**: hours come back cited `VH-MUSEUM-2026W50`, with "private context shared: none".
4. **Venue refusal**: the bandstand has not published hours (`not_published`). The route is untouched.
5. **No suitable route**: Gull Point Observatory is reachable only by cliff steps (`S-MUSEUM-OBS-STEPS`) or a closed path (`C-CLIFF-PATH`). The app says so and cites both.

### Live Browser Agent (optional, bring your own key)

Enter any OpenAI-compatible chat completions endpoint, model and key. The system prompt is the front man's `instructions` from `aidroute.network.json`, with `commondefs.replacement_strings` applied. The key lives only in a page variable (no storage, cookies, URL or form `name`), is sent only as the `Authorization` header to the endpoint you entered, is never given to peer code, and is redacted from traces. The model's plan must still pass the verifier; if it fails, the built-in planner answers and the page says why. Many hosted providers block browser (CORS) calls, so a local OpenAI-compatible server is the easiest test.

## Trust and Interop Inspector

A side drawer (keyboard and screen-reader operable, native modal `<dialog>`) that shows:

1. **The agent network in this tab**: the front man, how each tool is classified, where the peer link resolves to, and the published JSON.
2. **Cited IDs in the last plan**: each cited ID looked up in the fixture, plus the verifier's verdict and check count.
3. **What left this tab for a peer**: every request the runtime actually sent, with its fetch options as issued (method, `credentials: omit`, `no-referrer`, `redirect: error`, extra headers, body bytes). Below it, the number of private values found in that traffic: your key if one is held, route start and end, selected plan, venue IDs.
4. **Try to break it**: one button serves six tampered copies of the venue peer from a pretend origin inside the tab: a look-alike network name, smuggled executable code, a grab for this page's private site action, a self-loop, a 70 KB manifest, and a link swapped to an origin outside `allowed_peers`. A seventh case offers the peer your access needs and an API key. Consent is granted for every run, so the runtime has to stop each one by itself. Expected result: 7 of 7 stopped, 0 private-context fields forwarded.

## Accessibility

WCAG 2.2 AA intent: every checkbox, radio, button, link and `summary` is at least 24 × 24 CSS px (2.5.8); full keyboard use with a visible 3 px focus ring; landmarks (`header`, `main`, labelled `section`s, `footer`); `aria-live` announcements for results, consent outcomes and errors; `prefers-reduced-motion` and `forced-colors` support; map labels placed per node so none overlap or clip at 390 px. The v0.2.1 inspector was rechecked in Chromium at 390 px and 1280 px: 0 px horizontal overflow, no target under 24 × 24 px, opened and run with the keyboard only, Escape closes it and focus goes back to the button that opened it, results announced in a `role="status"` region. It has not yet been checked with a screen reader or tested with disabled users.

## Run locally

```sh
python3 -m http.server 8000          # open http://localhost:8000/
```

Two origins locally: serve `venue/` from a second port and build with it as the peer, or just run the interop test below.

## Test

```sh
node --test tests/conformance.test.mjs         # schemas, routing, verifier, 7 interop checks, secrets, write gate, build
node --test tests/cognizant-ref-loader.test.mjs  # AidRoute's files loaded by Cognizant's own hocon.js, kernel.js and actions.js
node --test tests/two-origin-interop.test.mjs  # two real HTTP servers: 127.0.0.1 (primary) and localhost (peer)
```

`tests/cognizant-ref-loader.test.mjs` imports `.cognizant-ref/hocon.js` and `.cognizant-ref/kernel.js` as supplied. It checks that both networks parse and pass the reference validator, that each tool gets the intended reference classification (`toolbox`, `link`, data-only `agent`), and that no `model_name` is pushed down to any agent. It also checks that the `PEER_URL` build's link resolves to the venue manifest under a closed peer policy, and that `registerActions` registers through the reference `ActionRegistry`. `kernel.js` needs three modules that were missing from the supplied bundle; they are vendored unmodified from the public nsdeploy repository (see `.cognizant-ref/PROVENANCE.md`). `.cognizant-ref/` is never copied into `dist/`.

The interop test needs permission to listen on loopback; where that is forbidden it reports every test as skipped with the reason.

## Build and deploy

```sh
node scripts/build.mjs dist                                         # same-origin peer at /venue/
PEER_URL=https://aidroute-venue.pages.dev/ node scripts/build.mjs dist   # peer on its own origin
```

The build is deterministic (sorted paths, SHA-256 per file, no timestamps) and under 300 KB. `PEER_URL` (the peer's site base, ending in `/`) rewrites `links.json` to `<PEER_URL>harborfield_venue_hours` and sets `allowed_peers` in the output only.

## Known limits with the nsDeploy reference runtime

- **Co-hosted build:** the source `links.json` and `allowed_peers` are relative (`./venue/…`). AidRoute's runtime resolves them; the reference `resolveLink` accepts only absolute URLs. Use the `PEER_URL` build for anything the reference loader will read.
- **AidRoute as a top site inside nsDeploy:** the network validates and its site actions register, but AidRoute publishes no LLM router (`llm_router` has no `base_url`, since the default planner is deterministic), and the verifier is a coded `class` with no published coded-tool bundle. Running AidRoute's planner inside nsDeploy would need both. As a **peer**, the venue network is fully data-only and needs neither.
- The reference `engine.js` and `runner.js` import modules that are not in the supplied bundle, so the test restates the few lines of their logic it relies on (closed-mode `manifestAllowsPeer`, `_loadPublishedLinks`, `websiteToolRefusal`) and cites them inline. Deployment commands for Cloudflare Pages and GitHub Pages are in `DEVPOST_SUBMISSION.md`.

## Security model in one paragraph

Every published document is schema-validated at load; anything unexpected stops the app with a message. Planner output (built-in or LLM) is untrusted until the verifier accepts it. Peers are contacted only after consent, only inside `allowed_peers`, only by credential-less GETs, and their networks run as data in the caller's browser with the caller's router, so a peer can neither see the key nor choose the model. The only write action needs a verified plan and a strict `true` from the page's own dialog.

## Changes in v0.2.1 (reference-loader compatibility)

Each fix below comes from loading the v0.2.0 files with Cognizant's own `hocon.js` and `kernel.js`:

- **Peer reference.** In v0.2.0 the front man listed `/harborfield_venue_hours`. The reference parses a leading `/` as a path on the caller's own origin, so it would have fetched AidRoute's own manifest and found no such network. The peer is now the link slot `harborfield_venue_hours`, and `links.json` binds it to `…/venue/harborfield_venue_hours` (section 3.2).
- **Site actions.** These were `class: "site_actions.call"`, which the reference classes as coded tools that need a coded-tool bundle. They are now `toolbox: "website_*"` site actions. The manifest `actions` changed from an array to `{version: 1, module, agentTools}`, and `site-actions.js` now exports `registerActions`.
- **Model name.** `llm_config.model_name: "caller_router"` was pushed down to every agent by the reference filter chain and would have been sent to the caller's router as a model name. Removed.
- **Venue table.** `declarative.table_lookup` was a coded class to the reference. It is now a data-only agent whose instructions contain the published table through `commondefs`.
- **Manifest shapes.** `brand` is now a string (details moved to `about`), `linking` is the `nsdeploy-link/v1` object, `deployment.mode` is `"static"` (so the reference skips its dynamic links POST), and `peer_policy.mode` is `"closed"`.
- **New:** the Trust and Interop Inspector, and `tests/cognizant-ref-loader.test.mjs`.

## Changes in v0.2.0

- Documents moved to the MVP Profile 0.3 shapes (manifest, Neuro SAN HOCON JSON, `links.json` version 1).
- The peer is no longer a script in a hidden iframe answering `postMessage`. It is two JSON files fetched over CORS and run locally, so no peer code runs and the peer never learns which venue you asked about.
- Site actions are named `website_*`. `venue/venue-service.js` and `venue/venue-hours.network.json` are gone.

## AI-assistance disclosure

This prototype was written with substantial help from AI coding assistants, then checked by the automated suites in `tests/` and browser runs. The optional live agent path uses a model chosen and paid for by the visitor; the default tour uses no AI model.

## Independent viability note

*Author's own assessment, not market research.* Mainstream maps and open projects (Wheelmap, OpenRouteService's wheelchair profile) already offer accessible routing. What is rarer is checkable routing: each claim tied to a citable record, live lift and closure status treated as first-class, and an honest "no suitable route" instead of a confident wrong one. The plausible path is a component and data contract for venues, transit operators and councils that already hold lift and closure data. Not solved here: real, timely lift feeds; liability; audits with disabled users; LLM cost on the live path. All code and data are original and MIT-licensed; no third-party map data, brands or assets.

## Licence

MIT. See `LICENSE`.

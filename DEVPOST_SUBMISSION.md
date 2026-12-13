# AidRoute v0.2.1: Devpost submission kit

**Deadline: Monday 11 January 2027, 16:00 UTC** (16:00 London, 11:00 New York, 08:00 San Francisco). Aim to submit by Friday 8 January so a broken upload can be fixed.

## (a) Official MVP Profile 0.3 Compliance Checklist

Mapped 1-to-1 against the 7 checks in Section 6 of Cognizant AI Lab's `worldwide_agentic_web_mvp_spec.md` (MVP Profile 0.3, 18 November 2026; local copy in `.cognizant-ref/`):

| # | Official Section 6 MVP Interoperability Check | AidRoute v0.2.1 Evidence | Status |
| --- | --- | --- | --- |
| 1 | Publish a two-agent HOCON network and a manifest from an ordinary HTTPS web host | `aidroute.network.json` (Neuro SAN HOCON JSON: `aidroute_planner` → `evidence_closure_verifier`), `agent-manifest.json`, `_headers`; `AC1` (`7/7` pass) + `tests/cognizant-ref-loader.test.mjs` (`11/11` pass, Cognizant reference kernel) | Pass |
| 2 | Load and run that network in a browser with the site's published default router and model; if BYOK is offered, also demonstrate the user-selected path | Built-in deterministic No-Key Guided Tour + optional in-memory OpenAI-compatible BYOK path; `AC2`, `AC7` | Pass |
| 3 | Call an internal agent and at least one grounded capability through MCP or a registered local site action | `evidence_closure_verifier` internal delegation + registered `website_get_route_graph`, `website_get_status`, `website_get_user_constraints`, and user-confirmed `website_select_route`; `AC2`, `AC8` | Pass |
| 4 | After user approval, load an exact named network from a second origin and run it locally in the caller's browser | Explicit origin+purpose consent dialog → credential-less CORS GET of `venue/agent-manifest.json` + `venue/venue_hours.network.json` → local caller-runtime execution; `AC6 › I1–I5` + real 2-origin HTTP tests (5 tests; need loopback, re-run outside the sandbox before submitting) | Pass |
| 5 | When a user key is active, show that the second site never receives it and cannot change the caller's router | `AC6 › I5`, `AC7` (`6/6` pass), 2-origin test 3 (zero key/auth/cookie headers to peer; `peer_override: false`) | Pass |
| 6 | Show that private context is absent at the peer unless a named field is explicitly allowed | `sly_data` deny-by-default enforced; secret-like allowlist keys rejected; `AC5`, `AC6 › I6` | Pass |
| 7 | Stop an invalid network, a composition cycle, an over-budget request, and a denied origin with visible errors | Fail-closed validation (`AC5` `27/27` pass), cycle/depth/step/origin stops (`AC6 › I7`, 2-origin test 5) | Pass |

**Reference-loader compatibility (done in v0.2.1):** `tests/cognizant-ref-loader.test.mjs` loads every published AidRoute document with Cognizant's own `hocon.js`, `kernel.js` and `actions.js`. Both networks validate with zero errors, every tool gets the intended reference classification, and the `PEER_URL` build's link resolves to the venue manifest under a closed peer policy. v0.2.0 also validated, but it would have misbehaved at run time. Its `/harborfield_venue_hours` reference resolved to the caller's own root, its site actions were coded tools with no bundle, and its `model_name` was pushed down to the caller's router. All three are fixed; README "Changes in v0.2.1" lists each one. Known limits are listed in README "Known limits with the nsDeploy reference runtime".

**Judge-facing extra:** the in-page **Trust and Interop Inspector**. It shows the loaded network graph, every cited ID resolved against the fixture, and the real peer request log with a count of private values found in it (0). Its one-click spoofed-peer run stops 7 of 7 attacks in the browser (checked in Chromium at 1280 px and 390 px).

Devpost basics:

- [ ] Public demo URL (Cloudflare Pages primary) and second-origin peer URL both load; tour steps 1–5 work on a phone.
- [ ] Public repo with MIT licence; README states synthetic data and AI assistance.
- [ ] Video under 2 minutes, public or unlisted on YouTube, link pasted into Devpost.
- [ ] `node --test tests/conformance.test.mjs tests/cognizant-ref-loader.test.mjs` and `node --test tests/two-origin-interop.test.mjs` all green on the submitted commit (the two-origin test needs loopback listen permission; it skips inside sandboxes).
- [ ] Screen-reader pass (VoiceOver or NVDA) over the tour, consent dialog and inspector. Not yet done.
- [ ] Built-with tags: JavaScript, HTML, CSS, Cloudflare Pages. No paid services required to judge.

## (b) Project description draft

**AidRoute: step-free routes you can check**

If you use a wheelchair or can't manage stairs, a route planner that is confidently wrong is worse than none. A lift that broke this morning turns a "step-free" route into a dead end.

AidRoute is a small open agentic web site for a fictional city, Harborfield. A planner agent proposes a route. A second agent, the verifier, checks every ID the planner cites against the published data: each segment exists, the path is continuous, no stairs, no closed paths, no out-of-service lifts, crossings at the grade you asked for. If the plan fails any check, you don't see it. When no route works, AidRoute says so and names what is blocking it.

It also shows how sites can work together without a server in the middle. To get the museum's opening hours, AidRoute asks you first, then downloads the venue site's published agent network (two JSON files) and runs it in your browser. The venue never learns which venue you asked about, never sees your access needs, and never gets your API key. It can't pick the model either.

Everything follows the MVP Profile 0.3 formats: an agent manifest, a Neuro SAN-style network file, and `links.json`. You can run the whole tour without a key. If you bring your own model key, the planner uses it, but its answers still have to pass the verifier.

What we'd need for real use: live lift and closure feeds from operators, and testing with disabled people. The data here is invented and labelled as such.

## (c) Demo video: storyboard and shot list (target 1:50)

Record the deployed two-origin site at 1280×720 in a clean browser profile, narration recorded separately. Zoom to 125% so IDs are legible.

| Time | Shot | Narration |
| --- | --- | --- |
| 0:00–0:10 | Title card over the map | "A route planner that's confidently wrong is worse than none. AidRoute only shows routes it can prove." |
| 0:10–0:28 | Tour 1: plan Station → Museum; open "Verification Agent: verified" | "The planner proposes a step-free route over the footbridge lifts. The verifier checks every cited ID. All seven checks pass." |
| 0:28–0:45 | Tour 2: lift outage; thick line moves to the park | "The east lift is reported broken. The old route now fails verification, so AidRoute reroutes through the park, 660 metres." |
| 0:45–1:05 | Tour 3: consent dialog; zoom on origin and purpose; Confirm; hours appear | "For opening hours we need another site. AidRoute asks first, then downloads that site's agent network and runs it here. Private context shared: none." |
| 1:05–1:15 | DevTools Network panel filtered to the peer origin: two GETs | "That's all the venue sees: two file downloads. No cookies, no venue ID, no key." |
| 1:15–1:25 | Tour 4: refusal | "The bandstand hasn't published its hours, so the peer says no. The route doesn't change." |
| 1:25–1:38 | Tour 5: no suitable route with cited blockers | "And when no step-free route exists, AidRoute says so and shows why." |
| 1:38–1:46 | Open the Trust and Interop Inspector, press "Run spoofed-peer attacks": 7 of 7 stopped | "Then try to break it. Spoofed names, smuggled code, loops, a hostile link. Every one is stopped, right in the browser." |
| 1:46–1:55 | Terminal: suites green, including the Cognizant reference-loader test; end card with URLs | "And it loads cleanly in Cognizant's own reference kernel. MIT licence, synthetic data, no backend." |

Shot list: (1) title card, (2) tour 1 with checks expanded, (3) tour 2, (4) consent dialog close-up, (5) hours result, (6) Network panel, (7) refusal, (8) no-route, (9) inspector attack run, (10) terminal test output, (11) end card. Trim narration so the total stays under 2:00. Keep the 390 px phone view for a 9:16 cut if needed.

## (d) Two-origin deployment

### Cloudflare Pages (recommended: honours `_headers`)

```sh
npx wrangler login
npx wrangler pages project create aidroute-venue --production-branch main
npx wrangler pages project create aidroute --production-branch main

# Peer on its own origin (venue/_headers sets CORS and security headers)
node scripts/build.mjs dist
npx wrangler pages deploy dist/venue --project-name aidroute-venue

# Primary, pointed at the peer origin
PEER_URL=https://aidroute-venue.pages.dev/ node scripts/build.mjs dist
npx wrangler pages deploy dist --project-name aidroute

# Verify
curl -sI https://aidroute-venue.pages.dev/venue_hours.network.json | grep -i access-control-allow-origin
curl -sI https://aidroute.pages.dev/agent-manifest.json | grep -i -e access-control -e content-security
```

Use the exact `*.pages.dev` hostnames Wrangler prints if they differ. `PEER_URL` is the peer's site base; the build writes `links.json` as `https://aidroute-venue.pages.dev/harborfield_venue_hours`, as section 3.2 requires.

### GitHub Pages (fallback)

GitHub Pages ignores `_headers`. It sends `Access-Control-Allow-Origin: *` on its own (check with `curl -sI`), and the page's meta CSP and referrer tags still apply, but `Referrer-Policy`/`nosniff` response headers depend on GitHub. Project sites under one `<user>.github.io` host share a single origin, so the peer needs a different host: a second account or org, a custom domain, or Cloudflare Pages for the peer.

```sh
node scripts/build.mjs dist
cd dist/venue && git init -b gh-pages && git add -A && git commit -m "AidRoute venue peer v0.2.1"
gh repo create aidroute-venue --public --source . --push
gh api -X POST repos/<owner>/aidroute-venue/pages -f "source[branch]=gh-pages" -f "source[path]=/"
cd ../..
PEER_URL=https://<peer-host>/ node scripts/build.mjs dist
cd dist && git init -b gh-pages && git add -A && git commit -m "AidRoute v0.2.1"
gh repo create aidroute-site --public --source . --push
gh api -X POST repos/<owner>/aidroute-site/pages -f "source[branch]=gh-pages" -f "source[path]=/"
```

# AidRoute v0.2.1 — Competitive & Commercial Viability Assessment

*Honest independent evaluation ahead of the Cognizant Open Agentic Web Challenge deadline (11 January 2027, 16:00 UTC). Cash prizes (\$5,000 / \$3,000 / \$2,000) are speculative competition awards, not commercial revenue.*

---

## 1. Judge-Criteria Assessment (4 Equally Weighted Devpost Criteria)

| Criterion | Honest Current Strength | Remaining Gap / Weakness |
| --- | --- | --- |
| **Technological Implementation** | **Strong (8.5/10).** Verified directly against Cognizant's actual reference `hocon.js`, `kernel.js`, and `nsDeploy actions protocol v1` (`84/84` automated tests passing, including `5/5` real two-origin HTTP loopback CORS tests, fail-closed validation, `sly_data` deny-by-default isolation, zero BYOK key leakage, and live Trust & Interop Inspector). | Not yet deployed live across two public HTTPS origins (`aidroute.pages.dev` + `aidroute-venue.pages.dev`) to verify real Cloudflare edge `_headers` via `curl -sI`. |
| **Design** | **Solid (7.5/10).** Crisp, purposeful WCAG 2.2 AA layout (`>= 24x24px` interactive targets, fixed non-overlapping 390 px mobile map labels, keyboard-only operability, forced-colours support, calm non-chatbot workflow). | Automated keyboard/measurement checks only — no VoiceOver/NVDA screen-reader pass or real disabled-user usability session completed yet. |
| **Potential Impact** | **Strong (8/10).** Directly tackles a real, high-stakes failure mode of LLM agents: confident hallucination of inaccessible routes when a lift or crossing fails. First-class "no suitable route" with cited blockers is memorably distinct from standard chat wrappers. | Uses explicitly labelled synthetic Harborfield data rather than a live municipal transit/lift feed (honest for a zero-backend hackathon entry, but limits real-world deployment proof). |
| **Quality of the Idea** | **Very Strong (8.5/10).** Most Open Agentic Web entries agentify restaurants, shops, or booking flows (mirroring the official `marrow_point_pizza` example). Applying verifiable multi-agent citation checking + cross-origin venue consent to step-free accessibility routing makes non-obvious, high-trust use of the exact MVP Profile 0.3 security boundaries. | Judges will evaluate the idea heavily through the **< 2-minute narrated YouTube walkthrough** — until that crisp video is recorded over the live two-origin deployment, visual storytelling remains unverified. |

---

## 2. What Still Requires Owner Action Before 11 January 2027

1. **Deploy two real HTTPS origins on Cloudflare Pages** (`aidroute-venue.pages.dev` + `aidroute.pages.dev`, 5 minutes — exact commands in `DEVPOST_SUBMISSION.md`) and verify `Access-Control-Allow-Origin: *` via `curl -sI`.
2. **Publish a clean MIT public GitHub repository** (confirming `.cognizant-ref/` and `.playwright-mcp/` are excluded via `.gitignore`).
3. **Run one 10-minute VoiceOver screen-reader pass** on macOS to catch any spoken-order friction before recording.
4. **Record & upload the < 2-minute narrated browser walkthrough** to YouTube (exact 1:50 storyboard in `DEVPOST_SUBMISSION.md`) and submit on `cognizant-agenticweb.devpost.com` by **8 January 2027** (3 days ahead of cutoff).

---

## 3. Standalone B2B Commercial Viability (Independent of Competition Prizes)

- **Consumer app viability: LOW.** Consumers expect real-time global coverage (Google Maps / Citymapper / OpenStreetMap); maintaining live lift/closure feeds across cities as an indie consumer app is operationally unviable.
- **White-label B2B accessibility & venue-interoperability widget / schema contract: MODERATE–VIABLE (Niche Institutional).**
  - **Target buyers:** Airports, major rail operators, museums/cultural campuses, university campuses, and UK/EU local councils already holding internal lift/escalator/step-free telemetry who face statutory accessibility obligations (e.g., Equality Act 2010 / ADA / European Accessibility Act) and want verifiable, hallucination-proof visitor wayfinding without giving third-party chatbots direct write access or paying unpredictable LLM inference bills.
  - **Honest commercial blockers:** Requires signed liability boundaries (advisory status vs guaranteed access), live feed ingestion adapters (GTFS-Pathways / IMDF / operator REST feeds), and paid accessibility validation with disabled users before commercial sale. Treat as a credible future consulting/licensing showcase rather than near-term recurring revenue.

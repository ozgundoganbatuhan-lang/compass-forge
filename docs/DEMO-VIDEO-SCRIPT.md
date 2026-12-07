# Demo video script (target 3:30; everything a judge needs is in the first 3:00; Devpost limit is under 5 minutes)

**Story:** the bill drops only when a signature verifies, and every number can be re-checked outside Jira. **The first 20
seconds carry the differentiator:** a tampered passport is refused, and an auditor re-checks the whole report offline.

Devpost rule: under 5 minutes, public on YouTube, shows the app running on Atlassian, no third-party trademarks or
copyrighted music without permission. Judges need not watch past 3:00, so nothing essential comes after it. Record at 1080p
in the presenter's own voice, or with a disclosed synthetic voice: the 2026 rules do not restrict synthetic narration
(checked 7 Dec 2026). The rendered v1 (Charon, Google Cloud TTS) is described in `docs/video/cbam-v1-script.md`.

**Before recording**
- Panel scenes: fictional KAN-1 hot-rolled coil (`CN: 7208 51 20 / Origin: TR / Tonnes: 100 / Quarter: 3`), no key, no
  evidence, no open request at the start. KAN-2 green coffee (`CN: 0901 11 00 / Origin: Brazil`) for the optional tail.
- Verifier scenes: `node scripts/make-demo-pack.mjs` only if `src/lib` changed (the committed demo packs match the current
  engine), then open `verifier/index.html` from the file system. On a deployed site, use **Download audit pack** instead.
- Wow scene: **variant A** (real Rovo chat on the Forge demo site, only once it has really run there; setup with
  `node scripts/live-demo.mjs keys|seed|answer`) or **variant B** (default today: `npm run demo:harness`,
  http://127.0.0.1:4789, the yellow *Local harness* banner stays in view and the voice-over says so).
- Mask real names (*Demo Admin* only), no personal e-mail on screen. Say dates as absolute dates. Pause on each number.

| Time | Screen | Shot ref. | Voice-over (full text in `docs/video/narration.txt`) |
|---|---|---|---|
| **0:00–0:20** | Cold open. KAN-1 Supplier evidence tab: the tampered file → **DIGEST_MISMATCH**, card back to €10,990.13. Cut to `verifier/index.html` with `audit-pack-KAN-edited.json`: red *Not consistent*, the KAN-1 row | 12, 48 | The hook: a lowered number is refused in Jira, and an outside auditor catches it too, without Jira. |
| 0:20–0:42 | KAN-1 description lines, then the panel: HIGH, €10,990.13, €109.90/t, trajectory | 01 | Deterministic card from the issue, every line linked to the regulation. |
| 0:42–1:02 | `passport/index.html`: Generate signing key (QR + fingerprint), fill in, **Sign carbon passport**, download | 30 | The supplier side: key in the browser, signed file, no server. |
| 1:02–1:20 | Supplier keys tab: register; Supplier evidence tab: attach → all checks pass, €10,990.13 → €4,233.31; Audit chain: intact | 06, 07, 08, 10 | Registered key, digest, signature, dates, binding: the bill drops; every step in the hash chain. |
| **1:20–2:15** | **Wow scene.** Agent (variant A: Rovo chat; B: harness pane): *"Cut our CBAM bill for project = KAN"* → plan (€242,100.10 now, €35,509.73 mark-up paid for missing data, 7 shipments) → **Yes** → 7 sub-tasks. Bill tracker, **Live evidence intake** on: rebar verifies, counter rolls down; aluminium plate → red **DIGEST_MISMATCH**, counter does not move; then down to €125,160.41 | 41, 42, 43, 44, 45 | The agent plans and asks; only a verified signature moves the bill. Variant B states the harness in one sentence. |
| **2:15–2:50** | Project page **CBAM quarter report** → **Download audit pack** (variant B: `demo/audit-pack-KAN.json`) → `verifier/index.html`: green *Consistent: all 11 shipments match*, fingerprints table. Then the edited pack: the KAN-1 mismatch lines and the €6,756.82 total gap | 33, 47, 48 | The report leaves Jira as an audit pack; a broker re-runs signatures, chains and the engine offline. Fingerprints are the one thing to compare by hand. |
| 2:50–3:00 | End card: "The bill drops only when a signature verifies. Every number can be re-checked." + repo URL | — | Story line. |
| 3:00–3:30 | Optional tail: KAN-2 coffee EUDR card (in scope, standard risk, 30 December 2026); `manifest.yml` (`rovo:agent`, 10 actions, `rovo:skill`, `rovo:mcp`); terminal `npm test` (79 passed), `npm run test:e2e` (2 passed) | 04 | EUDR; ten deterministic tools for Rovo and MCP; what is tested; Rovo live status (variant B). |

## Variant A vs B for the wow scene (1:20–2:15)

- **Variant A (only if live-tested).** Real Rovo chat on the Forge demo site and the deployed **CBAM bill tracker** page.
  Read the euro figures from the screen, never from this script; use the *Variant A* paragraphs in `narration.txt`.
- **Variant B (default today).** The local harness window with its banner: real CBAMVault code against an in-memory Jira,
  fictional data; the left pane replays the two action calls a Rovo agent makes. Do not crop the banner.

**Recording tips:** browser zoom 110 % for Jira scenes (the harness is designed for 1600×960), let the counter animation
finish before cutting, and keep the verifier at 100 % zoom so the mismatch lines are readable.

# CBAMVault for Jira: signed carbon evidence on every shipment

**CBAM cost and EUDR scope on the Jira issue, from official EU defaults or supplier evidence that is verified with Ed25519,
and replaced by defaults the moment it is tampered with. Every number can be re-checked outside Jira.**

**The problem.** Since 1 January 2026, EU importers of steel, aluminium, cement, fertilisers and hydrogen owe CBAM
certificates. Without verified supplier data they pay on EU default values plus a mark-up that rises from 10 % to 30 %
(2026 → 2028). By January 2026 more than 4,100 declarants were authorised, and the 50 t threshold keeps over 99 % of
emissions in scope, so the remaining importers carry nearly all the cost. The supplier follow-up already lives in Jira; the
numbers and the evidence did not.

![Signed evidence verified: the bill drops from €10,990.13 to €4,233.31](docs/screenshots/08-calculate-signed-basis-KAN-1.jpg)

## Try it in 3 steps

**Without a Jira site (2 minutes):**

1. `npm install && npm test` → **79 tests** pass: engine figures pinned to EUR-Lex and to the Commission's own worked excerpt
   (Guidance No. 4), trust layer, report, passport, the bill flow end to end against an in-memory Jira, audit pack.
   `npm run test:e2e` adds 2 browser tests.
2. Open `verifier/index.html`, load `demo/audit-pack-KAN.json` → *Consistent: all 11 shipments match the report* (10 CBAM
   shipments plus one EUDR coffee shipment). Load `demo/audit-pack-KAN-edited.json` → *Not consistent*: KAN-1
   verified → DIGEST_MISMATCH, €4,233.31 → €10,990.13.
3. `npm run demo:harness` → http://127.0.0.1:4789 runs the real `src/index.js` bill tracker against an in-memory Jira
   (labelled on screen; it is not Rovo). Ask *"Cut our CBAM bill"*: the plan shows **€242,100** now for 10 CBAM shipments,
   €35,509.73 of it default mark-up paid only because data is missing, 7 suppliers to ask. Let the suppliers answer: the
   bill drops per verified passport, a tampered one is rejected in red, and it ends at **€125,160**.

![Local harness: the bill drops only when a supplier's signed passport verifies](docs/screenshots/45-bill-after-signed-passports.jpg)

**On a Jira site with the app installed** (installation link on the Devpost page): create an issue with
`CN: 7208 51 20` / `Origin: TR` / `Tonnes: 100` / `Quarter: 3`, open **CBAMVault** from the issue's apps menu →
**risk high · €10,990.13 · €109.90/t · EU default values**; register the demo supplier key and paste
`demo/evidence-steel-any-issue.json` → **VERIFIED, €4,233.31**; paste the tampered file → **DIGEST_MISMATCH**, back to
€10,990.13. The full step-by-step judge tests are in [docs/DETAILS.md](docs/DETAILS.md#for-judges-5-minutes).

## Proof

| Claim | Evidence |
|---|---|
| Matches all **12,540** official default-value rows (Impl. Reg. 2025/2621 as replaced by 2026/1740) and 570 benchmark rows (2025/2620) | `npm run audit:official` re-parses the Official Journal text; `test/official.test.js` |
| Reproduces the Commission's Guidance No. 4 worked excerpt exactly | `test/official.test.js` |
| 100 t of hot-rolled coil from Türkiye, Q3 2026: €10,990.13 at defaults, €4,233.31 on signed evidence | `test/features.test.js`, `test/trust.test.js`, screenshot above |
| Certificate prices Q1–Q3 2026 (€75.36 / €75.28 / €82.32) equal the Commission's price page | `src/lib` constants carry their source URLs |
| Tampered, forged, expired or revoked evidence never lowers the bill | 14 trust-layer tests: DIGEST_MISMATCH, BAD_SIGNATURE, EXPIRED, revocation |
| Live on two Jira Cloud sites: panel, comments, evidence, keys, audit chain, report, evidence requests | [docs/TEST-LOG.md](docs/TEST-LOG.md), rows 1–29 |

## How it works

- **Issue panel (UI Kit).** CN code, origin and tonnage in; certificates, euro cost at the official quarterly price, de minimis
  test, a 2026–2030 trajectory and EUDR scope out, every number linked to EUR-Lex. **Post as comment** writes a sourced card.
- **Trust layer.** A supplier signs its actual emissions once (`compass-evidence/v1`, Ed25519). CBAMVault checks signature,
  digest, validity and CN/origin/issue binding against a per-project key registry that only project admins can change, and
  uses the lower figure only if every check passes. Every calculation is appended to a SHA-256 audit chain anchored in app
  storage, where Jira users cannot write.
- **Carbon passport.** A static, offline page where a supplier generates a key in the browser, signs its emissions and gets
  a QR code with the key fingerprint.
- **Audit pack + verifier.** The project's quarter report exports one JSON file (evidence, audit chains, supplier key
  fingerprints, figures). `verifier/index.html` (no network request) or `node scripts/verify-pack.mjs` re-runs every
  signature, chain and euro figure with the same open-source engine, without Jira and without trusting us.
- **"Cut our CBAM bill".** A read-only plan, bulk evidence requests after confirmation, and a bill tracker that drops only when
  a signature verifies.
- **Rovo agent, skill and MCP.** Ten deterministic actions shared by `rovo:agent`, `rovo:skill` and `rovo:mcp`, plus an
  open-source [`skill.md`](skill.md) for third-party agents. The agent decides what to ask for; it is forbidden to calculate,
  and only cryptographic verification decides what counts.
- **Least privilege.** Scopes `read:jira-work`, `write:jira-work`, `storage:app`; no egress, no remote backend, every Jira call
  `asUser()`. A unit test fails if the scopes drift or a `fetch(` appears.

## Honest limits

- **Rovo, skill and MCP have not run live yet**: neither of our test sites has Rovo. They are declared in `manifest.yml` and
  share the action code the panel tests exercise; the bill flow is shown from the local harness, labelled as such.
- The audit pack and the two newest actions are not yet in the deployed development version.
- A signature proves who signed, not that the data is right; accredited verification is still needed. Which key belongs to
  which supplier is the importer's claim until the auditor compares fingerprints with the supplier.
- A user with *Edit issues* can delete the evidence or audit property (reported as `missing` thanks to the anchor).
- With actual data, the legal SEFA uses Column A process benchmarks and precursor chains; CBAMVault uses Column B as an
  approximation. Q4 2026 and 2027+ prices are unpublished: the card uses the latest official price as a labelled proxy.
- The XML export is a draft structure from the transitional-period XSD; no definitive-period XSD is published yet.

*Indicative estimates from published EU figures. Not legal or customs advice. Suppliers, keys and emissions in the demo are
fictional and labelled (FICTIONAL).*

## Details

- Judge tests on Jira, the bill flow, passport, audit pack, trust layer, how the CBAM number is built, Atlassian modules,
  install, development and source-by-source verification notes: [docs/DETAILS.md](docs/DETAILS.md)
- Live test log: [docs/TEST-LOG.md](docs/TEST-LOG.md) · Video script: [docs/DEMO-VIDEO-SCRIPT.md](docs/DEMO-VIDEO-SCRIPT.md)

## License

MIT, see [LICENSE](LICENSE).

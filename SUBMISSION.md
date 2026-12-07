# Devpost submission text: Codegeist 2026

## Impact

CBAM is live and real money: by 7 Jan 2026 over **12,000** economic operators had applied and **4,100+** were authorised CBAM declarants, and **10,483** customs declarations with CBAM goods were checked in the first week ([Commission, 14 Jan 2026](https://taxation-customs.ec.europa.eu/news/cbam-successfully-entered-force-1-january-2026-2026-01-14_en)). The 50 t threshold exempts ~182,000 small importers but keeps **>99 %** of emissions in scope ([Commission, 20 Oct 2025](https://taxation-customs.ec.europa.eu/news/officially-published-simplifications-carbon-border-adjustment-mechanism-cbam-2025-10-20_en)), so the remaining declarants carry nearly all the cost. Without verified supplier data they pay EU defaults plus a 10 % → 30 % mark-up (2026 → 2028, [Reg. 2026/1740](https://eur-lex.europa.eu/eli/reg_impl/2026/1740/oj)). CBAMVault's engine matches all **12,540** official default rows and reproduces the Commission's Guidance No. 4 worked excerpt exactly (`npm test`).


Full test log (35 rows, live Jira runs on 3–5 Dec): `docs/TEST-LOG.md` in the repository.

- **Project name:** CBAMVault for Jira: signed carbon evidence on every shipment
- **Tagline:** CBAM cost and EUDR scope on the Jira issue, from official EU defaults or supplier evidence that is verified with Ed25519, and replaced by defaults the moment it is tampered with.
- **Category:** Apps for Specialized Industries
- **Bonus prizes:** Best Rovo Agent · Best app with Atlassian MCP (both declared in the manifest; see *Rovo and MCP status* before submitting). Not entered: Teamwork Graph (no connector or TWG read), Marketplace (a listed app cannot be shared by installation link).
- **Video, installation link, code repository:** see "Founder fills before submit" at the end.
- **Built with:** Atlassian Forge, UI Kit, Custom UI, Jira Cloud REST API, Rovo agents, Rovo actions, Rovo skills, Atlassian MCP (rovo:mcp), Node.js 24, JavaScript, Ed25519, SHA-256

---

## About the project

Since 1 January 2026, EU importers of steel, aluminium, cement, fertilisers and hydrogen owe CBAM certificates, and without
verified supplier data they pay on EU default values plus a mark-up. CBAMVault puts the answer on the Jira issue where
supplier follow-up already happens: CN code, origin and tonnage in, then certificates, euro cost at the official quarterly
price, a 2026–2030 trajectory and EUDR scope out, every number linked to EUR-Lex. A supplier can sign its actual emissions
once. CBAMVault verifies the signature, digest, validity and CN/origin binding, and uses the lower figure only if every check
passes: on our demo coil the bill drops from €10,990.13 to €4,233.31, and a file edited after signing is rejected as
DIGEST_MISMATCH and falls back to defaults. Every calculation is appended to a SHA-256 audit chain anchored in app storage.
**What sets it apart: the numbers leave Jira in a form anyone can re-check.** The quarter report exports an *audit pack*
(evidence files, audit chains, supplier key fingerprints, figures), and a static verifier page or a one-line Node command
recomputes every signature, chain and euro figure offline, with no Jira access and no trust in our app. An insider who lowers
one passport's emissions and even recomputes the file digest is caught: on the demo pack the verifier shows exactly which
shipment, which check and the €6,756.82 difference.

## Judge path

**On a Jira site with the app installed** (fictional data):
1. Create an issue with `CN: 7208 51 20` / `Origin: TR` / `Tonnes: 100` / `Quarter: 3` and open **CBAMVault** from the
   issue → **risk high · €10,990.13 · €109.90/t · EU default values**; **Post as comment** writes the card with EUR-Lex links.
2. **Supplier keys** tab: register `demo-anatolia-steel-2026` from `demo/supplier-keys.json`. **Supplier evidence** tab:
   paste `demo/evidence-steel-any-issue.json` → **VERIFIED**, **€4,233.31** on signed evidence. Paste
   `demo/evidence-KAN-1-tampered.json` → **DIGEST_MISMATCH**, back to €10,990.13. **Audit chain** → **Verify** → intact.
3. Project page **CBAM quarter report** → **Download audit pack** → open `verifier/index.html` and load it → *Consistent*.
4. Rovo chat → **CBAMVault Trade Compliance** → *"Cut our CBAM bill for project = KEY"* → plan → *yes* → one evidence
   sub-task per supplier; project page **CBAM bill tracker** with **Live evidence intake** drops the bill as signed passports
   arrive and shows a tampered one in red.

**Without a Jira site (2 minutes):** `npm install && npm test` (79 tests) · `npm run test:e2e` (2 browser tests) ·
open `verifier/index.html`, load `demo/audit-pack-KAN.json` (consistent) then `demo/audit-pack-KAN-edited.json` (caught) ·
`npm run demo:harness` → http://127.0.0.1:4789 runs the real `src/index.js` bill-tracker flow against an in-memory Jira
(labelled on screen; it is not Rovo).

## What it does

- **Issue panel (UI Kit):** CBAM card (default emissions + mark-up, free-allocation adjustment, certificates, official
  quarterly price, de minimis test, 2026–2030 trajectory) and EUDR card (Annex I scope, official country risk, application
  date and due-diligence level). **Post as comment** writes a structured, sourced comment.
- **Trust layer:** Ed25519-signed supplier evidence (`compass-evidence/v1`) with digest, validity and CN/origin/issue
  binding; a per-project supplier key registry that only project admins can change; strict mode that ignores unsigned typed
  emissions; a SHA-256 audit chain anchored in Forge app storage that detects edits, deletions, truncation and full
  recomputation; least privilege (`read:jira-work`, `write:jira-work`, `storage:app`, no egress, every call `asUser()`).
- **Carbon passport** (`passport/index.html`, static, offline): a supplier generates a key in the browser, signs its
  emissions and gets a QR code with the key fingerprint for the importer to compare.
- **Audit pack + verifier** (new): the quarter report exports one JSON file per filter; `verifier/index.html` (offline, no
  network request) and `node scripts/verify-pack.mjs` re-run signatures, chains and the CBAM engine and list every mismatch.
- **Quarter report** (project page): one row per shipment with basis, evidence and chain status, CSV, an XML draft using
  element names from the Commission's QReport XSD (labelled draft), and the audit pack.
- **"Cut our CBAM bill":** a read-only plan (bill now, bill at defaults, mark-up paid only because data is missing), bulk
  evidence requests after confirmation, and a bill tracker whose counter drops only when a signature verifies.
- **Rovo agent, skill and MCP:** ten deterministic actions declared for the agent, a `rovo:skill` and `rovo:mcp`, plus an
  open-source `skill.md` for third-party agents. The prompt forbids the model from calculating.

## How we built it

Forge (Node.js 24), UI Kit issue panel, two Custom UI project pages, ten `action` modules shared by `rovo:agent`,
`rovo:skill` and `rovo:mcp`. `scripts/build-data.py` parses the official EUR-Lex annexes into 12,540 default-value rows
(Implementing Regulation 2025/2621 as replaced by 2026/1740) and 570 benchmark rows (2025/2620); every constant carries its
source URL. A pure engine in `src/lib` serves the panel, the comment, the report, the actions, the bill tracker and the
offline verifier, so the same code computes the number in Jira and re-checks it outside. Signatures use `@noble/ed25519`
with strict RFC 8032 verification. Tests: 79 `node:test` tests (22 engine incl. a hand-checked worked example, 14 trust,
7 feature, 11 report, 5 passport, 6 bill flow end to end against an in-memory Jira, 6 audit pack, 8 official-source:
verbatim Official Journal rows and the Commission's Guidance No. 4 tables) and 2 Playwright tests (carbon passport,
verifier). An independent re-parse of the OJ text (`npm run audit:official`) matches all 12,540 default rows; it also
found and fixed a parser bug that over-charged 198 two-route goods (e.g. "(C)/(F)").

## Challenges we ran into

- The legal text changed under us: the December 2025 default values were replaced retroactively in July 2026 (2026/1740).
- Unpublished figures (Q4 2026 price, weekly 2027 prices): CBAMVault never invents them and labels any proxy.
- Making a tamper-evident audit chain recoverable: an anchor write can fail, so *unanchored* is its own state that only a
  project admin can resolve with a logged note; a rewritten chain can never be re-anchored.
- Saying what a signature does not prove: who signed, not that the data is right; accredited verification is still needed.

## Accomplishments that we're proud of

- Numbers a customs broker can check line by line against EUR-Lex, and an audit pack an outside verifier can re-run.
- A tampered or forged passport never moves the bill; tests pin DIGEST_MISMATCH, BAD_SIGNATURE, EXPIRED and revocation.
- Tested live on two Jira Cloud sites (panel, comments, evidence, keys, chain, report, evidence requests: rows 1–29 of the log).

## What we learned

How a CBAM definitive-period bill is actually built (default × mark-up − benchmark × CBAM factor × CSCF, × price), and that
compliance software earns trust by being checkable from outside, not by being clever inside.

## Rovo and MCP status (honest)

The agent, skill and MCP tools are declared in `manifest.yml` and share the action code the panel tests exercise, but they
have **not run live yet**: neither of our test sites has Rovo (`Browsing product is not active. product=rovo`). The bonus
write-ups below describe declared behaviour, and the bill flow is shown from the local harness, labelled on screen as
"LOCAL HARNESS … not Atlassian Rovo".

**Best Rovo Agent:** *CBAMVault Trade Compliance* works in context (issue key → inputs from the panel or description), never
calculates itself, surfaces tool notes (fallbacks, price proxies, de minimis), and does multi-step work: plan → user
confirms → one evidence sub-task per supplier → the bill drops on the project page as signed passports verify. The agent
decides what to ask for; only cryptographic verification decides what counts.

**Best app with Atlassian MCP:** `rovo:mcp` exposes the same ten tools at `https://mcp.atlassian.com/forge/<appId>`, and the
open-source `skill.md` tells an importer's own Claude or Cursor agent when to call each tool and which guardrails apply.

## Known limits

- A user with *Edit issues* can delete the evidence or audit property (reported as `missing` thanks to the anchor).
- Evidence without a signed issue key can be reused on another shipment with the same CN code and origin (flagged
  *not bound, reusable across issues*).
- The audit pack proves internal consistency; which key belongs to which supplier is the importer's claim until the auditor
  compares fingerprints with the supplier's own. The pack digest detects edits in transit; it is not an importer signature.
- The XML is a draft structure from the transitional-period XSD; no definitive-period XSD is published yet.
- Rovo, skill and MCP not yet exercised live (above). The audit pack and the two new actions are not deployed yet.

## What's next

Weekly 2027 prices from the Commission page, actual-data SEFA with precursor chains, a JSM form for suppliers to drop
passports, the definitive-period declaration XML once the XSD exists, and Teamwork Graph links between suppliers, purchase
orders and checks.

## Founder fills before submit
- [ ] Installation link (`forge deploy -e production`, then Distribution › Start sharing) → Devpost installation field.
- [ ] Video URL (YouTube, public, < 5 min, essentials in the first 3; script `docs/DEMO-VIDEO-SCRIPT.md`) → Devpost video field.
- [ ] Public code repository URL (MIT) → Devpost repository field.

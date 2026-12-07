# CBAMVault for Jira: full details

The long-form reference that used to be the README: the judge tests on Jira, the bill flow, carbon passport, audit pack, trust layer, how the CBAM number is built, Atlassian modules, install, development and verification notes. Start with the [README](../README.md).

## For judges: 5 minutes

| Without a Jira site (2 min) | What you see |
|---|---|
| `npm install && npm test` | 79 tests: engine figures pinned to EUR-Lex and to the Commission's own worked excerpt (Guidance No. 4), trust layer, report, passport, the bill flow end to end against an in-memory Jira, audit pack |
| `npm run test:e2e` | 2 browser tests: a carbon passport signed in a real page verifies; the verifier page catches an edited pack |
| open `verifier/index.html`, load `demo/audit-pack-KAN.json`, then `demo/audit-pack-KAN-edited.json` | *Consistent: all 11 shipments match the report* vs *Not consistent*: KAN-1 verified → DIGEST_MISMATCH, €4,233.31 → €10,990.13 |
| `npm run demo:harness` → http://127.0.0.1:4789 | the real `src/index.js` bill tracker: the bill drops per verified passport, a tampered one is rejected (in-memory Jira, labelled; not Rovo) |

On a Jira site with the app installed, the three tests below take about a minute each. Rovo and MCP are declared but have
not run live yet (see the *Known limits* list under [Trust & security layer](#trust--security-layer)); the full live test log is
[`docs/TEST-LOG.md`](TEST-LOG.md).

**What makes it different.** Most compliance apps ask you to trust their number. CBAMVault (1) only lowers a bill when a
supplier's Ed25519 signature verifies, (2) records every calculation in a SHA-256 chain anchored where Jira users cannot
write, and (3) exports an **audit pack** that a customs broker or verifier re-checks offline with the same open-source
engine, without Jira access and without trusting us. See [Audit pack](#audit-pack-re-check-the-report-without-jira).

> **Judge test on Jira: the card**
> 1. On a Jira Cloud site with the app installed (installation link: on the Devpost page once the production version is shared), create an issue (e.g. `TRADE-1`; our screenshots use `KAN-1`) whose description has the four lines `CN: 7208 51 20`, `Origin: TR`, `Tonnes: 100`, `Quarter: 3`, then open **CBAMVault** from the issue's apps menu → the summary line on top reads **risk high · €10,990.13 · €109.90/t · EU default values · audit chain**, and the **Risk card** tab shows **€10,990.13 for 100 t · €109.90/t · 133.51 certificates**, certificate price €82.32 (official 2026-Q3), trajectory ending at 2030 €201.75/t.
> 2. Change **Mass (t)** to `250` and click **Calculate** → **€27,475.33 for 250 t · €109.90/t · 333.76 certificates** (per-tonne cost and trajectory unchanged).
> 3. Click **Post as comment** → green message "Risk card posted as a comment", and the issue gets a red panel comment "CBAMVault check: overall risk HIGH" / "CBAM: ~EUR 27,475.33 (EUR 109.90/t) | EUDR: not in scope", followed by the calculation table and linked EUR-Lex sources.
>
> **Judge 60-second test: signed supplier evidence** (files in [`demo/`](../demo/), all fictional; regenerate with `node scripts/make-demo-evidence.mjs`)
> 1. On the same issue (CN 7208 51 20, TR, 100 t, Q3), open the **Supplier keys** tab. As a project admin, enter the `demo-anatolia-steel-2026` entry from `demo/supplier-keys.json` (key ID, supplier ID, name, public key) and click **Register supplier key** → the key shows as *active* and the Security tab shows *strict evidence mode*.
> 2. Open the **Supplier evidence** tab. Paste `demo/evidence-steel-any-issue.json` (or `evidence-KAN-1.json` on KAN-1) into **Paste signed evidence JSON** and click **Attach evidence to issue**. Or attach the file to the issue renamed to `anatolia.evidence.json`, reload, and click **Use attached evidence**. → **Supplier evidence VERIFIED**, every check *pass* (size, format, registered key, SHA-256 digest, Ed25519 signature, supplier, validity, issue, CN and origin binding); the summary line now reads **€4,233.31 · €42.33/t · signed evidence** (1.85 tCO2e/t, 51.43 certificates, overall risk MEDIUM). `evidence-steel-any-issue.json` carries no issue key, so the card also warns that it is *not bound, reusable across issues*.
> 3. Attach `demo/evidence-KAN-1-tampered.json` (1.85 edited to 0.95 after signing) → **INVALID · DIGEST_MISMATCH**, and the card falls back to EU default values (**€10,990.13**) with the reason shown. `-forged` (digest recomputed) gives **BAD_SIGNATURE**, `-expired` gives **EXPIRED**, `-wrong-key` gives **BAD_SIGNATURE**.
> 4. Open the **Audit chain** tab and click **Verify audit chain** → **intact**, with one SHA-256-chained entry per changed calculation, save, comment, evidence change and key change (an identical recalculation adds no entry). **Post as comment** now ends with an *Emissions basis / Supplier evidence / Audit entry #n sha256:…* panel.


**EU carbon-border cost and deforestation exposure, calculated on the Jira issue where your supplier work already lives.**

> **Name.** The app was called *Compass* until 4 December 2026. It was renamed to **CBAMVault for Jira** because Atlassian has its own product called Compass. Internal identifiers keep the old prefix on purpose (module keys such as `compass-cbam-panel`, issue properties `compass-*`, the evidence format id `compass-evidence/v1`, the repository folder `compass-forge`): changing them would orphan stored data and invalidate signed demo evidence. The screenshots in `docs/screenshots/` were retaken on 4 December 2026 with the new name.

EU importers owe CBAM certificates for the emissions embedded in steel, aluminium, cement, fertilisers and hydrogen imported from 1 January 2026; Member States start selling the certificates on 1 February 2027 ([European Commission, 2 March 2026](https://taxation-customs.ec.europa.eu/news/cbam-call-tender-establish-common-central-platform-ccp-2026-03-02_en)). On 30 December 2026, the EU Deforestation Regulation (EUDR) starts to apply to large and medium operators that place cattle, cocoa, coffee, palm oil, rubber, soya or wood products on the EU market. Procurement and customs teams track suppliers in Jira. The cost and scope numbers usually sit in spreadsheets somewhere else.

CBAMVault is a Forge app that brings both checks into Jira and Rovo:

- **Jira issue panel.** Reads CN / GTIP code, origin, tonnage and optional self-declared emissions from the issue (or from a form), then shows a one-line summary (risk, amount, emissions basis, audit-chain status), a deterministic **CBAM cost and risk card** and an **EUDR scope card**; evidence, keys, audit chain and security sit in tabs. Every figure links to the EU text it comes from.
- **Rovo agent "CBAMVault Trade Compliance".** Declared to run supplier checks in natural language and post a structured risk card as a Jira comment. The agent, skill and MCP tools share the tested action code but have not been exercised live yet (see Known limits).
- **"Cut our CBAM bill"** (new, 5 Dec): the agent plans the reduction over a JQL filter, opens one evidence-request sub-task per supplier shipment after the user confirms, and the project page **CBAM bill tracker** shows the portfolio bill dropping live as suppliers' signed carbon passports arrive and verify. A tampered or forged passport is rejected with its code and moves nothing. See the next section.
- **Ten Rovo actions** (five checks, two trust tools, a JQL bulk check that returns a per-supplier exposure table, and the two bill-reduction actions `plan-exposure-reduction` and `request-evidence-bulk`), also declared as **Atlassian MCP tools** (`rovo:mcp`) for Claude, Cursor or any MCP client, plus a reusable **Rovo skill** and an open-source **`skill.md`**.

> The numbers are deterministic: no LLM arithmetic. The agent only chooses which tool to call and explains the result. The same input always gives the same output, and 22 engine tests pin the official figures (79 tests in total, including 8 that check the engine against verbatim official text and the Commission's Guidance No. 4 tables, plus an end-to-end run of the real `src/index.js` against an in-memory Jira and the audit pack, plus Playwright end-to-end tests of the carbon passport and the verifier).

## "Cut our CBAM bill": the bill drops only when a signature verifies

*You ask the agent to cut the bill. It asks every supplier for signed data. The bill goes down one verified passport at a time, and a forged one changes nothing.*

1. **Plan** (`plan-exposure-reduction`, read-only). Over a JQL filter (up to 25 shipments) the action returns the bill now, the bill at EU default values, what verified signed evidence has already saved, the **default mark-up still paid only because data is missing**, the supplier shipments that still need a request, and any rejected evidence with its code. Every figure is the unchanged engine (`estimateCbam`) run per shipment on the basis `verifyEvidence` allows; the mark-up figure is the same shipment recomputed with the default value as its own "actual" value. The action never predicts a saving: the size of each saving is known only after the supplier's signed number verifies.
2. **Bulk requests** (`request-evidence-bulk`, CREATE, after the user says yes). One evidence-request sub-task per shipment without verified evidence and without an open request (at most 10 per call, never twice), each with a due date, the expected `*.evidence.json` file name and signing instructions pointing to the carbon passport, stored as the issue property `compass-evidence-request` and recorded in the issue's audit chain. Same code path as the panel's *Request evidence from supplier* button.
3. **Live bill tracker** (`jira:projectPage` "CBAM bill tracker"). A large counter shows the bill now; the bar shows what verified evidence saved against the EU-default bill. With **Live evidence intake** switched on, every 5 s the page verifies new `*.evidence.json` files that suppliers attached to a requested shipment or its request sub-task (each file once, at most 5 per poll), stores the evidence and an audit entry, and recomputes. A verified passport makes the counter roll down and adds a green line to the feed with the euro difference and the digest. A tampered file (payload edited after signing) appears as a red **Passport rejected: DIGEST_MISMATCH** card, a forged one (digest recomputed, signed with another key) as **BAD_SIGNATURE**; EU default values stay in use and the bill does not move. The page only animates between two server values; it computes no euro figure itself.

In the fictional demo portfolio (10 CBAM shipments from three fictional Turkish suppliers, `test/harness/scenario.mjs`) the bill goes from **€242,100.10** (3 shipments already signed) to **€125,160.41** after six suppliers answer; one aluminium passport edited after signing is rejected and one cement supplier never answers. `test/wow.test.js` asserts each step against the engine called directly.

Screenshots `docs/screenshots/40-46` and the recording `docs/video/wow-harness-recording.webm` come from the **local harness** (`npm run demo:harness`): the real `src/index.js` and the real bill-tracker UI against an in-memory Jira, with a pane that replays the two action calls. It is labelled as such on screen. The Rovo agent itself has not been run live yet (see Known limits); `scripts/live-demo.mjs` plays the suppliers on a real site once it is.

## The carbon passport travels with the steel

*Supplier signs once, every importer's Jira verifies it, tampering is caught.*

- **Carbon passport** ([`passport/index.html`](../passport/index.html), a static page with no backend). The supplier enters product, CN code, tonnes and embedded emissions, generates an Ed25519 key in the browser (WebCrypto, the private key never leaves the device unless the supplier saves it), and downloads a signed `*.evidence.json` in the same `compass-evidence/v1` format the Jira app verifies. The page shows the public-key fingerprint as a QR code (the importer reads it back against the fingerprint Jira shows when the key is registered) and an optional **W3C Verifiable Credential 2.0 "interop preview"** of the same statement, signed with the `eddsa-jcs-2022` cryptosuite ([VC Data Model 2.0](https://www.w3.org/TR/vc-data-model-2.0/), [VC Data Integrity](https://www.w3.org/TR/vc-data-integrity/), [EdDSA cryptosuites, eddsa-jcs-2022](https://www.w3.org/TR/vc-di-eddsa/#eddsa-jcs-2022)). The preview reproduces the W3C test vector in the unit tests; CBAMVault itself verifies only `compass-evidence/v1`. Open the page locally (`open passport/index.html`) or host the folder on any static host. Rebuild the bundle with `npm run build:passport`.
- **Evidence request** (issue panel, *Supplier evidence* tab). **Request evidence from supplier** creates a sub-task (or, if the project has no sub-task type, a comment) "Evidence requested from <supplier>" with a due date, the expected file name and step-by-step signing instructions pointing to the passport. The panel tracks the request as **requested → received → verified** (and *overdue* after the due date); the request is stored as the issue property `compass-evidence-request` and recorded in the audit chain.
- **CBAM quarter report** (`jira:projectPage` "CBAM quarter report"). A JQL search over the project's issues (up to 100; issues without CN code, origin and tonnes, such as the evidence-request sub-tasks, are listed as skipped), one row per shipment: supplier, CN code, origin, tonnes, period, embedded emissions used (signed vs EU default + mark-up), certificate estimate, evidence status (verified / tampered / expired / unsigned / invalid with the code), audit-chain status and evidence-request status. Filters for year, quarter and evidence status; **Download CSV** (formula injection neutralised) and **Download XML draft**. The XML mirrors only element names and code values cited from the Commission's published *CBAM Quarterly report structure XSD* (QReport_18.30.xsd and *Report Structure ver 18.30.xlsx*, [CBAM archive page](https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-archive_en), checked 4 Dec 2026), lists the mandatory elements it does not produce, and is labelled **"Draft structure, verify against the current XSD before filing."** That XSD is the transitional-period report; no XSD for the definitive-period declaration was published on the Commission site on the date checked. The page is read-only.

No new scope was needed: the report and the request use the existing `read:jira-work`, `write:jira-work` and `storage:app`.

## Audit pack: re-check the report without Jira

The **CBAM quarter report** project page has a **Download audit pack** button. The file (`cbamvault-audit-pack/v1`) holds,
per shipment in the current filter: the inputs, the supplier's signed evidence exactly as stored on the issue, the audit
chain and its app-storage anchor, and the figures the report showed; plus the project's public supplier keys with their
fingerprints and a SHA-256 digest of the whole file. `src/lib/pack.js` re-runs, offline:

- each evidence file: registered key, SHA-256 digest, Ed25519 signature, validity at export time, CN/origin/issue binding;
- each audit chain against its anchor (edited, deleted, reordered or recomputed entries);
- the CBAM engine on the basis the evidence allows, compared with the reported euro figure, and the total.

Two ways to run it: **`verifier/index.html`** (static, opens from the file system, makes no network request) and
**`node scripts/verify-pack.mjs pack.json`** (exit code 1 on any mismatch).

```
FAIL demo/audit-pack-KAN-edited.json: project KAN
  BAD KAN-1: eu-default, evidence tampered (DIGEST_MISMATCH), chain empty, €10990.13
      evidence: report says verified, recheck gives tampered (DIGEST_MISMATCH)
      emissions basis: report says signed-evidence, recheck gives eu-default
      CBAM cost: report says €4233.31, the engine gives €10990.13
  problem: total: report says €125160.41, recheck gives €131917.23
```

The edited demo pack lowers one signed passport's emissions and recomputes the pack digest, as an insider would; the
signature still catches it. `test/pack.test.js` also covers an edited euro figure, an edited audit-chain entry and a
swapped supplier key.

What it cannot prove: that a public key belongs to the supplier named next to it. Someone who controls the importer's key
registry can swap a key and re-sign; the pack stays internally consistent and only the **fingerprint** changes. That is why
the verifier lists every fingerprint and the carbon passport prints the supplier's as a QR code: compare them. The pack
digest detects edits in transit; it is not a signature by the importer. The pack is built on demand, read-only, with no
new scope. Not deployed yet (the Forge CLI on the build machine is logged out); tested against the in-memory Jira.

![Verifier: edited pack caught](screenshots/48-audit-pack-edited-caught.jpg)

## Trust & security layer

Compliance numbers are only as good as the data behind them. This layer makes CBAMVault's outputs verifiable and tamper-evident. It adds no new calculation and does not change the deterministic engine.

- **Signed supplier evidence (Ed25519).** A supplier signs a `compass-evidence/v1` JSON document (CBAM specific embedded emissions, and for EUDR goods a DDS reference and plot geolocation). It contains `payload`, `digest = sha256(canonical JSON of payload)` and an Ed25519 `signature` over `"compass-evidence/v1\n" + digest`. The document is attached to the issue (issue property `compass-supplier-evidence`, pasted in the panel). CBAMVault checks size and structure, then the registered key, the SHA-256 digest, the signature (strict RFC 8032 verification, `@noble/ed25519` + `@noble/hashes`, pure JS), the supplier identity, `validFrom`/`validUntil`, and the binding to the shipment's CN code, origin and (optionally) issue key. Evidence can be pasted into the panel or read from an issue attachment named `*.evidence.json` (**Use attached evidence**; the existing `read:jira-work` scope covers it).
- **Who decides which numbers count.** If the evidence verifies, its actual emissions feed the unchanged CBAM engine. If it is missing or invalid, CBAMVault uses EU default values and shows the reason (for example `EXPIRED`, `DIGEST_MISMATCH`, `BAD_SIGNATURE`). Once a project has registered a supplier key it runs in **strict mode**, where typed, unsigned emissions are ignored. Without a registry, typed values are still used but labelled *self-declared, unsigned*.
- **Supplier key registry.** Public keys live in Forge app storage (`storage:app`), one registry per project. Only users with the *Administer Projects* permission can register or revoke keys; this is checked with `GET /rest/api/3/mypermissions` as the user. Key IDs are never overwritten, so a key cannot be silently swapped. Revocation is explicit.
- **Tamper-evident audit trail.** Each calculation, save, comment, evidence change, key registration and key revocation (its own `key-revoked` action) appends an entry to the issue property `compass-audit-chain`: `payloadHash = sha256(inputs + result summary + evidence status)`, `hash = sha256(seq, ts, actor, action, issueKey, payloadHash, prevHash)`. A recalculation or save whose inputs and result are identical to the last entry is not written again. The chain head is also anchored in Forge app storage, which Jira users cannot write. **Verify audit chain** (panel button, Rovo action and MCP tool `verify-audit-chain`) detects edited payloads, edited entries, deleted or reordered entries, truncation, and a whole history recomputed with valid hashes (anchor mismatch). CBAMVault refuses to extend a chain that fails verification, so a rewrite cannot be laundered by a new entry. The comment posted to Jira carries the entry hash as a second, independent witness.
- **Recovery when the anchor write fails.** The entry is written to the issue property first and the anchor second (with one retry). If the anchor write still fails, the chain is reported as `unanchored`: the anchored entry is still in the chain, unchanged, and newer entries follow it. Only a project administrator can then **Re-anchor with audit note**; the note, the old anchor and the accepted entry range are written to the chain as a `chain-reanchored` entry. A `tampered` or `rewritten` chain can never be re-anchored.
- **Least privilege, no egress.** Scopes: `read:jira-work`, `write:jira-work`, `storage:app`. There are no `external` fetch permissions and no remote backend; the Forge CLI reported the deployed development version as eligible for *Runs on Atlassian* (deploy output saved in `docs/evidence/forge-deploy-development-2026-12-05.txt`; eligibility is the CLI's statement, the badge itself is granted on the Marketplace). Every Jira call runs `asUser()`. The panel's **Security** card lists the scopes, egress `none`, evidence status and chain status. A unit test fails if `manifest.yml` scopes drift from that list or if `src/index.js` gains a `fetch(` or `asApp()` call.
- **Input hardening.** Action, panel and parsed-description inputs are whitelisted per field and bounded (for example tonnes up to 10,000,000, year 2026-2050, quarter 1-4, emissions 0-100, strings up to 120 characters, CN codes digits only). The description is capped at 20,000 characters before regex parsing. Evidence JSON is capped at 16 KB, 8 levels of nesting and 200 keys, and `__proto__`, `constructor` and `prototype` keys are rejected.
- **Tests.** `test/trust.test.js` has 14 tests: valid, tampered, forged, expired, not-yet-valid, wrong-key, unknown, revoked and missing-registry evidence; digest mismatch; supplier, CN, origin and issue binding; strict versus legacy mode; size, depth and prototype-pollution limits; audit append, verify, pruning and tamper detection (edit, delete, truncate, full recompute); input validation; and a manifest scope check. `test/features.test.js` adds 7: the `key-revoked` action, the unbound-evidence warning, skipping unchanged audit entries, the unanchored state and re-anchoring (and its refusal for tampered or recomputed chains), evidence from an issue attachment, the JQL bulk check against a mocked search, and manifest consistency (ten actions, same list for agent, skill and MCP). `test/report.test.js` (11), `test/passport.test.js` (5) and `test/wow.test.js` (6, the "cut our CBAM bill" flow end to end) and `test/pack.test.js` (6, the audit pack re-check and its tamper cases) complete the set, and `test/official.test.js` (8) checks the engine against verbatim rows of the Official Journal and the Commission's Guidance No. 4 worked excerpt: `npm test` runs 79 tests, including the original 22 engine tests, unchanged.

Rovo and MCP gain three read-only tools, `verify-supplier-evidence`, `verify-audit-chain` and `check-suppliers-by-jql`. They are listed in the agent, the `rovo:skill`, the `rovo:mcp` module and `skill.md`.

Known limits:
- A user with *Edit issues* can still delete the evidence or audit property. Deleting the audit property is reported as `missing` because of the anchor.
- Two simultaneous writes to the same issue can race, and the later one wins.
- An `unanchored` chain cannot tell a failed anchor write from entries appended through the Jira REST API with valid hashes. That is why re-anchoring needs a project administrator and a written note, and why the acceptance is itself logged. It is a judgement call by the administrator, not a proof.
- Evidence without an `issueKey` in its signed payload can be re-attached to another shipment with the same CN code and origin; it verifies there too. The panel, the comment and the Rovo tool say *not bound, reusable across issues* in that case. Suppliers who want one statement per shipment must sign the issue key.
- Read-only Rovo `GET` actions (including `check-suppliers-by-jql`) do not write audit entries; only `post-supplier-risk-comment` does.
- Evidence signatures prove *who* signed the data. They do not prove the data is correct; accredited verification under CBAM is still required.
- Read-only Rovo `GET` actions (including `plan-exposure-reduction`) write nothing; `request-evidence-bulk` writes one sub-task, one issue property and one audit entry per shipment. The bill tracker writes only while **Live evidence intake** is switched on (evidence property, audit entry, and the id of the last file taken in, in app storage).
- The live intake polls every 5 s while the page is open and visible; it is not a background job. A file attached while nobody has the page open is taken in on the next visit.
- Live intake writes as the viewing user and needs *Edit issues*; for a viewer without it the feed shows *Passport waiting* and the file stays available for an editor. Two pages open at once are kept from storing the same file twice by a 60-second claim in app storage (best effort, not a lock).
- A shipment already on verified signed evidence keeps it: the intake does not replace it with a newer file (use the panel to change evidence deliberately).
- Only verified signed evidence lowers the bill tracker's figures. In a project without registered keys the panel still accepts a typed *self-declared, unsigned* value, but the tracker and the plan price that shipment at EU default values, and the page says that no key is registered.
- `request-evidence-bulk` creates nothing unless called with `confirmed: true`, because MCP clients do not get Rovo's confirmation dialog. Requests run three at a time to stay inside the function time limit.
- The Rovo agent, the Rovo skill and the MCP tools are declared in the manifest and share the tested action code, but they have not yet been exercised live: Rovo is not enabled on our two test sites, and the free Forge demo site (which includes Rovo) was not provisioned yet on 5 Dec 2026 because the Forge CLI on the build machine was logged out (`forge login` needs the developer's API token). The bill-reduction flow is tested end to end against an in-memory Jira (`test/wow.test.js`) and shown in the local harness; it has not run on a live site yet. The two new actions and the new project page are not deployed yet (the development environment still runs v3.8.0).

---

## What the card computes

For a shipment of mass `M` tonnes of CN code `g` from country `c` in year `y`:

| Step | Formula | Source |
|---|---|---|
| Embedded emissions (default) | `SEE = DV_total(g,c) x (1 + markup(sector,y))` | Impl. Reg. (EU) 2025/2621 Annex I **as replaced by Impl. Reg. (EU) 2026/1740** |
| Mark-up | cement, iron & steel, aluminium, hydrogen: **10 % (2026), 20 % (2027), 30 % (2028+)**; fertilisers: **1 %** | same Annex I, opening paragraphs |
| Country fallback | country not listed, or listed with "-" -> "Other countries and territories" value | same Annex I |
| Actual emissions | replace `DV x (1+markup)` when the supplier provides them (taken from signed evidence; a typed value is labelled self-declared, unsigned) | Reg. (EU) 2023/956 Art. 7 |
| Free allocation adjustment | `SEFA = CBAM_factor(y) x CSCF(y) x BM_g` (Column B default benchmark, route from the default-value table) | Impl. Reg. (EU) 2025/2620 Annex points 2, 4, 5.3 |
| CBAM factor | **97.5 % 2026, 95 % 2027, 90 % 2028, 77.5 % 2029, 51.5 % 2030**, 39 %, 26.5 %, 14 % (2033), 0 from 2034 | Directive 2003/87/EC Art. 10a(1a) as amended by Directive (EU) 2023/959 |
| CSCF | 100 % for 2026-2030 | Commission Implementing Decision (EU) 2026/1862 (see verification notes) |
| Certificates | `M x max(0, SEE - SEFA)` | Reg. (EU) 2023/956 Art. 22, 31 |
| Price | 2026 quarterly: **Q1 EUR 75.36, Q2 EUR 75.28, Q3 EUR 82.32**; Q4 not yet published (due 4 Jan 2027) | European Commission, DG TAXUD |
| De minimis | exempt if the importer's cumulative CBAM-goods mass is **<= 50 t per year** (not hydrogen or electricity) | Reg. (EU) 2025/2083 (CBAM Omnibus) |
| Trajectory | 2026-2030 cost per tonne at constant price: mark-up rises, free allocation falls | derived from the above |

Worked example (unit-tested): 100 t of hot-rolled coil (CN 7208 51 20) from Türkiye, Q3 2026, BF/BOF route:
`SEE = 2.428 x 1.10 = 2.6708`, `SEFA = 0.975 x 1 x 1.370 = 1.3358`, certificates = `100 x 1.3351 = 133.51`, cost = `133.51 x EUR 82.32 = EUR 10,990.13` (EUR 109.90/t). At the same price the 2028 cost is EUR 158.33/t, and 2030 is EUR 201.75/t.

**EUDR check:** Annex I scope of Reg. (EU) 2023/1115 (marks "ex" headings as partial), country risk from Impl. Reg. (EU) 2025/1093 (low / standard / high), application date by operator size (30 Dec 2026 large and medium, 30 Jun 2027 micro and small) with a day countdown, and the due-diligence level that follows.

### Checked against the official texts (round 3, 5 Dec 2026)

- **Whole dataset vs the Official Journal.** `scripts/audit-official-defaults.mjs` re-parses the saved OJ text of [Impl. Reg. (EU) 2026/1740](https://eur-lex.europa.eu/eli/reg_impl/2026/1740/oj) (20 Jul 2026, OJ L 31.7.2026) with a second, line-based parser and compares every row with `src/data/default-values.js`: **122 country tables, 12,540 rows, 0 total-value mismatches, 0 route mismatches.** Twelve rows are kept verbatim (comma decimals, "N/A", "-") in `test/fixtures/official-1740-excerpt.json` with their line numbers, and a test asserts them.
- **Commission worked excerpt reproduced exactly.** [Guidance No. 4, CBAM calculation of the free allocation adjustment](https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/cbam-legislation-and-guidance_en) (DG TAXUD, 14 Aug 2026) prints screws and bolts (CN 7318 15) from Algeria: default 3.000, with mark-up **3.300 / 3.600 / 3.900** (2026/2027/2028), route (C), Column B benchmark **1.364** for 7318 15 20 and **1.154 → 1.116** (2026-27 → 2028-30) for 7318 15 35; Table 2-1 gives the CBAM factor 97.5 % … 0 % (2026-2034) and CSCF 1.0; Table 2-3 gives ten Column B values (0.086, 1.210, 1.364/0.475/0.066 by route, 1.361/1.277 by year …). CBAMVault returns every one of these numbers (`test/fixtures/guidance-4-example.json`, `test/official.test.js`). The Guidance prints inputs, not a euro result, so the euro end-to-end test is hand-computed from cited inputs: 100 t of 7318 15 20 from Algeria, Q3 2026 → `100 × (3.300 − 0.975 × 1 × 1.364) = 197.01` certificates × €82.32 = **€16,217.86**.
- **Bug found and fixed by this check.** Annex I gives two routes for 198 rows (e.g. China 7205 "(C)/(F)", Azerbaijan "(E)/(H)"); the old parser stored them as `C)/(F`, which matched no benchmark, so the engine fell back to the lowest benchmark of *any* route (0.027, scrap EAF) and overstated the bill for those goods. Routes are now `C/F` and the benchmark is chosen among the listed routes (China 7205 10 00: 1.288). One stray footnote character was also removed. No default value changed.

### The data is real

`src/data/default-values.js` holds **all 122 country tables (12,540 rows)** of the corrected default values. `src/data/benchmarks.js` holds **all 570 CBAM benchmark rows**. Both are parsed from the EUR-Lex HTML by `scripts/build-data.py`, so they can be rebuilt when the Commission corrects them again.

---

## Atlassian modules

Module names were checked against the Forge manifest reference on 3 Dec 2026:

| Module | Key | Purpose | Docs |
|---|---|---|---|
| `jira:issuePanel` (UI Kit, `render: native`) | `compass-cbam-panel` | Risk card, form, save inputs as an issue property, post comment | [jira-issue-panel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/) |
| `jira:projectPage` (Custom UI) | `compass-cbam-quarter-report` | CBAM quarter report: per-shipment table, filters, CSV and XML draft | [jira-project-page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-project-page/) |
| `jira:projectPage` (Custom UI) | `compass-cbam-bill-tracker` | CBAM bill tracker: live portfolio bill, bulk evidence requests, live intake of signed passports | [jira-project-page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-project-page/) |
| `rovo:agent` | `compass-trade-compliance-agent` | Conversational supplier checks and "cut our CBAM bill" | [rovo-agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/) |
| `action` x10 | `check-supplier-risk`, `estimate-cbam-cost`, `check-eudr`, `lookup-cbam-default-value`, `verify-supplier-evidence`, `verify-audit-chain`, `check-suppliers-by-jql`, `plan-exposure-reduction` (GET), `post-supplier-risk-comment`, `request-evidence-bulk` (CREATE) | Deterministic tools | [rovo-action](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/) |
| `rovo:skill` (Preview) | `cbam-eudr-supplier-check` | Reusable skill (`skills/cbam-eudr-supplier-check/SKILL.md`) that other agents can use | [rovo-skill](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-skill/) |
| `rovo:mcp` (Preview) | `compass-trade-mcp` | Exposes the 10 actions via the Atlassian MCP server at `https://mcp.atlassian.com/forge/<appId>` | [rovo-mcp](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) |

Scopes: `read:jira-work` (read the issue, its properties and the user's project permissions), `write:jira-work` (save inputs, evidence and the audit chain as issue properties, post the comment), `storage:app` (supplier key registry and audit anchors in app-private storage). All Jira calls use `asUser()`, so the user's own permissions apply. Action inputs are never used for authorisation.

`app.rovo` metadata (tag of at most 8 characters, description of at most 100, keywords of at most 50 characters combined) is required for apps with `rovo:skill` or `rovo:mcp`. It is in `manifest.yml` (`tag: cbvault`); `forge lint` in Forge CLI 16.0.0 accepts it (checked 4 Dec 2026; a tag longer than 8 characters fails with "must NOT have more than 8 characters"). An earlier note here said the CLI rejected the block; that was wrong. The block was added after the last development deploy and has not been deployed yet.

Rovo action inputs were checked against the Forge docs on 4 Dec 2026: the current issue arrives as `payload.context.jira.issueKey` ([action module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/)) and the calling user as `context.principal.accountId` in the second argument ([function arguments](https://developer.atlassian.com/platform/forge/function-reference/arguments/)). The code uses exactly these two fields; an undocumented fallback was removed.

---

## Install (judges)

1. Open the installation link from the Devpost submission and pick your Jira Cloud site. Rovo must be enabled on the site to use the agent.
2. Create any issue, for example in a project called `TRADE`, with this description:
   ```
   Supplier: Example Steel Mill
   CN: 7208 51 20
   Origin: TR
   Tonnes: 100
   Quarter: 3
   Annual tonnes: 5000
   ```
3. Open **CBAMVault** from the issue's apps menu. The card is computed from the description. Try **Self-declared emissions (unsigned)** = `1.9`: the cost drops and the summary line labels the basis *self-declared, unsigned*. For numbers that count, use signed evidence (second judge test). Then click **Post as comment**.
4. Rovo (declared, not yet exercised live by us): open Rovo chat on the issue, choose **CBAMVault Trade Compliance** and ask *"Check the supplier on this issue"*, *"Post a CBAM and EUDR risk card on this issue"*, *"CBAM exposure per supplier for project = TRADE"* or *"Cut our CBAM bill for project = TRADE"* (plan, then evidence-request sub-tasks after you confirm). Open the project page **CBAM bill tracker** and switch on **Live evidence intake**: attach a signed passport to a request sub-task and the bill drops within 5 s.
5. EUDR example: a second issue with `CN: 0901 11 00`, `Origin: Brazil`, `Tonnes: 20`.
6. MCP (optional): an org admin enables the app's tools under *Atlassian Administration > Apps > Sites > your site > Connected apps > CBAMVault > Tools*. Then:
   `claude mcp add --transport http cbamvault https://mcp.atlassian.com/forge/<appId>` and add [`skill.md`](../skill.md) to the client's skills.

No external services, API keys or configuration are needed. All data ships with the app. The signed-evidence demo is optional: see the second judge test at the top.

## Develop

```bash
npm install
npm test                       # 79 tests (22 engine + 14 trust + 7 feature + 11 report/request + 5 passport + 6 bill-reduction end to end + 6 audit pack + 8 official-source), node:test
npm run audit:official -- r1740_plain.txt   # re-parse the saved OJ text of 2026/1740 independently and diff all 12,540 rows
node scripts/verify-pack.mjs demo/audit-pack-KAN.json   # offline re-check of an audit pack (exit 1 on any mismatch)
node scripts/make-demo-pack.mjs  # regenerate the two demo packs (fresh fictional keys)
npm run build                  # bundles static/report/app.js, static/portfolio/app.js and passport/app.js (esbuild)
npm run demo:harness           # local harness on http://127.0.0.1:4789: real src/index.js + bill tracker UI, in-memory Jira, fictional data
node scripts/demo-capture.mjs --video   # drives the harness, saves docs/screenshots/40-46 and docs/video/wow-harness-recording.webm
node scripts/live-demo.mjs keys|seed|answer   # real site: fictional demo issues and supplier passports via the Jira REST API (your API token from the environment)
npm run test:e2e               # Playwright: sign a passport in the page, verify it with src/lib/evidence.js, tamper -> rejected
node scripts/make-demo-evidence.mjs   # fictional demo supplier keys + signed evidence in demo/ (private keys git-ignored)
forge register                 # once: creates the app id (needs a Forge Developer Space)
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
forge tunnel                   # live reload while developing
```

Forge CLI 15+ needs Node.js `^22.23.4 || ^24.22.1 || >=26.12.1`.

```
src/lib/constants.js   every official figure with its source
src/lib/cbam.js        default-value lookup, benchmark lookup, price resolution, estimateCbam()
src/lib/eudr.js        Annex I scope, country benchmarking, deadlines
src/lib/supplier.js    combined check, issue-text parser (EN/TR), Jira ADF comment, Markdown
src/lib/evidence.js    Ed25519 evidence verification, key registry, emissions-basis decision
src/lib/attachments.js picks and loads *.evidence.json issue attachments
src/lib/bulk.js        JQL bulk check, per-supplier exposure table
src/lib/report.js      CBAM quarter report rows, filters, CSV, XML draft (cited QReport names only)
src/lib/request.js     evidence request: sub-task/comment, due date, signing steps, status
src/lib/portfolio.js   bill now / at EU default / mark-up per shipment, plan, bulk requests, intake candidate
src/lib/portfolio-diff.js  live-feed events between two polls (no imports, used by the UI)
src/report-ui/main.js  Custom UI for the quarter report page (bundled to static/report)
src/portfolio-ui/main.js   Custom UI for the CBAM bill tracker (bundled to static/portfolio)
test/harness/          in-memory Jira + fake @forge/api, kvs, resolver; demo scenario (all fictional)
scripts/demo-harness.mjs   local harness server; scripts/live-demo.mjs   real-site demo helper
passport/              carbon passport static page (src/core.js signing + VC preview, src/main.js UI)
test/e2e/              Playwright end-to-end tests of the passport and the verifier
src/lib/pack.js        audit pack: build (quarter report) + offline verify
verifier/              audit pack verifier static page (src/main.js, bundled to app.js); scripts/verify-pack.mjs CLI
src/lib/audit.js       hash-chained audit trail (append / verify / dedupe / re-anchor)
src/lib/validate.js    input whitelist, bounds, untrusted-JSON limits
src/lib/crypto.js      canonical JSON, SHA-256, strict Ed25519 (@noble, pure JS)
src/index.js           panel + project page resolvers, 10 action handlers (Rovo + MCP)
src/frontend/index.jsx UI Kit issue panel
src/data/*.js          generated from EUR-Lex by scripts/build-data.py
skills/…/SKILL.md      rovo:skill      skill.md   open-source skill for third-party MCP agents
```

## Verification notes (what is and is not verified)

Checked against the primary source (EUR-Lex text or the Commission's page) on 3 Dec 2026:
- CBAM certificate prices Q1 to Q3 2026 and their publication dates: [Commission price page](https://taxation-customs.ec.europa.eu/carbon-border-adjustment-mechanism/price-cbam-certificates_en).
- Mark-up 10 % / 20 % / 30 % and fertilisers 1 %, plus the fallback rule: [Impl. Reg. (EU) 2026/1740](https://eur-lex.europa.eu/eli/reg_impl/2026/1740/oj), Annex I. This act replaces Annex I of [2025/2621](https://eur-lex.europa.eu/eli/reg_impl/2025/2621/oj) and applies from 1 Jan 2026.
- Default values (all countries): same act, parsed in full.
- Free allocation adjustment method and Column B benchmarks: [Impl. Reg. (EU) 2025/2620](https://eur-lex.europa.eu/eli/reg_impl/2025/2620/oj).
- CBAM factor schedule: [Directive (EU) 2023/959](https://eur-lex.europa.eu/eli/dir/2023/959/oj), recital 34, amending Art. 10a(1a) of Directive 2003/87/EC.
- EUDR Annex I: [Reg. (EU) 2023/1115](https://eur-lex.europa.eu/eli/reg/2023/1115/oj). Country list: [Impl. Reg. (EU) 2025/1093](https://eur-lex.europa.eu/eli/reg_impl/2025/1093/oj).

Checked on 5 Dec 2026 (round 3):
- **50 t de minimis**: [Commission notice of 20 Oct 2025](https://taxation-customs.ec.europa.eu/news/officially-published-simplifications-carbon-border-adjustment-mechanism-cbam-2025-10-20_en) on Reg. (EU) 2025/2083 of 8 Oct 2025 ("less than 50 tonnes … annually will be exempt"; about 182,000 importers exempted, over 99 % of emissions still covered).
- **CSCF = 100 % for 2026-2030** (Implementing Decision (EU) 2026/1862, [ELI](http://data.europa.eu/eli/dec_impl/2026/1862/oj)): the [BOE copy](https://www.boe.es/doue/2026/1862/L00001-00003.pdf) of the OJ text, and Commission Guidance No. 4 (14 Aug 2026) Table 2-1 (1.0, footnote 10 cites the Decision). I did not open the EUR-Lex page itself.
- Certificate prices Q1-Q3 2026 re-checked on the Commission price page (unchanged); Q4 still unpublished (due 4 Jan 2027).

Checked only through secondary sources:
- **EUDR dates** 30 Dec 2026 / 30 Jun 2027 (Reg. (EU) 2025/2650; [Commission Access2Markets notice](https://trade.ec.europa.eu/access-to-markets/en/news/delay-until-december-2026-and-other-developments-implementation-eudr-regulation)). The Commission's May 2026 review kept these dates, and a July 2026 delegated act on product scope is flagged in the card for leather and printed products.

Not available, so the app says so instead of guessing:
- **Q4 2026 price** (due 4 Jan 2027) and **2027+ prices** (weekly from 2027). The card uses the latest official price as a labelled *proxy*, or a user override.

Simplifications, each shown as a note on the card:
- With actual data, the legal SEFA uses Column A process benchmarks and precursor chains. CBAMVault uses the Column B default benchmark as an approximation.
- Carbon price paid in the country of origin is deducted per tCO2e. Art. 9 of Reg. 2023/956 needs evidence and netting of rebates.
- Electricity (Annex III) is out of scope.

*Indicative estimates from published EU figures. Not legal or customs advice. The binding obligation is set in the CBAM Registry and by your competent authority.*

## License

MIT (see [LICENSE](../LICENSE)). Data derived from EUR-Lex, © European Union, reuse authorised under Commission Decision 2011/833/EU.

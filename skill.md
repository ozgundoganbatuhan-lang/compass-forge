---
name: cbam-eudr-supplier-check
description: Assess an EU import supplier or shipment for CBAM certificate cost and EUDR deforestation-regulation exposure using deterministic, sourced tools. Use when a user mentions CBAM, carbon border, EUDR, deforestation, CN / GTIP / HS codes, steel, aluminium, cement, fertiliser, hydrogen, cocoa, coffee, palm oil, rubber, soya, wood, or asks what a supplier will cost or whether a product is in scope.
license: MIT
compatibility: Atlassian Rovo agents and MCP clients connected to the CBAMVault Tools app.
allowed-tools: check-supplier-risk estimate-cbam-cost check-eudr lookup-cbam-default-value post-supplier-risk-comment verify-supplier-evidence verify-audit-chain check-suppliers-by-jql
metadata:
  version: "1.0.0"
  sources: EUR-Lex (Reg. 2023/956, 2025/2083, 2025/2620, 2025/2621 as replaced by 2026/1740, Dir. 2023/959, Reg. 2023/1115, 2025/1093, 2025/2650) and DG TAXUD CBAM certificate prices
---

# CBAM & EUDR supplier check

## When to use
- "What will this steel / aluminium / cement / fertiliser shipment cost under CBAM?"
- "Is this supplier a CBAM or EUDR risk?" "Is coffee / cocoa / palm oil / wood from X in EUDR scope?"
- A Jira issue describes a supplier or purchase order with a CN or GTIP code.

## Connect (third-party agents: Claude, Cursor, VS Code, ...)
1. Install the CBAMVault Forge app on your Atlassian site.
2. A site/org admin enables external tools: Atlassian Administration > Apps > Sites > your site > Connected apps > CBAMVault > Tools.
3. Add the MCP server `https://mcp.atlassian.com/forge/<appId>` to your client (HTTP transport, OAuth), e.g.
   `claude mcp add --transport http cbamvault https://mcp.atlassian.com/forge/<appId>`
4. Drop this `skill.md` into your agent's skills folder so it knows when and how to call the tools.

## Tools
- `check-supplier-risk` - combined CBAM + EUDR card for one supplier or shipment. Default choice.
- `estimate-cbam-cost` - CBAM only: certificates, EUR cost, price label, 2026-2030 trajectory, de minimis.
- `check-eudr` - EUDR only: Annex I scope, country risk (Implementing Reg. 2025/1093), application date, due diligence level.
- `lookup-cbam-default-value` - explain the official default value (direct, indirect, total, route) for a CN code and country.
- `post-supplier-risk-comment` - write the combined card as a structured comment on a Jira issue (only when asked). The comment carries the emissions basis, evidence status and the audit entry hash.
- `verify-supplier-evidence` - verify the Ed25519-signed supplier evidence on an issue (SHA-256 digest, registered key, validity dates, CN/origin binding); says whether actual emissions or EU defaults are used, and why.
- `verify-audit-chain` - verify the hash-chained audit trail of CBAMVault results on an issue; reports edited, removed or recomputed entries.
- `check-suppliers-by-jql` - run the check on every issue matched by a JQL filter (up to 25) and return a per-supplier exposure table: issues, tonnes, CBAM cost, EUR/t, EUDR issues, worst risk, emissions basis. Read-only.

## Inputs to collect
| Input | Example | Needed for |
|---|---|---|
| cnCode | `7208 51 20` (CN, TARIC or Turkish GTIP, 4-10 digits) | CBAM, EUDR |
| originCountry | `Türkiye` or `TR` | CBAM, EUDR |
| tonnes | `120` | CBAM |
| importYear, quarter | `2026`, `3` | CBAM price (2026 prices are quarterly) |
| actualEmissions | `1.85` tCO2e/t, self-declared (unsigned) | replaces default + mark-up only in projects without a supplier key registry; signed evidence on the issue always wins |
| annualTonnes | `800` | 50 t/year de minimis test |
| operatorSize | `large` / `medium` / `small` / `micro` | EUDR application date |

Inside Jira, pass `issueKey` and let the tool read missing values from the issue.

## Procedure
1. Call `check-supplier-risk` (or `estimate-cbam-cost` / `check-eudr` if the user asks about one regime only).
2. If the response has `ok: false`, tell the user why (for example "not a CBAM good") and stop; do not estimate by hand.
3. Report: overall risk, CBAM cost in EUR and EUR/t, certificates, price label, 2026-2030 trajectory, EUDR scope, country risk, application date and due diligence level.
4. Surface every `notes` entry. They explain fallbacks and proxies.
5. Recommend the next step:
   - Default values used and cost is material -> ask the supplier for signed evidence of its installation emissions.
   - Annual tonnage unknown -> ask for it (50 t de minimis).
   - EUDR in scope -> start collecting plot geolocation and legality evidence before the application date.
6. Every result has an `emissionsBasis` (`signed-evidence`, `eu-default` or `self-declared`) with a reason: always state it. Use `verify-supplier-evidence` when asked if supplier data is trustworthy and `verify-audit-chain` when asked if a recorded result was changed; quote failed checks verbatim.
7. Only when asked, call `post-supplier-risk-comment` with the `issueKey` to record the card on the issue.

## How the CBAM number is built (for explanations)
- Embedded emissions per tonne = official default total (Implementing Reg. (EU) 2025/2621 Annex I as replaced by 2026/1740) x (1 + mark-up). Mark-up: 10 % 2026, 20 % 2027, 30 % from 2028; fertilisers 1 %. Or actual emissions from signed supplier evidence (self-declared values are labelled as such).
- Free allocation adjustment per tonne = CBAM factor (97.5 % 2026, 95 % 2027, 90 % 2028, 77.5 % 2029, 51.5 % 2030) x CSCF (100 % for 2026-2030) x default benchmark (Implementing Reg. (EU) 2025/2620, Column B).
- Certificates = mass x max(0, emissions - adjustment). Cost = certificates x CBAM certificate price (2026 quarterly: Q1 EUR 75.36, Q2 EUR 75.28, Q3 EUR 82.32; Q4 not yet published).
- Exempt when the importer's cumulative CBAM-goods mass is at most 50 t in the year (hydrogen and electricity excluded).

## Guardrails
- Never invent CN codes, prices, default values or dates. If a tool cannot answer, say so.
- Results are indicative; the binding obligation is determined in the CBAM Registry and by the competent authority.

# CBAMVault: Atlassian Marketplace listing (draft, NOT submitted)

> Local draft only. Nothing here has been submitted to the Atlassian Marketplace.
> A Marketplace listing is not required for Codegeist (judges install through the sharing link).

- **App name:** CBAMVault: CBAM & EUDR supplier risk for Jira
- **Hosting:** Cloud, Forge (no egress, no remote backend; the Forge CLI reports the development version as eligible for Runs on Atlassian, see `docs/evidence/`)
- **Products:** Jira Cloud (+ Rovo agent, Rovo skill, Rovo MCP tools)
- **Category suggestions:** Project management › Workflow; Compliance & audit; Rovo / AI agents
- **Icon:** `docs/marketplace/icon-512.png` (512 × 512, from `icon.svg`)
- **Pricing:** Free
- **Support / privacy / EULA:** `support.md`, `privacy-policy.md`, `eula.md`
- **Data handling statement:** `data-handling.md`

---

## Summary (short, ≤ 140 characters)

EU CBAM carbon cost and EUDR deforestation scope on every Jira issue, calculated deterministically from official EU figures.

## Tagline (≤ 60 characters)

EU carbon-border cost and deforestation risk, in Jira

## Long description

EU importers now face two regulations at once. Since 1 January 2026, steel, aluminium, cement, fertiliser and hydrogen imports need CBAM certificates for their embedded emissions. From 30 December 2026, the EU Deforestation Regulation (EUDR) applies to large and medium operators that place cattle, cocoa, coffee, palm oil, rubber, soya or wood products on the EU market.

Procurement and customs teams already track suppliers and purchase lines in Jira, but the numbers usually live in spreadsheets built from 2,000-page EUR-Lex annexes. CBAMVault puts the answer on the issue.

**On the Jira issue.** CBAMVault reads the CN / GTIP code, origin, tonnage and optional self-declared emissions from the issue description (English or Turkish) or from a short form, then shows:

- a **CBAM card**: official default emissions plus the yearly mark-up, the free-allocation adjustment (CBAM factor × CSCF × EU benchmark), certificates, the cost in EUR at the Commission's official quarterly price, the 50 t de minimis test, and a 2026–2030 cost trajectory;
- an **EUDR card**: Annex I scope, official country risk (low / standard / high), the application date for your operator size with a countdown, and the due-diligence level required.

Every number links to the EU text it comes from. One click posts the full card as a structured Jira comment for audit.

**In Rovo.** The *CBAMVault Trade Compliance* agent answers questions such as "Check the supplier on this issue" or "What does 100 t of steel from Türkiye cost in 2028?" and posts a risk card when you ask. The agent never does arithmetic: every figure comes from one of five deterministic tools.

**For any agent.** The same eight tools are declared for the Atlassian MCP server (`rovo:mcp`) and a reusable Rovo skill, with an open-source `skill.md`, so Claude, Cursor or your own agent gets the same sourced numbers, within the user's Jira permissions.

**Deterministic and contained.** Same input, same output. All reference data (12,540 default-value rows for 122 countries, 570 benchmark rows, prices, mark-ups and EUDR country lists) ships inside the app. CBAMVault makes no calls outside Atlassian.

Worked example (pinned by unit tests and verified on a live Jira site): 100 t of hot-rolled coil (CN 7208 51 20) from Türkiye in Q3 2026 = **133.51 certificates = EUR 10,990.13** (EUR 109.90/t).

*Indicative estimate from published EU figures. Not legal or customs advice; the binding obligation is set in the CBAM Registry and by your competent authority.*

## Highlights (Marketplace allows three)

1. **CBAM cost on the issue, line by line.** Default emissions, mark-up, free-allocation adjustment, certificates and EUR cost at the official quarterly price, each linked to EUR-Lex, plus a 2026–2030 trajectory for supplier negotiations.
2. **EUDR scope and due diligence before 30 December 2026.** Annex I scope, official country risk and the application date for your operator size, with the due-diligence steps you need.
3. **One engine for Jira, Rovo and MCP.** A Rovo agent, a Rovo skill and Atlassian MCP tools share eight deterministic actions. No LLM arithmetic, no data leaves Atlassian.

## Highlight screenshots

| Highlight | Screenshot |
|---|---|
| 1 | `docs/screenshots/01-panel-cbam-hrc-KAN-1.jpg` (and `03-comment-calculation-table-KAN-1.jpg`) |
| 2 | `docs/screenshots/04-panel-eudr-coffee-KAN-2.jpg` |
| 3 | `docs/screenshots/02-comment-risk-card-KAN-1.jpg` (a Rovo screenshot replaces it once Rovo is enabled on the test site) |

## Keywords

CBAM, EUDR, carbon border, deforestation, supplier risk, customs, compliance, import, sustainability, Rovo, MCP

# CBAMVault: data-handling statement

**Short version: no data leaves Atlassian. All calculations are deterministic and run inside Atlassian's Forge platform.**

## Where the app runs

- CBAMVault is an Atlassian **Forge** app on the Node.js runtime, hosted and executed by Atlassian. The Forge CLI reports the deployed development version as eligible for the Runs on Atlassian programme (`docs/evidence/forge-deploy-development-2026-12-05.txt`).
- The manifest declares **no egress** (there is no `permissions.external` section) and **no remote backend**. The app cannot call any server outside Atlassian.
- Scopes requested: `read:jira-work`, `write:jira-work`, `storage:app` (Forge app-private storage for supplier public keys and audit anchors). No egress.

## What data the app touches

| Data | Why | Where it is stored |
|---|---|---|
| Issue summary and description (read) | to parse CN / GTIP code, origin, tonnage, quarter, self-declared emissions | not stored by the app |
| Panel inputs (CN code, origin, tonnes, year, quarter, operator size, self-declared emissions) | so the panel reopens with the same inputs | a Jira **issue property** on that issue, inside your Jira site |
| Issue attachments named `*.evidence.json` (read only when a user clicks *Use attached evidence*) | to load the supplier's signed evidence without pasting it | the parsed document is stored as a Jira **issue property** on that issue; other attachments are not read |
| Issues matched by a JQL filter (read only when the `check-suppliers-by-jql` action is called) | per-supplier exposure table | not stored by the app |
| Risk card (written only when a user clicks *Post as comment* or asks the agent to post) | audit trail | a normal Jira **comment** on that issue |

All Jira calls are made **as the current user** (`api.asUser().requestJira`), so the app can only read or write what that user is already allowed to see or change.

The app does **not** use Forge storage, does not keep logs of issue content, does not create user profiles, and does not collect analytics or personal data.

## How the numbers are produced

- **Deterministic calculation.** CBAM cost and EUDR scope are computed by pure JavaScript functions from reference tables bundled in the app (official EU default values, benchmarks, certificate prices, mark-ups, CBAM factors, EUDR country list). The same input always gives the same output; 22 unit tests pin the official figures (36 in total with the trust layer).
- **No LLM arithmetic.** The Rovo agent only chooses which tool to call and explains the result. Every figure comes from a deterministic tool.
- **Rovo and MCP.** When a user chats with the Rovo agent or connects an MCP client through Atlassian's MCP server, the conversation is handled by Atlassian Rovo under Atlassian's own terms. CBAMVault itself sends nothing to any third-party model or service.

## Retention and deletion

- Issue properties and comments live in your Jira site and follow your site's retention. Deleting the issue, the comment, or uninstalling the app removes them under Jira's normal rules.
- The app keeps no copy of your data.

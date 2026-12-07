# Research note: Teamwork Graph integration for CBAMVault

Date: 4 December 2026. Status: desk research from the Atlassian developer documentation; nothing was built or run.

## Question

Can CBAMVault link suppliers, purchase issues and checks through the Atlassian Teamwork Graph with the scopes it already has (`read:jira-work`, `write:jira-work`, `storage:app`)?

## Answer

No. It is feasible as a later feature, but not inside the current scopes, and it would change the app's least-privilege statement.

## Why

| Point | What the documentation says | Effect on CBAMVault |
|---|---|---|
| Scopes | Calling the Teamwork Graph API needs its own scopes, named `read:graph:<object>:<product>` (for example `read:graph:issue:jira` for Jira work items). The older product-wide scopes `read:graph:jira` and `read:graph:confluence` are being retired. A scope is needed for every object type a query touches, including intermediate ones. | None of the three current scopes covers it. At least `read:graph:issue:jira` would have to be added, plus one scope per further object type. |
| Read-only | All Teamwork Graph scopes are read-only. | The app could read relationships (issue to project, issue to people, issue to linked work), but it could not write "supplier" or "check" nodes through this API. |
| Writing data in | Data enters the graph through Teamwork Graph connectors, which only Forge apps can add. The connector documentation was not read in detail for this note. | Suppliers and checks as first-class graph objects would need a connector module. That is a separate piece of work and was not assessed. |
| Who can install | Installing an app with Teamwork Graph scopes needs organisation administrator permission. | Today a Jira site admin can install CBAMVault. This would raise the bar for every customer. |
| Existing installs | Adding scopes makes admins consent again before queries return data. | A major version bump; existing installations keep the old version until an admin approves. |
| Failure mode | Missing or disabled scopes do not raise an error: the query succeeds and silently omits what it may not read. | A bulk exposure table built on the graph could be incomplete without saying so. That conflicts with the app's rule of showing the reason for every fallback. Any use would need an explicit completeness check. |
| Identity | Calls run as the current user; a Forge app cannot call the Teamwork Graph API as the app. | Consistent with CBAMVault, where every Jira call already runs `asUser()`. |
| Release stage | The pages disagree: some describe Early Access, the scopes page says Preview. | Not something to depend on for a submission that must keep working during judging. |

## What covers the need today

The use case behind the question was "exposure per supplier across many purchase issues". The `check-suppliers-by-jql` action does that with the existing `read:jira-work` scope: it runs the deterministic check on up to 25 issues matched by a JQL filter and groups the result by the supplier name on each issue. It does not link suppliers across projects or resolve two spellings of one supplier; a graph or a supplier registry would.

## If it is taken up later

1. Decide whether read-only traversal is enough (then `read:graph:issue:jira` and a completeness check), or whether suppliers must be graph objects (then a connector).
2. Confirm the release stage and the exact scope list on the scopes page on the day, and test on a site where an organisation admin can grant them.
3. Update `src/lib/security.js`, the manifest scope test and the data-handling statement in the same change, so the declared scopes and the documents never drift apart.

## Sources

- Teamwork Graph scopes: https://developer.atlassian.com/platform/teamwork-graph/scopes/
- Limitations and considerations: https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/
- Call the Teamwork Graph API from Forge: https://developer.atlassian.com/platform/forge/call-the-teamwork-graph-api/
- Ways to integrate: https://developer.atlassian.com/platform/teamwork-graph/ways-to-integrate/

The table is based on search-result summaries of these pages, not on a full read of each page. Check them again before any implementation decision.

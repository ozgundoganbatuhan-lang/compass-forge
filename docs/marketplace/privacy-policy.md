# CBAMVault: privacy policy (draft)

_Draft of 5 December 2026, not yet published._

This policy explains how the CBAMVault app for Jira Cloud ("the app") handles information. The app is provided by its developer, an individual ("we").

## 1. Summary

The app runs entirely on Atlassian's Forge platform. **No data leaves Atlassian.** We do not receive, store or process your data on our own systems, and we do not sell or share it.

## 2. Information the app processes

When a user opens the app on a Jira issue or uses the CBAMVault Rovo agent or MCP tools, the app reads, inside Atlassian:

- the issue summary and description, to find the CN / GTIP code, country of origin, tonnage and similar trade fields;
- the inputs a user enters in the app panel.

The app writes, only on user action:

- the panel inputs as a Jira issue property on that issue;
- a risk card as a Jira comment, when a user clicks *Post as comment* or asks the agent to post one.

## 3. Personal data

The app is not designed to process personal data. It does not read user profiles, e-mail addresses or contact data. If a user types personal data into an issue description, it stays in Jira; the app only parses trade fields from it and does not store it elsewhere.

## 4. Where data is stored and processed

All processing happens in Atlassian's Forge runtime. Stored data (issue properties, comments) stays in your Jira Cloud site. See Atlassian's privacy policy for how Atlassian hosts Jira and Forge apps, including data residency.

## 5. Third parties

The app makes no network calls outside Atlassian and uses no third-party analytics, tracking or AI services. Rovo chat and the Atlassian MCP server are Atlassian services governed by Atlassian's terms.

## 6. Retention and deletion

We hold no copy of your data. Issue properties and comments follow your Jira site's retention and are removed with the issue or comment, or under Jira's rules when the app is uninstalled.

## 7. Security

Jira access uses the current user's permissions (`asUser`) and only the `read:jira-work`, `write:jira-work` and `storage:app` scopes. `storage:app` is Forge's app-private storage inside Atlassian, used for supplier public keys and audit-chain anchors.

## 8. Your rights and contact

Because we hold no personal data, requests about data in Jira should go to your Jira site administrator. Questions about this policy: open an issue on the app's public GitHub repository.

## 9. Changes

We will update this page and the "Last updated" date if the app's data handling changes.

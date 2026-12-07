// Least-privilege statement shown in the panel's Security section and checked against manifest.yml by the tests.
export const SECURITY = {
  scopes: [
    { scope: 'read:jira-work', why: 'read the issue, its CBAMVault properties, the project\'s issues for the quarter report, and the user\'s project permissions (as the user)' },
    { scope: 'write:jira-work', why: 'save inputs, signed evidence, evidence requests and the audit chain as issue properties; post the risk comment; create the evidence-request sub-task or comment (as the user)' },
    { scope: 'storage:app', why: 'app-private storage for the supplier key registry and audit-chain anchors; not writable through the Jira API' },
  ],
  egress: 'none',
  egressNote: 'No external fetch, no remote backend, no egress permissions in the manifest. All data and crypto run inside Forge.',
  crypto: 'Ed25519 (RFC 8032, strict) and SHA-256 via @noble/ed25519 and @noble/hashes, pure JavaScript',
  dataHandling: 'Jira calls run asUser(), so Jira permissions apply. Inputs are whitelisted and bounded; evidence JSON is size-, depth- and key-limited and rejects __proto__/constructor/prototype keys.',
};

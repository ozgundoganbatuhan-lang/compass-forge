// Stand-in for @forge/bridge in the LOCAL HARNESS ONLY: invoke() posts to scripts/demo-harness.mjs, which calls the
// real resolver in src/index.js against an in-memory Jira. Not used by the deployed app.
export async function invoke(name, payload) {
  const res = await fetch('/invoke', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, payload }) });
  if (!res.ok) throw new Error(`harness invoke ${name} failed (${res.status})`);
  return res.json();
}
export const view = { theme: { enable: async () => {} } };
export const router = { open: (path) => { window.parent.postMessage({ open: path }, '*'); } };

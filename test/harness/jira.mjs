// In-memory Jira Cloud for the harness: just the REST endpoints CBAMVault calls, with Jira's response shapes.
// Everything is fictional; nothing leaves the process.
const db = (globalThis.__fakeJira ||= { issues: new Map(), attachments: new Map(), seq: { issue: 0, attachment: 10000, comment: 20000 }, log: [] });

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
// Jira Cloud style timestamps with a numeric offset (+0300), as the real API returns them for a Türkiye-based user.
const nowIso = () => { const d = new Date(Date.now() + 3 * 3600e3); return `${d.toISOString().slice(0, 23)}+0300`; };

export function reset() {
  db.issues.clear(); db.attachments.clear(); db.log.length = 0; db.readOnly = false;
  db.seq = { issue: 0, attachment: 10000, comment: 20000 };
  globalThis.__forgeKvs?.clear();
}

/** Adds an issue; returns its key. `description` is plain text (one paragraph per line). */
export function addIssue({ project = 'KAN', summary, description = '', type = 'Task', parent = null }) {
  db.seq.issue += 1;
  const key = `${project}-${db.seq.issue}`;
  db.issues.set(key, { key, id: String(10000 + db.seq.issue), project, summary, description, type, parent, properties: {}, attachments: [], comments: [], created: nowIso() });
  return key;
}

/** Attaches a file the way a user (or the supplier) would. */
export function attach(issueKey, filename, text) {
  const issue = db.issues.get(issueKey);
  if (!issue) throw new Error(`no issue ${issueKey}`);
  db.seq.attachment += 1;
  const a = { id: String(db.seq.attachment), filename, size: Buffer.byteLength(text), created: nowIso(), mimeType: 'application/json' };
  issue.attachments.push(a);
  db.attachments.set(a.id, text);
  return a;
}

export const getIssue = (key) => db.issues.get(key);
export const deleteIssue = (key) => db.issues.delete(key);
/** Simulates a user without Edit issues / Administer projects (writes are refused). */
export const setReadOnly = (on) => { db.readOnly = !!on; };
export const allIssues = () => [...db.issues.values()];
export const requestLog = () => db.log;

const adf = (text) => ({ type: 'doc', version: 1, content: String(text).split('\n').map((l) => ({ type: 'paragraph', content: l ? [{ type: 'text', text: l }] : [] })) });
function view(issue, fields, properties) {
  const f = {};
  const want = (n) => !fields || fields.includes(n);
  if (want('summary')) f.summary = issue.summary;
  if (want('description')) f.description = typeof issue.description === 'string' ? adf(issue.description) : issue.description;
  if (want('project')) f.project = { key: issue.project };
  if (want('attachment')) f.attachment = issue.attachments.map((a) => ({ ...a }));
  if (want('parent') && issue.parent) f.parent = { key: issue.parent };
  const out = { id: issue.id, key: issue.key, fields: f };
  if (properties) out.properties = Object.fromEntries(properties.filter((p) => p in issue.properties).map((p) => [p, JSON.parse(JSON.stringify(issue.properties[p]))]));
  return out;
}

/** Tiny JQL: `key in (A-1,B-2)`, `project = KEY` / `project = "KEY"`, optional `AND issuetype not in subTaskIssueTypes()`, ORDER BY ignored. */
function runJql(jql) {
  const k = String(jql).match(/^key in \(([^)]*)\)$/i);
  if (k) {
    const keys = k[1].split(',').map((x) => x.trim());
    if (keys.some((x) => !db.issues.has(x))) return null; // Jira rejects the whole query when one key does not exist
    return keys.map((x) => db.issues.get(x));
  }
  const m = String(jql).match(/project\s*=\s*"?([A-Z][A-Z0-9_]*)"?/i);
  if (!m) return null;
  const noSub = /issuetype\s+not\s+in\s+subTaskIssueTypes\(\)/i.test(jql);
  return allIssues().filter((i) => i.project === m[1].toUpperCase() && !(noSub && i.parent));
}

export async function handle(path, { method = 'GET', body } = {}) {
  const url = new URL(path, 'https://fake.atlassian.net');
  const p = url.pathname;
  const q = url.searchParams;
  db.log.push(`${method} ${p}`);
  let m;
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([^/]+)\/properties\/([^/]+)$/))) {
    const issue = db.issues.get(decodeURIComponent(m[1]));
    if (!issue) return json(404, { errorMessages: ['Issue does not exist'] });
    const k = decodeURIComponent(m[2]);
    if (method === 'GET') return k in issue.properties ? json(200, { key: k, value: issue.properties[k] }) : json(404, { errorMessages: ['property not found'] });
    if (method === 'PUT' && db.readOnly) return json(403, { errorMessages: ['You do not have permission to edit issues'] });
    if (method === 'PUT') { const v = JSON.parse(body); if (JSON.stringify(v).length > 32768) return json(400, { errorMessages: ['too large'] }); issue.properties[k] = v; return json(200, {}); }
    if (method === 'DELETE') { delete issue.properties[k]; return json(204, ''); }
  }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment$/)) && method === 'POST') {
    const issue = db.issues.get(decodeURIComponent(m[1]));
    if (!issue) return json(404, {});
    db.seq.comment += 1;
    issue.comments.push({ id: String(db.seq.comment), body: JSON.parse(body).body });
    return json(201, { id: String(db.seq.comment) });
  }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/createmeta\/([^/]+)\/issuetypes$/))) {
    return json(200, { issueTypes: [{ id: '10001', name: 'Task', subtask: false }, { id: '10003', name: 'Subtask', subtask: true }] });
  }
  if (p === '/rest/api/3/issue' && method === 'POST') {
    const { fields } = JSON.parse(body);
    const parent = fields.parent?.key || null;
    if (parent && !db.issues.has(parent)) return json(400, { errors: { parent: 'not found' } });
    const key = addIssue({ project: fields.project.key, summary: fields.summary, description: fields.description, type: fields.issuetype?.id === '10003' ? 'Subtask' : 'Task', parent });
    if (fields.duedate) db.issues.get(key).duedate = fields.duedate;
    return json(201, { key, id: db.issues.get(key).id });
  }
  if ((m = p.match(/^\/rest\/api\/3\/issue\/([^/]+)$/)) && method === 'GET') {
    const issue = db.issues.get(decodeURIComponent(m[1]));
    if (!issue) return json(404, { errorMessages: ['Issue does not exist'] });
    return json(200, view(issue, q.get('fields')?.split(','), null));
  }
  if ((m = p.match(/^\/rest\/api\/3\/attachment\/content\/(\d+)$/))) {
    return db.attachments.has(m[1]) ? json(200, db.attachments.get(m[1])) : json(404, 'not found');
  }
  if (p === '/rest/api/3/search/jql') {
    const hits = runJql(q.get('jql'));
    if (!hits) return json(400, { errorMessages: ['Unsupported JQL in the harness'] });
    const max = Number(q.get('maxResults')) || 50;
    const start = Number(q.get('nextPageToken') || 0);
    const page = hits.slice(start, start + max);
    const next = start + max < hits.length ? String(start + max) : undefined;
    return json(200, { issues: page.map((i) => view(i, q.get('fields')?.split(','), q.get('properties')?.split(','))), ...(next ? { nextPageToken: next, isLast: false } : { isLast: true }) });
  }
  if (p === '/rest/api/3/mypermissions') return json(200, { permissions: { ADMINISTER_PROJECTS: { havePermission: !db.readOnly }, EDIT_ISSUES: { havePermission: !db.readOnly } } });
  if (p === '/rest/api/3/issue/bulkfetch' && method === 'POST') {
    const { issueIdsOrKeys = [], fields } = JSON.parse(body);
    const found = issueIdsOrKeys.filter((k) => db.issues.has(k));
    return json(200, { issues: found.map((k) => view(db.issues.get(k), fields, null)), issueErrors: issueIdsOrKeys.filter((k) => !db.issues.has(k)).map((k) => ({ key: k, error: 'not found' })) });
  }
  return json(404, { errorMessages: [`harness: no route for ${method} ${p}`] });
}

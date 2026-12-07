// Fake @forge/api: the real `route` (URL-encoding of template values) plus requestJira() routed to the in-memory
// Jira in ../jira.mjs. asUser() and asApp() behave the same here; permissions are not simulated.
import { createRequire } from 'node:module';
import { handle } from '../jira.mjs';

const require = createRequire(import.meta.url);
const { route } = require('../../../node_modules/@forge/api/out/safeUrl.js');

const client = { requestJira: async (r, opts = {}) => handle(String(r.value_ ?? r), opts) };
const api = { asUser: () => client, asApp: () => client };
export { route };
export default api;

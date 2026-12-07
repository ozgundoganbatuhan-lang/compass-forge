// Redirects the three Forge runtime packages to in-memory fakes, so the REAL src/index.js (resolvers and Rovo
// action handlers) runs in Node against a fake Jira. Used by test/wow.test.js and scripts/demo-harness.mjs.
// Usage: node --import ./test/harness/register.mjs ...   (or import it before importing src/index.js)
import { register } from 'node:module';

register('./hooks.mjs', import.meta.url);

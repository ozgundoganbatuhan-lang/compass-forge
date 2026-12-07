// Audit-pack scenario shared by test/pack.test.js and scripts/make-demo-pack.mjs: the "cut our CBAM bill" demo
// (fictional suppliers, fresh keys) run to its end state through the REAL src/index.js against the in-memory Jira,
// then the quarter report exported as an audit pack.
import { seed, supplierAnswers, ARRIVALS, JQL, PROJECT } from './scenario.mjs';

export async function packAfterDemo(app) {
  const keys = await seed();
  const ctx = { extension: { project: { key: PROJECT } }, accountId: 'demo-admin' };
  await app.requestEvidenceBulkAction({ jql: JQL, confirmed: true }, { principal: { accountId: 'demo-admin' } });
  await app.panelResolver.portfolioLoad({ payload: { jql: JQL, intake: true }, context: ctx });
  for (const arrival of ARRIVALS) {
    supplierAnswers(keys, arrival);
    await app.panelResolver.portfolioLoad({ payload: { jql: JQL, intake: true }, context: ctx });
  }
  const report = await app.projectReport(PROJECT, {}, { withPack: true });
  return { keys, report, pack: JSON.parse(report.pack.text) };
}

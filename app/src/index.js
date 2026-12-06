'use strict';
/*
 * Outcomes Compass — Forge backend.
 *
 * All computation lives in src/core/compass-core.js (pure functions over the
 * bundled IPEDS extract). This file only adapts those functions to Forge:
 * UI Kit / Custom UI resolver calls from the macro and the Jira issue panel,
 * the Rovo agent action, and the Jira REST call that turns a benchmark gap
 * into a real issue. The @forge/* imports are guarded so the module can be
 * loaded (and smoke-tested) outside the Forge runtime.
 */
let Resolver, api, route;
try {
  Resolver = require('@forge/resolver').default;
  const forgeApi = require('@forge/api');
  api = forgeApi.default || forgeApi;
  route = forgeApi.route;
} catch (e) {
  Resolver = null; // running outside Forge (local smoke test)
}

const core = require('./core/compass-core');
const data = require('./data/outcomes-extract.json');

const resolver = Resolver ? new Resolver() : { define: function () {}, getDefinitions: () => ({}) };

resolver.define('searchInstitutions', ({ payload }) =>
  core.searchInstitutions(data, payload.query, payload.limit || 25)
    .map(i => ({ unitid: i.unitid, name: i.name, city: i.city, state: i.state })));

resolver.define('getSnapshot', ({ payload }) => core.buildSnapshot(data, payload.unitid));

resolver.define('getDrivers', () => core.buildDriverView(data));

resolver.define('getGaps', ({ payload }) => core.findGaps(data, payload.unitid));

resolver.define('getActionDraft', ({ payload }) => {
  const gaps = core.findGaps(data, payload.unitid) || [];
  const gap = gaps.find(g => g.metricKey === payload.metricKey) || gaps[0];
  return gap ? core.buildActionIssueDraft(gap) : null;
});

resolver.define('getContextFacts', ({ payload }) => core.buildContextFacts(data, payload.unitid));

/*
 * Creates the Jira issue for one benchmark gap. Runs only inside Forge
 * (needs the app user's Jira permissions: write:jira-work). The draft text
 * is exactly what buildActionIssueDraft produces — previewed in the panel
 * before this is called, so what the user sees is what gets filed.
 */
resolver.define('createActionIssue', async ({ payload, context }) => {
  const gaps = core.findGaps(data, payload.unitid) || [];
  const gap = gaps.find(g => g.metricKey === payload.metricKey) || gaps[0];
  if (!gap) return { created: false, reason: 'no action gap for this institution' };
  const draft = core.buildActionIssueDraft(gap);
  if (!api) return { created: false, reason: 'outside Forge runtime', draft };
  const projectKey = payload.projectKey;
  if (!projectKey) return { created: false, reason: 'projectKey required', draft };
  const res = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        summary: draft.summary,
        description: {
          type: 'doc', version: 1,
          content: draft.description.split('\n').map(line => ({
            type: 'paragraph',
            content: line ? [{ type: 'text', text: line }] : [],
          })),
        },
        labels: draft.labels,
      },
    }),
  });
  const body = await res.json();
  return { created: res.ok, issueKey: body.key || null, draft };
});

exports.handler = resolver.getDefinitions();

/* Rovo agent action: getBenchmarkContext (manifest action module). */
exports.contextHandler = async ({ unitid }) => core.answerContextQuestion(data, unitid);

/* Exported for the local smoke test only; unused inside Forge. */
exports._core = core;
exports._data = data;

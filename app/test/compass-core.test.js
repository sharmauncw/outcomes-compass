'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const core = require('../src/core/compass-core');
const data = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'src', 'data', 'outcomes-extract.json'), 'utf8'));

test('extract carries the shipped model numbers, unaltered', () => {
  assert.equal(data.meta.model.r2, 0.745);
  assert.equal(data.meta.model.maePp, 7.15);
  assert.equal(data.meta.model.nTest, 5389);
  assert.equal(data.drivers[0].feature, 'retention_ft');
  assert.equal(data.drivers[0].meanAbsShap, 9.49);
  const nextFive = data.drivers.slice(1, 6).reduce((s, d) => s + d.meanAbsShap, 0);
  assert.ok(data.drivers[0].meanAbsShap > nextFive,
    'retention SHAP exceeds the next five drivers combined');
  assert.ok(data.institutions.length > 2500, 'extract covers the four-year population');
});

test('median handles odd, even and null-filtered inputs', () => {
  assert.equal(core.median([1, 3, 2]), 2);
  assert.equal(core.median([1, 2, 3, 4]), 2.5);
  assert.equal(core.median([null, 5, undefined]), 5);
  assert.equal(core.median([]), null);
});

test('snapshot: institution is never its own peer; medians are real', () => {
  const inst = data.institutions.find(i => i.cluster !== null && i.gradRate150 !== null);
  const snap = core.buildSnapshot(data, inst.unitid);
  assert.ok(snap);
  assert.ok(snap.peerCount >= 10);
  const peers = core.resolvePeers(data, inst).peers;
  assert.ok(!peers.some(p => p.unitid === inst.unitid));
  const gradRow = snap.rows.find(r => r.key === 'gradRate150');
  assert.equal(gradRow.value, inst.gradRate150);
  assert.equal(gradRow.peerMedian, core.median(peers.map(p => p.gradRate150)));
  assert.equal(gradRow.gapPp, Math.round((gradRow.value - gradRow.peerMedian) * 10) / 10);
});

test('peer fallback works for an unclustered institution', () => {
  const inst = data.institutions.find(i => i.cluster === null);
  assert.ok(inst, 'extract contains unclustered institutions');
  const { basis } = core.resolvePeers(data, inst);
  assert.notEqual(basis.kind, 'cluster');
});

test('gaps only fire at or beyond the 3-point threshold, on outcome metrics', () => {
  let found = 0;
  for (const inst of data.institutions.slice(0, 400)) {
    const gaps = core.findGaps(data, inst.unitid);
    for (const g of gaps) {
      found++;
      assert.ok(g.gapPp <= -core.GAP_THRESHOLD_PP);
      assert.ok(['gradRate150', 'gradRate100', 'retentionFt'].includes(g.metricKey),
        'context metrics (Pell share, admission rate) never become action gaps');
    }
  }
  assert.ok(found > 0, 'the real data produces real gaps');
});

test('action issue draft carries the same evidence numbers as the snapshot', () => {
  let draft = null;
  for (const inst of data.institutions.slice(0, 400)) {
    const gaps = core.findGaps(data, inst.unitid);
    if (gaps.length) { draft = core.buildActionIssueDraft(gaps[0]); break; }
  }
  assert.ok(draft);
  assert.ok(draft.summary.includes('gap'));
  assert.ok(draft.description.includes(String(draft.evidence.peerMedian)));
  assert.ok(draft.description.includes('Compass, not a cause'));
  assert.ok(draft.labels.includes('outcomes-compass'));
});

test('context facts and the demo question resolve from the same numbers', () => {
  const inst = data.institutions.find(i => i.cluster !== null);
  const ans = core.answerContextQuestion(data, inst.unitid);
  assert.equal(ans.institution, inst.name);
  assert.ok(ans.peerCount >= 10);
  assert.ok(ans.facts.length >= 5);
  assert.ok(ans.facts.every(f => typeof f.source === 'string' && f.source.length > 0),
    'every context fact is citable');
  const snap = core.buildSnapshot(data, inst.unitid);
  const gradFact = ans.facts.find(f => f.fact === 'gradRate150');
  assert.ok(gradFact.value.includes(String(snap.rows[0].peerMedian)),
    'context layer and macro view quote the identical peer median');
});

test('search finds institutions by name fragment', () => {
  const hits = core.searchInstitutions(data, 'Alabama', 10);
  assert.ok(hits.length > 0 && hits.every(h => h.name.toLowerCase().includes('alabama') || h.state === 'AL'));
  assert.equal(core.buildSnapshot(data, 999999999), null);
});

'use strict';
/*
 * Outcomes Compass — core logic.
 *
 * One pure-function library shared by:
 *   - the Forge backend resolvers (app/src/index.js),
 *   - the Custom UI / local prototype frontend (loads this file directly),
 *   - the node test suite (app/test/compass-core.test.js).
 *
 * Every function takes the bundled IPEDS extract (see tools/build_extract.py)
 * as data. No function invents a number: benchmarks are medians of the peer
 * set, drivers are the SHAP table from the executed IPEDS Outcomes Lab model,
 * and gaps are simple differences against the peer median.
 */
(function (global) {
  var GAP_THRESHOLD_PP = 3.0; // a gap counts as an action gap at >= 3 points below the peer median

  var METRICS = [
    { key: 'gradRate150', label: 'Graduation rate (150% of normal time)', unit: '%', higherIsBetter: true },
    { key: 'gradRate100', label: 'Graduation rate (100% of normal time)', unit: '%', higherIsBetter: true },
    { key: 'retentionFt', label: 'First-year retention (full-time)', unit: '%', higherIsBetter: true },
    { key: 'pellShareUg', label: 'Pell share of undergraduates', unit: '%', higherIsBetter: null },
    { key: 'admissionRate', label: 'Admission rate', unit: '%', higherIsBetter: null },
  ];

  function byId(data, unitid) {
    for (var i = 0; i < data.institutions.length; i++) {
      if (data.institutions[i].unitid === Number(unitid)) return data.institutions[i];
    }
    return null;
  }

  function searchInstitutions(data, query, limit) {
    var q = String(query || '').trim().toLowerCase();
    var out = [];
    for (var i = 0; i < data.institutions.length; i++) {
      var inst = data.institutions[i];
      if (!q || inst.name.toLowerCase().indexOf(q) !== -1 ||
          (inst.state && inst.state.toLowerCase() === q)) {
        out.push(inst);
        if (out.length >= (limit || 25)) break;
      }
    }
    return out;
  }

  /*
   * Peer set resolution, in order:
   *  1. the lab's 2022 k-means cluster (the shipped peer-grouping method),
   *  2. same control + same Carnegie group,
   *  3. same control.
   * The institution itself is always excluded from its own peer set.
   */
  function resolvePeers(data, inst) {
    var peers, basis;
    if (inst.cluster !== null && inst.cluster !== undefined) {
      peers = data.institutions.filter(function (p) {
        return p.cluster === inst.cluster && p.unitid !== inst.unitid;
      });
      var cl = data.clusterLabels[String(inst.cluster)];
      basis = {
        kind: 'cluster',
        label: cl ? cl.label : 'Cluster ' + inst.cluster,
        description: cl ? cl.description : '',
      };
    }
    if (!peers || peers.length < 10) {
      peers = data.institutions.filter(function (p) {
        return p.control === inst.control && p.carnegieGroup === inst.carnegieGroup &&
          p.unitid !== inst.unitid;
      });
      basis = { kind: 'control+carnegie', label: inst.control + ' · ' + inst.carnegieGroup };
    }
    if (peers.length < 10) {
      peers = data.institutions.filter(function (p) {
        return p.control === inst.control && p.unitid !== inst.unitid;
      });
      basis = { kind: 'control', label: inst.control + ' institutions' };
    }
    return { peers: peers, basis: basis };
  }

  function median(values) {
    var v = values.filter(function (x) { return x !== null && x !== undefined; })
      .sort(function (a, b) { return a - b; });
    if (!v.length) return null;
    var mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : Math.round(((v[mid - 1] + v[mid]) / 2) * 10) / 10;
  }

  function round1(x) { return x === null || x === undefined ? null : Math.round(x * 10) / 10; }

  /* VIEW 1 — Peer Outcomes Snapshot (the Confluence macro view). */
  function buildSnapshot(data, unitid) {
    var inst = byId(data, unitid);
    if (!inst) return null;
    var resolved = resolvePeers(data, inst);
    var rows = METRICS.map(function (m) {
      var peerMedian = median(resolved.peers.map(function (p) { return p[m.key]; }));
      var value = inst[m.key];
      var gap = (value !== null && peerMedian !== null) ? round1(value - peerMedian) : null;
      return {
        key: m.key, label: m.label, unit: m.unit,
        value: value, peerMedian: peerMedian, gapPp: gap,
        isActionGap: m.higherIsBetter === true && gap !== null && gap <= -GAP_THRESHOLD_PP,
      };
    });
    return {
      institution: inst,
      peerBasis: resolved.basis,
      peerCount: resolved.peers.length,
      rows: rows,
      dataVersion: data.meta.dataVersion,
      source: data.meta.source,
    };
  }

  /* VIEW 2 — Driver view (the model's SHAP table, honestly labelled). */
  function buildDriverView(data) {
    return {
      drivers: data.drivers,
      model: data.meta.model,
      honestyLabel: data.meta.model.honestyLabel,
    };
  }

  /* Gaps behind VIEW 3 — benchmark gaps large enough to act on. */
  function findGaps(data, unitid) {
    var snap = buildSnapshot(data, unitid);
    if (!snap) return null;
    return snap.rows.filter(function (r) { return r.isActionGap; }).map(function (r) {
      return {
        metricKey: r.key, metricLabel: r.label,
        institutionValue: r.value, peerMedian: r.peerMedian, gapPp: r.gapPp,
        institution: snap.institution, peerBasis: snap.peerBasis, peerCount: snap.peerCount,
      };
    });
  }

  /*
   * VIEW 3 — "From insight to action": a gap becomes a Jira issue draft with
   * the evidence in the body. In the Forge app the panel hands this draft to
   * the Jira REST create-issue call; the draft itself is pure data so it can
   * be previewed, tested and shown identically everywhere.
   */
  function buildActionIssueDraft(gap) {
    var inst = gap.institution;
    var title = 'Close the ' + gap.metricLabel.toLowerCase() + ' gap vs ' +
      gap.peerBasis.label + ' peers (' + Math.abs(gap.gapPp) + ' pts)';
    var body = [
      'Outcomes Compass benchmark evidence',
      '',
      'Institution: ' + inst.name + ' (' + inst.city + ', ' + inst.state + '), IPEDS unitid ' + inst.unitid,
      'Metric: ' + gap.metricLabel,
      'Institution: ' + gap.institutionValue + '% · Peer median (' + gap.peerBasis.label +
        ', n=' + gap.peerCount + '): ' + gap.peerMedian + '% · Gap: ' + gap.gapPp + ' points',
      '',
      'Driver context (model associations, not causes): first-year retention is the ' +
        'strongest signal in the underlying IPEDS model (mean |SHAP| 9.49, more than the ' +
        'next five drivers combined). Treat this issue as a prompt to investigate, ' +
        'not as proof of a lever.',
      '',
      'Data: public NCES IPEDS via the IPEDS Outcomes Lab pipeline. ' +
        'Compass, not a cause.',
    ].join('\n');
    return {
      summary: title,
      description: body,
      labels: ['outcomes-compass', 'benchmark-gap', gap.metricKey],
      evidence: {
        metricKey: gap.metricKey, gapPp: gap.gapPp,
        institutionValue: gap.institutionValue, peerMedian: gap.peerMedian,
      },
    };
  }

  /*
   * Rovo / Teamwork Graph context layer: the same facts the views show,
   * exposed as flat, citable context records so an agent answers with the
   * same numbers. answerContextQuestion resolves the demo question class
   * ("which peers / where is the biggest gap for X") deterministically.
   */
  function buildContextFacts(data, unitid) {
    var snap = buildSnapshot(data, unitid);
    if (!snap) return null;
    var facts = [];
    facts.push({
      subject: snap.institution.name,
      fact: 'peer_set',
      value: snap.peerBasis.label + ' (n=' + snap.peerCount + ')',
      source: 'IPEDS Outcomes Lab peer clustering (2022 k-means, k=4) / control+Carnegie fallback',
    });
    snap.rows.forEach(function (r) {
      if (r.value !== null && r.peerMedian !== null) {
        facts.push({
          subject: snap.institution.name,
          fact: r.key,
          value: r.value + '% vs peer median ' + r.peerMedian + '% (gap ' + r.gapPp + ' pts)',
          source: 'NCES IPEDS via IPEDS Outcomes Lab extract ' + snap.dataVersion,
        });
      }
    });
    data.drivers.slice(0, 3).forEach(function (d) {
      facts.push({
        subject: 'IPEDS graduation-rate model',
        fact: 'driver_' + d.feature,
        value: d.label + ' — mean |SHAP| ' + d.meanAbsShap,
        source: 'IPEDS Outcomes Lab model (R2 ' + data.meta.model.r2 + ', MAE ' +
          data.meta.model.maePp + ' pts, n=' + data.meta.model.nTest + ' test cases)',
      });
    });
    return facts;
  }

  function answerContextQuestion(data, unitid) {
    var facts = buildContextFacts(data, unitid);
    var gaps = findGaps(data, unitid);
    if (!facts) return null;
    var snap = buildSnapshot(data, unitid);
    var biggest = gaps && gaps.length
      ? gaps.slice().sort(function (a, b) { return a.gapPp - b.gapPp; })[0] : null;
    return {
      institution: snap.institution.name,
      peerSet: snap.peerBasis.label,
      peerCount: snap.peerCount,
      biggestGap: biggest ? {
        metric: biggest.metricLabel, gapPp: biggest.gapPp,
        institutionValue: biggest.institutionValue, peerMedian: biggest.peerMedian,
      } : null,
      facts: facts,
    };
  }

  var api = {
    GAP_THRESHOLD_PP: GAP_THRESHOLD_PP,
    METRICS: METRICS,
    byId: byId,
    searchInstitutions: searchInstitutions,
    resolvePeers: resolvePeers,
    median: median,
    buildSnapshot: buildSnapshot,
    buildDriverView: buildDriverView,
    findGaps: findGaps,
    buildActionIssueDraft: buildActionIssueDraft,
    buildContextFacts: buildContextFacts,
    answerContextQuestion: answerContextQuestion,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CompassCore = api;
})(typeof window !== 'undefined' ? window : globalThis);

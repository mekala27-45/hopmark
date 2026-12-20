import { episodes, matchEvents, summarize } from './engine.js';
import { predict } from './model.js';
import { phases, regions, simulate, warmup } from './telemetry.js';

export const limit = 100;
const grid = (start, end, step, scale = 1) =>
  Array.from({ length: (end - start) / step + 1 }, (_, i) => (start + i * step) / scale);

export const cutoffs = {
  fixed: grid(210, 600, 5),
  regional: grid(110, 300, 2, 100),
  stage: grid(110, 300, 2, 100),
  model: grid(5, 99, 1, 100)
};

function median(values) {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return (values[mid] + values[Math.floor((values.length - 1) / 2)]) / 2;
}

// Collapse the two-minute persistence test to one value per minute.
// The stage rule needs max(min(previous, current)) across paired stages.
// Taking the max first would let a DNS spike followed by a TLS spike qualify.
export function pairedScores(rows) {
  const history = rows.filter(r => r.minute < warmup && r.total !== null);
  const medians = history.length ? Object.fromEntries(
    ['total', ...phases].map(key => [key, median(history.map(r => r[key]))])
  ) : null;
  const scores = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1];
    const b = rows[i];
    if (a.minute < warmup || b.minute !== a.minute + 1 ||
        a.total === null || b.total === null) continue;
    const fixed = Math.min(a.total, b.total);
    scores.push({
      region: b.region,
      minute: b.minute,
      fixed,
      regional: medians ? fixed / medians.total : null,
      stage: medians ? Math.max(...phases.map(p => Math.min(a[p], b[p]) / medians[p])) : null,
      model: a.score == null || b.score == null ? null : Math.min(a.score, b.score)
    });
  }
  return scores;
}

export function prepare(rows) {
  return {
    incidents: episodes(rows, 'truth'),
    sites: regions.map(region => pairedScores(rows.filter(row => row.region === region)))
  };
}

export function scoreReplay(replay, policy, threshold) {
  // A gap or a sub-threshold minute leaves a break in the episode indices.
  const alarms = [];
  for (const site of replay.sites) {
    for (const sample of site) {
      const value = sample[policy];
      if (value == null || value < threshold) continue;
      const last = alarms.at(-1);
      if (last && last.region === sample.region && last.end === sample.minute - 1) {
        last.end = sample.minute;
      } else {
        alarms.push({ region: sample.region, start: sample.minute, end: sample.minute });
      }
    }
  }
  return matchEvents(alarms, replay.incidents);
}

export function select(candidates, maxFalse) {
  const eligible = candidates.filter(c => c.fp <= maxFalse);
  return eligible.sort((a, b) => b.tp - a.tp || a.fp - b.fp || b.threshold - a.threshold)[0] ?? null;
}

function tune(replays, policy) {
  const candidates = cutoffs[policy].map(threshold => {
    let tp = 0;
    let fp = 0;
    for (const replay of replays) {
      for (const event of scoreReplay(replay, policy, threshold)) {
        if (event.delay === null) fp++;
        else tp++;
      }
    }
    return { threshold, tp, fp };
  });
  return { selected: select(candidates, limit), eligible: candidates.filter(c => c.fp <= limit).length };
}

function counts() {
  return Object.fromEntries(phases.map(key => [key, 0]));
}

export function evaluate(replays, selected) {
  const pooled = [];
  const detected = counts();
  const delays = new Map();
  let incidents = 0;
  for (const [index, replay] of replays.entries()) {
    incidents += replay.incidents.length;
    const events = scoreReplay(replay, selected.policy, selected.threshold);
    pooled.push(...events);
    for (const event of events) {
      if (event.delay === null) continue;
      const truth = replay.incidents.find(i => i.region === event.region && i.start === event.truthStart);
      detected[truth.phase]++;
      delays.set([index, event.region, event.truthStart].join('/'), event.delay);
    }
  }
  const metrics = summarize(pooled, incidents);
  return { delays, result: { ...metrics, exceededLimit: metrics.fp > limit, detected } };
}

export function paired(model, rule, incidents) {
  let both = 0;
  let modelMinutes = 0;
  let ruleMinutes = 0;
  for (const [id, delay] of model) {
    if (rule.has(id)) {
      both++;
      modelMinutes += delay;
      ruleMinutes += rule.get(id);
    }
  }
  return {
    both, modelOnly: model.size - both, ruleOnly: rule.size - both,
    neither: incidents - model.size - rule.size + both,
    modelDelay: both ? modelMinutes / both : null,
    ruleDelay: both ? ruleMinutes / both : null
  };
}

function split(first) {
  return Array.from({ length: 50 }, (_, i) => prepare(predict(simulate(first + i))));
}

export function study() {
  const validation = split(3001);
  const policies = {};
  for (const policy of Object.keys(cutoffs)) {
    const { selected, eligible } = tune(validation, policy);
    policies[policy] = { gridSize: cutoffs[policy].length, eligible, validation: selected, test: null };
  }

  // All choices are locked before generating the first test row.
  const test = split(4001);
  const byStage = counts();
  for (const replay of test) {
    for (const item of replay.incidents) byStage[item.phase]++;
  }
  const incidents = Object.values(byStage).reduce((a, b) => a + b, 0);
  const matches = {};
  for (const [policy, summary] of Object.entries(policies)) {
    if (!summary.validation) continue;
    const { delays, result } = evaluate(test, { policy, threshold: summary.validation.threshold });
    summary.test = result;
    matches[policy] = delays;
  }
  const comparedWithModel = {};
  for (const key of ['stage', 'regional', 'fixed']) {
    comparedWithModel[key] = matches.model && matches[key] ?
      paired(matches.model, matches[key], incidents) : null;
  }
  return {
    source: 'synthetic', validationSeeds: [3001, 3050], testSeeds: [4001, 4050],
    falsePageLimit: limit, testIncidents: incidents, byStage, policies, comparedWithModel
  };
}

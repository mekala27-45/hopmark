import { readFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import { runReplay, episodes, matchEvents, summarize } from './engine.js';
import { phases, regions, warmup } from './telemetry.js';

const start = 2001;
const count = 50;
const policies = ['baseline', 'regional', 'model'];
const pooled = Object.fromEntries(policies.map(key => [key, []]));
const byStage = Object.fromEntries(phases.map(key => [key, { incidents: 0, detected: 0, phaseCorrect: 0 }]));

// A stronger comparator gets the same clean calibration period as the model.
// Alert after two consecutive totals at least 35% above the regional median.
function regionalAlerts(rows, incidents) {
  const alarms = [];
  for (const region of regions) {
    const local = rows.filter(r => r.region === region);
    const history = local.filter(r => r.minute < warmup && r.total !== null)
      .map(r => r.total).sort((a, b) => a - b);
    if (history.length === 0) continue;
    const mid = Math.floor(history.length / 2);
    const median = (history[mid] + history[Math.floor((history.length - 1) / 2)]) / 2;
    let last = false;
    const tagged = local.map(r => {
      const high = r.minute >= warmup && r.total !== null && r.total >= 1.35 * median;
      const regional = high && last;
      last = high;
      return { ...r, regional };
    });
    alarms.push(...episodes(tagged, 'regional'));
  }
  return matchEvents(alarms, incidents);
}

let total = 0;
let gaps = 0;
const paired = { both: 0, modelOnly: 0, fixedOnly: 0, neither: 0, modelMinutes: 0, fixedMinutes: 0 };
for (let seed = start; seed < start + count; seed++) {
  const { incidents, events, rows } = runReplay({ seed });
  total += incidents.length;
  gaps += rows.filter(r => r.total === null).length;
  events.regional = regionalAlerts(rows, incidents);
  for (const key of policies) pooled[key].push(...events[key]);
  for (const incident of incidents) {
    const matches = e => e.region === incident.region && e.truthStart === incident.start;
    const hit = events.model.find(matches);
    const fixed = events.baseline.find(matches);
    const stage = byStage[incident.phase];
    stage.incidents++;
    if (hit) {
      stage.detected++;
      if (hit.phase === incident.phase) stage.phaseCorrect++;
    }
    if (hit && fixed) {
      paired.both++;
      paired.modelMinutes += hit.delay;
      paired.fixedMinutes += fixed.delay;
    } else if (hit) paired.modelOnly++;
    else if (fixed) paired.fixedOnly++;
    else paired.neither++;
  }
}

const metrics = Object.fromEntries(policies.map(key => [key, summarize(pooled[key], total)]));
const report = {
  source: 'synthetic', firstSeed: start, lastSeed: start + count - 1,
  incidents: total, missingProbes: gaps, metrics, paired, modelByStage: byStage
};
if (process.argv.includes('--check')) {
  deepStrictEqual(report, JSON.parse(readFileSync(new URL('./results.json', import.meta.url), 'utf8')));
  console.log('Reproduced the saved evaluation across ' + total + ' synthetic incidents.');
} else {
  console.log(JSON.stringify(report, null, 2));
}

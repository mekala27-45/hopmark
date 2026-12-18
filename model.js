import { phases, simulate, warmup } from './telemetry.js';

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function features(rows) {
  const history = new Map();
  return rows.map(row => {
    if (!history.has(row.region)) {
      history.set(row.region, {
        samples: phases.map(() => []),
        reference: [],
        previous: [],
        older: [],
      });
    }
    const site = history.get(row.region);
    if (row.total === null) {
      site.previous = site.older = [];
      return null;
    }
    // Only preceding samples set the reference. A cold start is neutral.
    const ratio = phases.map((phase, i) => row[phase] / (site.reference[i] ?? row[phase]));
    if (row.minute < warmup || !site.reference.length) {
      site.reference = phases.map((phase, i) => {
        site.samples[i].push(row[phase]);
        return median(site.samples[i]);
      });
    }
    const phase = phases[ratio.indexOf(Math.max(...ratio))];
    const excess = ratio.map(x => Math.min(2.5, Math.max(0, Math.log2(x))));
    // Require persistent excess on the same stage to distinguish isolated spikes.
    const pair = excess.map((x, i) => Math.min(x, site.previous[i] ?? 0));
    const triple = pair.map((x, i) => Math.min(x, site.older[i] ?? 0));
    const ranked = [...excess].sort((a, b) => b - a);
    const x = [1, ranked[0], ranked[1], Math.max(...pair), Math.max(...triple)];
    site.older = site.previous;
    site.previous = excess;
    return { phase, x };
  });
}

function probability(weights, x) {
  let logit = 0;
  for (let i = 0; i < x.length; i++) logit += weights[i] * x[i];
  return 1 / (1 + Math.exp(-logit));
}

function fit() {
  const training = [];
  for (let seed = 10001; seed <= 10020; seed++) {
    const rows = simulate(seed);
    features(rows).forEach((f, i) => {
      if (f) training.push({ x: f.x, y: Number(rows[i].truth !== null) });
    });
  }
  // Batch logistic regression with momentum. Leave the intercept unpenalized.
  const weights = Array(training[0].x.length).fill(0);
  const velocity = weights.slice();
  for (let step = 0; step < 100; step++) {
    const gradient = weights.map(() => 0);
    for (const { x, y } of training) {
      const residual = probability(weights, x) - y;
      for (let i = 0; i < weights.length; i++) gradient[i] += residual * x[i];
    }
    for (let i = 0; i < weights.length; i++) {
      const penalty = i === 0 ? 0 : 0.002 * weights[i];
      velocity[i] = 0.8 * velocity[i] + gradient[i] / training.length + penalty;
      weights[i] -= 0.8 * velocity[i];
    }
  }
  return weights;
}

let cachedWeights;

export function predict(rows) {
  cachedWeights ??= fit();
  const inputs = features(rows);
  return rows.map((row, i) => ({
    ...row,
    score: inputs[i] ? probability(cachedWeights, inputs[i].x) : null,
    phase: inputs[i]?.phase ?? null,
  }));
}

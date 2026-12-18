export const regions = Object.freeze(['Newark', 'Dublin', 'Singapore']);
export const phases = Object.freeze(['dns', 'tcp', 'tls', 'http']);
export const warmup = 30;

// Nominal stage durations in ms. The detector does not read these values.
const timings = [
  [12, 24, 35, 96],
  [17, 32, 49, 117],
  [24, 50, 66, 132],
];

// Mulberry32 keeps a replay independent of the host's random number generator.
function randomStream(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), state | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function schedule(random) {
  return phases.map((_, i) => {
    const start = warmup + 50 * i + Math.floor(random() * 30);
    const end = start + 5 + Math.floor(random() * 16);
    const phase = phases[Math.floor(random() * phases.length)];
    const severity = random();
    return { start, end, phase, extra: 11 + 220 * severity ** 2 };
  });
}

export function simulate(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer');
  }
  const random = randomStream(seed);
  const sites = regions.map(() => ({
    events: schedule(random),
    offset: random() * 2 * Math.PI,
    missing: 0,
    busy: 0,
  }));
  const rows = [];
  for (let minute = 0; minute < 240; minute++) {
    for (const [index, site] of sites.entries()) {
      const event = site.events.find(e => minute >= e.start && minute < e.end);
      const truth = event?.phase ?? null;
      const region = regions[index];
      if (site.missing === 0 && random() < 0.012) {
        site.missing = 1 + Math.floor(random() * 3);
      }
      if (site.busy === 0 && random() < 0.035) {
        site.busy = 2 + Math.floor(random() * 5);
      }
      const demand = Math.sin(minute / 19 + site.offset);
      const burst = site.busy > 0 ? 0.25 + random() * 0.25 : 0;
      if (site.busy > 0) site.busy--;
      if (site.missing > 0) {
        site.missing--;
        // Retain ground truth even when a probe was lost during an incident.
        rows.push({ minute, region, dns: null, tcp: null, tls: null, http: null, total: null, truth });
        continue;
      }
      const row = { minute, region, total: 0, truth };
      for (const [i, phase] of phases.entries()) {
        const noise = (random() + random() - 1) * 0.36;
        const load = phase === 'http' ? 0.17 * demand + burst : 0.06 * demand + burst * 0.4;
        let ms = timings[index][i] * (1 + noise + load);
        // A lone slow sample can happen in a healthy service.
        if (random() < 0.009) ms += 35 + random() * 170;
        if (phase === truth) ms += event.extra * (0.6 + random() * 0.8);
        row[phase] = Math.round(ms);
        row.total += row[phase];
      }
      rows.push(row);
    }
  }
  return rows;
}

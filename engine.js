import { predict } from './model.js';
import { regions, simulate, warmup } from './telemetry.js';

export const cutoff = 330;

export function markAlerts(rows, threshold) {
  const last = new Map();
  return rows.map(row => {
    const prev = last.get(row.region);
    const ready = row.minute >= warmup && row.total !== null;
    const high = ready && row.score !== null && row.score >= threshold;
    const slow = ready && row.total >= cutoff;
    const adjacent = prev?.minute === row.minute - 1;
    last.set(row.region, { minute: row.minute, high, slow });
    return { ...row, alert: adjacent && high && prev.high, baseline: adjacent && slow && prev.slow };
  });
}

// Fold adjacent positive minutes into one episode, even with interleaved sites.
export function episodes(rows, key) {
  const latest = new Map();
  const spans = [];
  for (const row of rows) {
    if (!row[key]) continue;
    const previous = latest.get(row.region);
    if (previous && previous.end === row.minute - 1 &&
        (key !== 'truth' || previous.phase === row.truth)) {
      previous.end = row.minute;
    } else {
      const span = {
        region: row.region, start: row.minute, end: row.minute,
        phase: key === 'truth' ? row.truth : row.phase
      };
      latest.set(row.region, span);
      spans.push(span);
    }
  }
  return spans;
}

export function matchEvents(alarms, incidents) {
  const used = new Set();
  return alarms.map(alarm => {
    // A page already open before onset can't earn a detection by staying open.
    const incident = incidents.find(i => !used.has(i) && i.region === alarm.region &&
      i.start <= alarm.start && alarm.start <= i.end);
    if (incident) used.add(incident);
    return {
      ...alarm, truthStart: incident?.start ?? null,
      delay: incident ? alarm.start - incident.start : null
    };
  });
}

export function summarize(events, incidentCount) {
  const hits = events.filter(e => e.delay !== null);
  const tp = hits.length;
  return {
    tp, fp: events.length - tp, fn: incidentCount - tp,
    precision: events.length ? tp / events.length : null,
    recall: incidentCount ? tp / incidentCount : null,
    delay: tp ? hits.reduce((n, e) => n + e.delay, 0) / tp : null
  };
}

export function runReplay({ seed = 42, threshold = 0.65 } = {}) {
  if (!Number.isInteger(seed) || seed < 1 || seed > 9999)
    throw new RangeError('seed must be an integer from 1 to 9999');
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)
    throw new RangeError('threshold must be between 0 and 1');
  const rows = markAlerts(predict(simulate(seed)), threshold);
  const incidents = episodes(rows, 'truth');
  const events = {
    model: matchEvents(episodes(rows, 'alert'), incidents),
    baseline: matchEvents(episodes(rows, 'baseline'), incidents)
  };
  const metrics = {
    model: summarize(events.model, incidents.length),
    baseline: summarize(events.baseline, incidents.length)
  };
  return { seed, threshold, cutoff, regions, rows, incidents, events, metrics };
}

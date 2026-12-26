import { phases, warmup } from './telemetry.js';

export const clock = minute => [Math.floor(minute / 60), minute % 60]
  .map(value => String(value).padStart(2, '0')).join(':');

export function matchedAlert(incident, events) {
  return events.find(e => e.region === incident.region && e.truthStart === incident.start);
}

// A page can be active during an incident without having started inside it.
// Use the scorer's match for the final result, even when scrubbing backwards.
export function describeMinute(row, incidents, events) {
  const { minute, region } = row;
  const covers = span => span.region === region && span.start <= minute && minute <= span.end;
  const incident = incidents.find(covers);
  const active = events.find(covers);
  const match = incident && matchedAlert(incident, events);
  const lost = row.total === null;
  let decision = 'No model alert';
  let note = '';

  if (lost) decision = 'Missing';
  else if (minute < warmup) decision = 'Warmup';
  else if (active) {
    if (incident && active.start < incident.start) {
      decision = 'Earlier alert';
      note = `The alert opened at ${clock(active.start)}, before the delay began.`;
    } else if (incident && match && active.start > match.start) {
      decision = 'Repeat alert';
      note = 'Only the first alert during this delay counts.';
    } else {
      decision = active.start === minute ? 'New model alert' : 'Alert ongoing';
    }
  }

  let outcome = '';
  if (incident) {
    const delay = incident.phase.toUpperCase() + ' delay';
    outcome = match
      ? `${delay} detected at ${clock(match.start)} (+${match.start - incident.start} min).`
      : `${delay} missed. No new alert opened during it.`;
  }
  return { decision, note, outcome };
}

// Compare each stage against its own regional warmup. The reference is
// synthetic: it is a sequence of medians, not a single observed request.
export function waterfall(samples, row) {
  if (row.total == null) return null;
  const base = samples.filter(s => s.region === row.region && s.minute < warmup &&
    s.minute < row.minute && s.total != null);
  const ready = row.minute >= warmup && base.length > 0;
  let elapsed = 0, reference = 0;
  const stages = phases.map(key => {
    const values = base.map(s => s[key]).sort((a, b) => a - b);
    const half = Math.floor(values.length / 2);
    const median = !ready ? null : values.length % 2 ? values[half] :
      (values[half - 1] + values[half]) / 2;
    const stage = { key, start: elapsed, duration: row[key], median, origin: reference };
    elapsed += row[key];
    reference += median ?? 0;
    return stage;
  });
  return { stages, span: Math.max(elapsed, reference, 1), count: ready ? base.length : 0 };
}

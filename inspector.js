import { warmup } from './telemetry.js';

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

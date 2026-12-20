// Keep the display timeline separate from the event matcher used for evaluation.
export function incidentLog(replay) {
  const find = (events, item) => events.find(event =>
    event.region === item.region && event.truthStart === item.start);
  return replay.incidents.map(item => {
    const model = find(replay.events.model, item);
    const fixed = find(replay.events.baseline, item);
    return { ...item, model, fixed, jump: model?.start ?? item.start };
  }).sort((a, b) => a.start - b.start || replay.regions.indexOf(a.region) - replay.regions.indexOf(b.region));
}

export function filterLog(log, filter) {
  if (filter === 'missed') return log.filter(item => !item.model);
  if (filter === 'different') return log.filter(item => Boolean(item.fixed) !== Boolean(item.model));
  return log;
}

export function contains(item, region, minute) {
  return item.region === region && minute >= item.start && minute <= item.end;
}

export function adjacent(log, region, minute, delta) {
  if (!log.length) return null;
  const index = log.findIndex(item => contains(item, region, minute));
  if (index >= 0) return log[(index + delta + log.length) % log.length];
  if (delta > 0) return log.find(item => item.jump >= minute) ?? log[0];
  return log.findLast(item => item.jump <= minute) ?? log.at(-1);
}

export function bounds(minute, length, zoom) {
  const span = zoom ? Math.min(60, length) : length;
  const start = Math.max(0, Math.min(length - span, minute - Math.floor(span / 2)));
  return { start, end: start + span - 1 };
}

export function clock(minute) {
  return [Math.floor(minute / 60), minute % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

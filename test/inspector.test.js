import test from 'node:test';
import assert from 'node:assert/strict';
import { incidentLog, filterLog, clock } from '../scope.js';
import { runReplay } from '../engine.js';
import { describeMinute, matchedAlert } from '../inspector.js';

function replayAt(seed, threshold, region) {
  const replay = runReplay({ seed, threshold });
  return minute => describeMinute(
    replay.rows.find(r => r.region === region && r.minute === minute),
    replay.incidents, replay.events.model
  );
}

test('an alert from 03:27 is still open at the start and end of a missed TLS incident', () => {
  const at = replayAt(72, 0.65, 'Singapore');
  assert.equal(at(207).outcome, '');
  for (const minute of [208, 222]) {
    assert.deepEqual(at(minute), {
      decision: 'Earlier alert',
      note: 'The alert opened at 03:27, before the delay began.',
      outcome: 'TLS delay missed. No new alert opened during it.'
    });
  }
  assert.equal(at(223).outcome, '');
});

test('an earlier page can close before a second page detects the same delay', () => {
  const at = replayAt(50, 0.30, 'Newark');
  assert.equal(at(82).decision, 'Earlier alert');
  assert.equal(at(93).decision, 'Missing');
  assert.equal(at(96).decision, 'No model alert');
  assert.equal(at(98).decision, 'New model alert');
  assert.equal(at(99).decision, 'Alert ongoing');
  for (const minute of [82, 93, 96, 98, 99]) {
    assert.equal(at(minute).outcome, 'DNS delay detected at 01:38 (+16 min).');
  }
});

test('a repeated page keeps the first detection, including zero delay', () => {
  const incident = { region: 'Dublin', start: 60, end: 70, phase: 'dns' };
  const events = [
    { region: 'Dublin', start: 60, end: 61, truthStart: 60 },
    { region: 'Dublin', start: 65, end: 70, truthStart: null }
  ];
  const row = { region: 'Dublin', minute: 65, total: 180 };
  const result = describeMinute(row, [incident], events);
  assert.equal(result.decision, 'Repeat alert');
  assert.equal(result.outcome, 'DNS delay detected at 01:00 (+0 min).');
});

test('regions stay isolated and minute zero is a valid match key', () => {
  const incident = { region: 'Newark', start: 0, end: 50, phase: 'http' };
  const events = [{ region: 'Dublin', start: 0, end: 50, truthStart: 0 }];
  const row = { region: 'Newark', minute: 42, total: 210 };
  assert.equal(matchedAlert(incident, events), undefined);
  assert.equal(describeMinute(row, [incident], events).decision, 'No model alert');
  assert.equal(matchedAlert({ ...incident, region: 'Dublin' }, events), events[0]);
});

test('normal detection, warmup and missing observations retain distinct states', () => {
  const at = replayAt(42, 0.65, 'Newark');
  assert.equal(at(0).decision, 'Warmup');
  assert.equal(at(50).decision, 'New model alert');
  assert.equal(at(50).outcome, 'HTTP delay detected at 00:50 (+2 min).');
  const gap = replayAt(42, 0.65, 'Singapore')(195);
  assert.equal(gap.decision, 'Missing');
  assert.match(gap.outcome, /TCP delay missed/);
});

test('inspector and filtered log agree at each jump, including an earlier alert', () => {
  for (const seed of [42, 50, 72]) {
    const replay = runReplay({ seed });
    const log = incidentLog(replay);
    const missed = filterLog(log, 'missed');
    for (const incident of log) {
      const row = replay.rows.find(r => r.region === incident.region && r.minute === incident.jump);
      const view = describeMinute(row, replay.incidents, replay.events.model);
      if (missed.includes(incident)) {
        assert.match(view.outcome, /missed/);
      } else {
        assert.ok(view.outcome.includes('detected at ' + clock(incident.jump)));
      }
      if (seed === 72 && row.region === 'Singapore' && row.minute === 208) {
        assert.ok(missed.includes(incident));
        assert.equal(view.decision, 'Earlier alert');
      }
    }
  }
});

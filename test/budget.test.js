import test from 'node:test';
import assert from 'node:assert/strict';
import { cutoffs, evaluate, paired, pairedScores, prepare, scoreReplay, select } from '../budget.js';
import { runReplay } from '../engine.js';
import { warmup } from '../telemetry.js';

function row(minute, dns = 10, tls = 10, score = 0.5) {
  return {
    minute, region: 'Newark', total: dns + tls + 20, dns, tls, tcp: 10, http: 10,
    truth: null, score
  };
}

test('the same stage must stay high and missing observations reset persistence', () => {
  const rows = [row(0), row(warmup, 30), row(31, 10, 30), row(32, 10, 25),
    { ...row(33), total: null, score: null }, row(34, 10, 30), row(36, 10, 30)];
  const scores = pairedScores(rows);
  assert.deepEqual(scores.map(x => [x.minute, x.stage]), [[31, 1], [32, 2.5]]);
  assert.equal(scores[0].regional, 1.5);
  assert.equal(scoreReplay(prepare(rows), 'stage', 2.5)[0].start, 32);
});

test('no observed reference means no relative alerts', () => {
  const rows = [{ ...row(0), total: null }, row(30), row(31)];
  const replay = prepare(rows);
  assert.deepEqual(scoreReplay(replay, 'stage', 1.1), []);
  assert.deepEqual(scoreReplay(replay, 'regional', 1.1), []);
  assert.equal(scoreReplay(replay, 'fixed', 40).length, 1);
});

test('a stricter threshold can split one false page into two', () => {
  const rows = [0.9, 0.9, 0.6, 0.9, 0.9].map((score, i) => row(30 + i, 10, 10, score));
  const replay = prepare(rows);
  const starts = cutoff => scoreReplay(replay, 'model', cutoff).map(e => e.start);
  assert.deepEqual(starts(0.5), [31]);
  assert.deepEqual(starts(0.8), [31, 34]);
});

test('grid includes both endpoints, even at fractional steps', () => {
  for (const [policy, first, last, size] of [
    ['fixed', 210, 600, 79], ['regional', 1.1, 3, 96],
    ['stage', 1.1, 3, 96], ['model', 0.05, 0.99, 95]
  ]) {
    assert.deepEqual([cutoffs[policy][0], cutoffs[policy].at(-1), cutoffs[policy].length],
      [first, last, size]);
  }
});

test('budget is inclusive, ties prefer fewer false pages then the higher cutoff', () => {
  const candidates = [
    { threshold: 1, tp: 10, fp: 4 }, { threshold: 2, tp: 9, fp: 2 },
    { threshold: 3, tp: 9, fp: 2 }, { threshold: 4, tp: 9, fp: 3 },
    { threshold: 5, tp: 8, fp: 1 }
  ];
  for (const max of [2, 3]) {
    assert.deepEqual(select(candidates, max), candidates[2]);
    assert.deepEqual(select([...candidates].reverse(), max), candidates[2]);
  }
  assert.equal(select(candidates, 0), null);
});

test('paired scores reproduce every alert and match from the existing demo', () => {
  const withoutPhase = ({ region, start, end, truthStart, delay }) =>
    ({ region, start, end, truthStart, delay });
  const ordered = events => events.map(withoutPhase).sort((a, b) =>
    a.region.localeCompare(b.region) || a.start - b.start);
  for (const seed of [42, 73, 95]) {
    const { rows, events } = runReplay({ seed });
    const replay = prepare(rows);
    assert.deepEqual(ordered(scoreReplay(replay, 'fixed', 330)), ordered(events.baseline));
    assert.deepEqual(ordered(scoreReplay(replay, 'model', 0.65)), ordered(events.model));
  }
});

test('same region and minute in separate replays represent distinct incidents', () => {
  const replay = prepare([row(30), { ...row(31), truth: 'tcp' }]);
  const { delays, result } = evaluate([replay, replay], { policy: 'fixed', threshold: 40 });
  assert.equal(delays.size, 2);
  assert.equal(result.detected.tcp, 2);
  assert.equal(result.delay, 0);
  assert.deepEqual(paired(delays, delays, 2), {
    both: 2, modelOnly: 0, ruleOnly: 0, neither: 0, modelDelay: 0, ruleDelay: 0
  });
  assert.equal(paired(delays, new Map(), 2).modelDelay, null);
});

test('test results can breach the budget without changing the selected policy', () => {
  const replay = prepare([row(30), row(31)]);
  const selected = Object.freeze({ policy: 'fixed', threshold: 40 });
  const { result } = evaluate(Array(101).fill(replay), selected);
  assert.equal(result.fp, 101);
  assert.equal(result.exceededLimit, true);
  assert.equal(result.delay, null);
});

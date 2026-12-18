import test from 'node:test';
import assert from 'node:assert/strict';
import { markAlerts, episodes, matchEvents, summarize, runReplay } from '../engine.js';

const sample = (minute, region = 'A', total = 330) => ({
  minute, region, total, score: total === null ? null : 0.65, phase: 'tls'
});

test('only adjacent high minutes after warmup count, independently by site', () => {
  const rows = [
    sample(29), sample(30), sample(30, 'B'), sample(31), sample(31, 'B', null),
    sample(32), sample(32, 'B'), sample(34), sample(35, 'A', null), sample(36)
  ];
  const marked = markAlerts(rows, 0.65);
  for (const key of ['alert', 'baseline']) {
    assert.deepEqual(marked.map(r => r[key]), [false,false,false,true,false,true,false,false,false,false]);
    assert.deepEqual(episodes(marked, key), [{ region: 'A', start: 31, end: 32, phase: 'tls' }]);
  }
});

test('no credit for a page opened too early, at another site or duplicated', () => {
  const spans = [{region:'A', start:5, end:12}, {region:'B', start:20, end:25}];
  const alarms = [
    {region:'A', start:2, end:6}, {region:'B', start:5, end:6},
    {region:'A', start:8, end:9}, {region:'A', start:12, end:16}
  ];
  const events = matchEvents(alarms, spans);
  assert.deepEqual(events.map(e => e.delay), [null,null,3,null]);
  assert.deepEqual(summarize(events, 2), {tp:1, fp:3, fn:1, precision:0.25, recall:0.5, delay:3});
  assert.equal(matchEvents([{region:'B', start:25}], spans)[0].delay, 5);
  assert.equal(matchEvents([{region:'B', start:20}], spans)[0].delay, 0);
});

test('undefined metrics are null, never perfect scores', () => {
  assert.deepEqual(summarize([], 0), {tp:0, fp:0, fn:0, precision:null, recall:null, delay:null});
  assert.equal(summarize([], 1).recall, 0);
});

test('replaying a new threshold cannot change labels or the fixed policy', () => {
  const a = runReplay({threshold:0});
  const b = runReplay({threshold:1});
  assert.equal(a.incidents.length, 12);
  assert.deepEqual(a.incidents, b.incidents);
  assert.deepEqual(a.events.baseline, b.events.baseline);
  assert.equal(b.metrics.model.fn, 12);
  assert.ok(a.events.model.length > 0);
  assert.ok(a.rows.every(r => r.total !== null || (!r.alert && !r.baseline)));
});

test('rejects training seeds and invalid thresholds', () => {
  for (const seed of [0, 1.5, 10001, '42']) assert.throws(() => runReplay({seed}), RangeError);
  for (const threshold of [NaN, null, -1, 1.1]) assert.throws(() => runReplay({threshold}), RangeError);
});

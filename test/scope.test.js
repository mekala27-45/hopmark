import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { app } from '../server.js';
import { runReplay } from '../engine.js';
import { incidentLog, filterLog, adjacent, contains, bounds, clock } from '../scope.js';

test('seed 42 separates a real model hit from a missed alert at 320 ms', () => {
  const replay = runReplay();
  const log = incidentLog(replay);
  const [hit] = filterLog(log, 'different');
  assert.equal(log.length, 12);
  assert.deepEqual([hit.region, hit.phase, clock(hit.start), clock(hit.jump)],
    ['Newark', 'http', '00:48', '00:50']);
  assert.equal(hit.model.delay, 2);
  assert.equal(hit.fixed, undefined);
  const probe = replay.rows.find(row => row.minute === hit.jump && row.region === hit.region);
  assert.deepEqual([probe.total, probe.alert, probe.baseline], [320, true, false]);
  const [miss] = filterLog(log, 'missed');
  assert.deepEqual([miss.region, miss.phase, miss.start, miss.jump], ['Singapore', 'dns', 39, 39]);
});

test('keyboard steps preserve simultaneous incidents, wrap and respect the filter', () => {
  const log = incidentLog(runReplay());
  const first = log[0];
  assert.equal(log[1].start, log[2].start);
  assert.equal(adjacent(log, 'Newark', 50, 1).region, 'Dublin');
  assert.equal(adjacent(log, 'Dublin', 49, -1).region, 'Newark');
  assert.equal(adjacent(log, first.region, first.end, -1), log.at(-1));
  assert.equal(adjacent(log, log.at(-1).region, log.at(-1).start, 1), first);
  const visible = filterLog(log, 'missed');
  assert.equal(adjacent(visible, 'Dublin', 0, 1), visible[0]);
  assert.equal(adjacent(visible, 'Dublin', 239, -1), visible.at(-1));
  assert.equal(adjacent([], 'Newark', 1, 1), null);
  assert.equal(contains(first, first.region, first.end + 1), false);
});

test('all threshold settings preserve independent fixed hits and injected event counts', () => {
  for (const threshold of [0.05, 0.65, 0.95]) {
    const replay = runReplay({ threshold });
    const log = incidentLog(replay);
    assert.equal(filterLog(log, 'missed').length, replay.metrics.model.fn);
    assert.equal(log.filter(i => i.fixed).length, replay.metrics.baseline.tp);
    const split = filterLog(log, 'different');
    assert.ok(split.every(item => !!item.fixed !== !!item.model));
    assert.equal(split.length, log.filter(item => !!item.fixed !== !!item.model).length);
    assert.equal(replay.rows.length, 720);
    assert.equal(log.length, 12);
  }
});

test('zoom keeps every selected minute in range and never invents a fifth hour', () => {
  for (let minute = 0; minute < 240; minute++) {
    const { start, end } = bounds(minute, 240, true);
    assert.equal(end - start + 1, 60);
    assert.ok(start <= minute && minute <= end);
    assert.ok(start >= 0 && end <= 239);
    assert.deepEqual(bounds(minute, 240, false), { start: 0, end: 239 });
  }
  assert.equal(clock(239), '03:59');
});

test('the local server serves the same scope module and frozen benchmark as Pages', async t => {
  const server = app().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const scope = await fetch(origin + '/scope.js');
  assert.match(scope.headers.get('content-type'), /^text\/javascript/);
  assert.match(await scope.text(), /export function incidentLog/);
  const report = await fetch(origin + '/results.json');
  assert.match(report.headers.get('content-type'), /^application\/json/);
  assert.ok(await report.json());
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { predict } from '../model.js';
import { phases, regions, simulate, warmup } from '../telemetry.js';

test('a seed reproduces the replay, including probe loss', () => {
  const rows = simulate(71);
  assert.deepEqual(simulate(71), rows);
  assert.notDeepEqual(simulate(72), rows);
  assert.ok(rows.some(row => row.total === null));
  for (const bad of [-1, 2 ** 32, 3.5, NaN, '71']) {
    assert.throws(() => simulate(bad), RangeError);
  }
});

test('each minute has one complete row or one explicit gap per region', () => {
  const rows = simulate(73);
  assert.equal(rows.length, 240 * regions.length);
  rows.forEach((row, i) => {
    assert.equal(row.minute, Math.floor(i / regions.length));
    assert.equal(row.region, regions[i % regions.length]);
    const times = phases.map(p => row[p]);
    if (row.total === null) {
      assert.ok(times.every(t => t === null));
    } else {
      assert.ok(times.every(t => Number.isInteger(t) && t > 0));
      assert.equal(row.total, times.reduce((a, b) => a + b));
    }
  });
});

test('four separate incidents per region follow the calibration window', () => {
  const rows = simulate(74);
  for (const region of regions) {
    const events = [];
    let current;
    for (const row of rows.filter(r => r.region === region)) {
      if (row.minute < warmup) assert.equal(row.truth, null);
      if (row.truth === null) {
        current = null;
        continue;
      }
      assert.ok(phases.includes(row.truth));
      if (!current) {
        current = { phase: row.truth, duration: 0 };
        events.push(current);
      }
      assert.equal(row.truth, current.phase);
      current.duration++;
    }
    assert.equal(events.length, 4);
    assert.ok(events.every(e => e.duration >= 5 && e.duration <= 20));
  }
});

test('scores are causal and insensitive to labels or other regions', () => {
  const rows = simulate(75).map(r => Object.freeze(r));
  const result = predict(rows);
  const prefix = rows.slice(0, 350).map(r => ({ ...r, truth: 'dns' }));
  const scores = rs => rs.map(({ score, phase }) => [score, phase]);
  assert.deepEqual(scores(predict(prefix)), scores(result.slice(0, prefix.length)));
  const dublin = r => r.region === 'Dublin';
  assert.deepEqual(predict(rows.filter(dublin)), result.filter(dublin));
  for (const row of result) {
    if (row.total === null) {
      assert.equal(row.score, null);
      assert.equal(row.phase, null);
    } else {
      assert.ok(Number.isFinite(row.score) && row.score >= 0 && row.score <= 1);
      assert.ok(phases.includes(row.phase));
    }
  }
});

test('repeated delays outrank an isolated spike and a gap breaks persistence', () => {
  const readings = [...Array(warmup).fill(10), 60, 60, 60, null, 60];
  const rows = readings.map((dns, minute) => ({
    region: 'Newark', minute, dns, truth: null,
    tcp: dns ? 20 : null, tls: dns ? 30 : null, http: dns ? 95 : null,
    total: dns ? dns + 145 : null,
  }));
  const [spike, second, third, gap, after] = predict(rows).slice(warmup);
  assert.equal(third.phase, 'dns');
  assert.ok(second.score > spike.score);
  assert.ok(third.score > 0.65);
  assert.equal(gap.score, null);
  assert.equal(after.score, spike.score);
});

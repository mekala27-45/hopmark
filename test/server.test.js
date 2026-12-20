import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { app } from '../server.js';
import { runReplay } from '../engine.js';

test('API and browser engine agree, invalid requests cannot select files or training seeds', async t => {
  const server = app().listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const get = (path, options) => fetch('http://127.0.0.1:' + server.address().port + path, options);
  const response = await get('/api/replay?seed=48&threshold=0.7');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), runReplay({seed:48, threshold:0.7}));
  for (const path of ['/', '/ui.js', '/styles.css', '/model.js', '/engine.js', '/telemetry.js', '/inspector.js',
    '/compare.html', '/compare.css', '/compare.js', '/docs/alert-budget.json']) {
    const asset = await get(path);
    assert.equal(asset.status, 200, path);
    assert.ok((await asset.text()).length > 100);
    assert.equal(asset.headers.get('x-content-type-options'), 'nosniff');
  }
  for (const query of ['seed=', 'seed=10001', 'threshold=-1', 'seed=1&seed=2', 'mode=all', 'threshold=NaN']) {
    assert.equal((await get('/api/replay?' + query)).status, 400);
  }
  assert.equal((await get('/api/replay', {method:'POST'})).status, 405);
  for (const path of ['/package.json','/server.js','/.git/config','/%2e%2e/README.md']) {
    assert.equal((await get(path)).status, 404);
  }
});

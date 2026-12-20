import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { runReplay } from './engine.js';

const assets = new Map([
  ['/', 'index.html'], ['/index.html', 'index.html'], ['/styles.css', 'styles.css'],
  ['/results.json', 'results.json'],
  ['/compare.html', 'compare.html'], ['/compare.js', 'compare.js'],
  ['/compare.css', 'compare.css'], ['/docs/alert-budget.json', 'docs/alert-budget.json'],
  ...['ui', 'scope', 'inspector', 'engine', 'telemetry', 'model'].map(name => ['/' + name + '.js', name + '.js'])
]);
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json' };

function options(params) {
  const values = {};
  for (const [name, value] of params) {
    if (!['seed', 'threshold'].includes(name) || Object.hasOwn(values, name) ||
        !/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/.test(value)) {
      throw new RangeError('Pass a single decimal value per option (seed, threshold)');
    }
    values[name] = Number(value);
  }
  return values;
}

export function app() {
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    const send = (status, data, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' });
      res.end(type === 'application/json' ? JSON.stringify(data) : data);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return send(405, { error: 'Read only' });
    }
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/api/replay') return send(200, runReplay(options(url.searchParams)));
      const file = assets.get(url.pathname);
      if (!file) return send(404, { error: 'Not found' });
      send(200, await readFile(new URL(file, import.meta.url)), mime[file.split('.').at(-1)]);
    } catch (error) {
      if (error instanceof RangeError) return send(400, { error: error.message });
      if (error.code === 'ERR_INVALID_URL') return send(400, { error: 'Bad URL' });
      send(500, { error: 'Could not load replay' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = app();
  server.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () => {
    console.log('Hopmark running at http://127.0.0.1:' + server.address().port);
  });
}

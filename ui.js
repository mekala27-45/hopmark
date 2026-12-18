import { runReplay } from './engine.js';
import { clock, describeMinute, matchedAlert } from './inspector.js';
import { phases, warmup } from './telemetry.js';

const byId = id => document.getElementById(id);
const cursor = byId('cursor');
const threshold = byId('threshold');
const seed = byId('seed');
const percent = x => x == null ? 'N/A' : (100 * x).toFixed(1) + '%';

let replay, region, samples, incidents, activeSeed, activeThreshold;

function element(tag, text, className = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function drawChart() {
  if (!samples) return;
  const trace = byId('trace');
  const css = getComputedStyle(byId('chart'));
  const left = parseFloat(css.getPropertyValue('--axis'));
  const right = trace.clientWidth - parseFloat(css.getPropertyValue('--end'));
  if (right <= left) return;
  trace.replaceChildren();

  function draw(tag, attrs, text) {
    const mark = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) mark.setAttribute(key, value);
    if (text != null) mark.textContent = text;
    trace.append(mark);
  }
  const step = (right - left) / (samples.length - 1);
  const x = minute => left + minute * step;
  const maximum = Math.ceil(Math.max(330, ...samples.map(r => r.total)) / 100) * 100;
  const y = total => 151 - 135 * total / maximum;
  const risk = score => 241 - score * 46;
  const axis = (height, label) => {
    draw('line', { x1: left, x2: right, y1: height, y2: height, stroke: '#dee5e1' });
    draw('text', { x: left - 8, y: height + 4, fill: 'currentColor', 'text-anchor': 'end' }, label);
  };
  for (const item of incidents.filter(i => i.region === region)) {
    draw('rect', { x: x(item.start) - step / 2, y: 12, width: (item.end - item.start + 1) * step,
      height: 140, fill: '#ffe7d3' });
  }
  for (const row of samples.filter(r => r.total == null)) {
    draw('rect', { x: x(row.minute) - step / 2, width: Math.max(2, step), y: 12, height: 140, fill: '#dadfdf' });
  }
  for (let i = 0; i <= 4; i++) {
    const value = maximum * i / 4;
    axis(y(value), i === 4 ? value + 'ms' : value);
  }
  axis(risk(0), '0%');
  axis(risk(1), '100%');

  function line(key, project, color) {
    let d = '';
    let start = true;
    for (const row of samples) {
      const value = row[key];
      if (value == null) {
        start = true;
      } else {
        d += (start ? 'M' : 'L') + x(row.minute).toFixed(2) + ',' + project(value).toFixed(2);
        start = false;
      }
    }
    draw('path', { d, fill: 'none', stroke: color, 'stroke-width': 1.8, 'stroke-linejoin': 'round' });
  }
  line('total', y, '#087464');
  line('score', risk, '#4c639d');
  draw('text', { x: left, y: 178, fill: '#40588f' }, 'Model score');
  draw('text', { x: right, y: 178, 'text-anchor': 'end', fill: '#994422' },
    'Cutoff ' + Math.round(activeThreshold * 100) + '%');
  const cutoff = risk(activeThreshold);
  draw('line', { x1: left, x2: right, y1: cutoff, y2: cutoff, stroke: '#af552f', 'stroke-dasharray': '4 4' });
  for (const minute of [0, 60, 120, 180, 239]) {
    draw('text', { x: x(minute), y: 263, 'text-anchor': 'middle', fill: 'currentColor' }, clock(minute));
  }
  const sample = samples[cursor.valueAsNumber];
  const at = x(sample.minute);
  draw('line', { x1: at, x2: at, y1: 10, y2: 152, stroke: '#133c32' });
  draw('line', { x1: at, x2: at, y1: 192, y2: 242, stroke: '#133c32' });
  if (sample.total != null) {
    for (const height of [y(sample.total), risk(sample.score)]) {
      draw('circle', { cx: at, cy: height, r: 4.5, fill: '#133c32', stroke: 'white', 'stroke-width': 2 });
    }
  }
}

function inspect(minute) {
  cursor.valueAsNumber = minute;
  const row = samples[minute];
  const lost = row.total == null;
  const idle = lost || minute < warmup;
  const { decision, note, outcome } = describeMinute(row, replay.incidents, replay.events.model);
  const total = lost ? 'No probe' : row.total + ' ms';
  cursor.setAttribute('aria-valuetext', [region, clock(minute), total, decision, note,
    outcome && 'Final result. ' + outcome].filter(Boolean).join(', '));
  byId('previous').disabled = minute === 0;
  byId('next').disabled = minute === samples.length - 1;
  byId('clock').textContent = clock(minute) + ' UTC';
  byId('total').textContent = total;
  byId('decision').className = idle ? 'idle' : row.alert ? 'alert' : '';
  byId('decision').textContent = decision;
  byId('probability').textContent = lost ? 'No score' : percent(row.score) + ' score';
  byId('fixed').textContent = idle ? 'Inactive' : row.baseline ? 'Alert' : 'No alert';
  byId('phases').replaceChildren(...phases.map(key => {
    const container = element('div', '', 'phase');
    const bar = document.createElement('progress');
    bar.max = row.total ?? 1;
    bar.value = row[key] ?? 0;
    bar.setAttribute('aria-hidden', 'true');
    container.append(element('span', key.toUpperCase()), bar, element('span', lost ? 'N/A' : row[key] + ' ms'));
    return container;
  }));
  const truth = row.truth ? row.truth.toUpperCase() + ' delay injected.' : 'No injected delay.';
  let detail = (row.phase || '').toUpperCase() + ' has the highest ratio to its warmup median.';
  if (idle) detail = lost ? 'This missing probe resets both streaks.' : 'Building the regional reference. Alerts are off.';
  byId('interpretation').textContent = detail + ' ' + (note || truth);
  byId('outcome').hidden = !outcome;
  byId('result').textContent = outcome;
  for (const item of incidents) {
    const selected = region === item.region && minute >= item.start && minute <= item.end;
    item.button.setAttribute('aria-current', String(selected));
  }
  drawChart();
}

function selectRegion(name, minute) {
  region = name;
  samples = replay.rows.filter(row => row.region === region);
  for (const button of byId('region').children) {
    button.setAttribute('aria-pressed', String(button.textContent === region));
  }
  inspect(minute);
}

function showResults() {
  const delay = x => x == null ? 'N/A' : x.toFixed(1) + ' min';
  const metrics = [
    ['Precision', 'precision', percent],
    ['Recall', 'recall', percent],
    ['Detected', 'tp', String],
    ['False alerts', 'fp', String],
    ['Missed', 'fn', String],
    ['Mean delay', 'delay', delay],
  ];
  const { model, baseline } = replay.metrics;
  byId('metrics').replaceChildren(...metrics.map(([name, key, format]) => {
    const tr = document.createElement('tr');
    const th = element('th', name);
    th.scope = 'row';
    tr.append(th, element('td', format(model[key])), element('td', format(baseline[key])));
    return tr;
  }));

  incidents = [...replay.incidents].sort((a, b) => a.start - b.start).map(item => {
    const match = matchedAlert(item, replay.events.model);
    const button = element('button', '', 'incident');
    button.append(
      element('time', clock(item.start) + '–' + clock(item.end)),
      element('b', item.region),
      element('small', item.phase.toUpperCase()),
      element('span', match ? 'Alert +' + match.delay + ' min' : 'Missed', match ? 'status' : 'status miss'),
    );
    button.addEventListener('click', () => {
      selectRegion(item.region, match?.start ?? item.start);
      byId('chart').scrollIntoView({ block: 'nearest' });
    });
    return { ...item, button, match };
  });
  byId('incidents').replaceChildren(...incidents.map(item => item.button));
}

function refresh() {
  if (!seed.reportValidity()) {
    seed.value = activeSeed ?? 42;
  }
  const reset = seed.valueAsNumber !== activeSeed;
  activeSeed = seed.valueAsNumber;
  activeThreshold = threshold.valueAsNumber / 100;
  byId('cutoff').value = threshold.value + '%';
  replay = runReplay({ seed: activeSeed, threshold: activeThreshold });
  if (!region) {
    for (const name of replay.regions) {
      const button = element('button', name);
      button.addEventListener('click', () => selectRegion(name, cursor.valueAsNumber));
      byId('region').append(button);
    }
  }
  showResults();
  if (reset) {
    const first = replay.events.model.find(event => event.truthStart != null) ?? incidents[0];
    selectRegion(first.region, first.start);
  } else {
    selectRegion(region, cursor.valueAsNumber);
  }
}

function download() {
  const fields = ['minute', 'region', ...phases, 'total', 'score', 'phase', 'alert', 'baseline', 'truth'];
  const lines = [['seed', 'threshold', ...fields].join(',')];
  for (const row of replay.rows) {
    lines.push([activeSeed, activeThreshold, ...fields.map(key => row[key])].join(','));
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  link.download = 'hopmark-' + activeSeed + '-' + Math.round(activeThreshold * 100) + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

byId('previous').addEventListener('click', () => inspect(cursor.valueAsNumber - 1));
byId('next').addEventListener('click', () => inspect(cursor.valueAsNumber + 1));
byId('download').addEventListener('click', download);
cursor.addEventListener('input', () => inspect(cursor.valueAsNumber));
threshold.addEventListener('input', refresh);
seed.addEventListener('change', refresh);
new ResizeObserver(drawChart).observe(byId('chart'));
refresh();

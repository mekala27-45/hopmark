import { runReplay } from './engine.js';
import { phases, warmup } from './telemetry.js';
import { describeMinute, waterfall } from './inspector.js?v=waterfall';
import { incidentLog, filterLog, contains, adjacent, bounds, clock } from './scope.js?v=incident-result';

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

let windowRange;
let zoom = false;
let visible = [];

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
  const {start, end} = windowRange;
  const rows = samples.slice(start, end + 1);
  const step = (right - left) / (end - start);
  const x = minute => left + (minute - start) * step;
  const ceiling = Math.ceil(Math.max(330, ...samples.map(r => r.total)) / 100) * 100;
  const y = total => 156 - 126 * total / ceiling;
  const risk = score => 257 - score * 58;
  function label(x, y, text, color = '#94aabe', align = 'start') {
    draw('text', { x, y, fill: color, 'text-anchor': align }, text);
  }
  function segment(x1, y1, x2, y2, stroke, dash) {
    draw('line', { x1, y1, x2, y2, stroke, 'stroke-dasharray': dash ?? 'none' });
  }
  function band(from, to, top, height, fill) {
    const min = Math.max(left, x(from) - step / 2);
    const max = Math.min(right, x(to) + step / 2);
    if (min < max) draw('rect', { x: min, y: top, width: Math.max(1.5, max - min), height, fill });
  }
  for (const item of incidents.filter(i => i.region === region)) {
    band(item.start, item.end, 30, 126, '#412f24');
    band(item.start, item.end, 199, 58, '#412f24');
  }
  for (const r of rows) {
    if (r.total === null) {
      band(r.minute, r.minute, 30, 126, '#485569');
      band(r.minute, r.minute, 199, 58, '#485569');
    }
  }
  for (let minute = start; minute < end; minute += zoom ? 5 : 15) {
    segment(x(minute), 30, x(minute), 156, '#273449');
    segment(x(minute), 199, x(minute), 257, '#273449');
  }
  for (let i = 0; i <= 4; i++) {
    const value = ceiling * i / 4;
    segment(left, y(value), right, y(value), '#273449');
    label(left - 7, y(value) + 4, value, undefined, 'end');
  }
  for (const n of [0, 1]) {
    segment(left, risk(n), right, risk(n), '#273449');
    label(left - 7, risk(n) + 4, n * 100 + '%', undefined, 'end');
  }
  const cyan = '#52eee1', orange = '#ffae6b', violet = '#b6acff';
  label(left, 15, 'REQUEST / ms', cyan);
  label(right, 15, 'RULE 330 ms', orange, 'end');
  label(left, 184, 'RISK / %', violet);
  label(right, 184, 'CUTOFF ' + Math.round(activeThreshold * 100) + '%', orange, 'end');
  for (const h of [risk(activeThreshold), y(330)]) segment(left, h, right, h, orange, '5 4');

  function line(key, project, color) {
    let d = '';
    let move = true;
    for (const row of rows) {
      const value = row[key];
      if (value == null) {
        move = true;
      } else {
        d += (move ? 'M' : 'L') + x(row.minute).toFixed(2) + ',' + project(value).toFixed(2);
        move = false;
      }
    }
    draw('path', { d, fill: 'none', stroke: color, 'stroke-width': 1.8, 'stroke-linejoin': 'round' });
  }
  line('total', y, cyan);
  line('score', risk, violet);
  for (const [key, name, top] of [['model', 'ML', 276], ['baseline', '330', 295]]) {
    label(left - 7, top + 10, name, undefined, 'end');
    band(start, end, top, 10, '#1d2a3b');
    for (const e of replay.events[key]) {
      if (e.region === region) band(e.start, e.end, top, 10, '#f4c264');
    }
  }
  const ticks = right - left < 330 ? 2 : 4;
  for (let i = 0; i <= ticks; i++) {
    const minute = i === ticks ? end : start + (end - start + 1) * i / ticks;
    segment(x(minute), 308, x(minute), 313, '#7892a7');
    label(x(minute), 328, clock(minute), undefined, i === 0 ? 'start' : i === ticks ? 'end' : 'middle');
  }
  const sample = samples[cursor.valueAsNumber];
  const at = x(sample.minute);
  for (const [a,b] of [[25,161],[194,309]]) segment(at,a,at,b,'#f9fbff');
  for (const [value, project] of [[sample.total, y], [sample.score, risk]]) {
    if (value != null) draw('circle', {cx:at, cy:project(value), r:4, fill:'#07111d', stroke:'#fff', 'stroke-width':2});
  }
}

function drawStages(row) {
  const panel = byId('phases');
  const guide = byId('guideStage');
  const toggle = byId('reference');
  panel.replaceChildren();
  const data = waterfall(samples, row);
  toggle.disabled = !data?.count;
  if (!data) {
    guide.textContent = 'No probe. Stage timings are unavailable.';
    return;
  }
  const overlay = data.count && toggle.getAttribute('aria-pressed') === 'true';
  for (const stage of data.stages) {
    const line = element('div', '', 'segment');
    const lane = element('div', '', 'lane');
    lane.setAttribute('aria-hidden', 'true');
    function bar(start, duration, type) {
      const mark = element('i', '', type);
      mark.style.left = 100 * start / data.span + '%';
      mark.style.width = 100 * duration / data.span + '%';
      lane.append(mark);
    }
    bar(stage.start, stage.duration, 'actual');
    if (overlay) bar(stage.origin, stage.median, 'typical');
    const value = stage.duration + (overlay ? ' / ' + stage.median : '') + ' ms';
    line.append(element('span', stage.key.toUpperCase()), lane, element('span', value));
    panel.append(line);
  }
  const headroom = replay.cutoff - row.total;
  const margin = headroom === 0 ? 'At the fixed threshold.' :
    Math.abs(headroom) + ' ms ' + (headroom > 0 ? 'below' : 'above') + ' the fixed threshold.';
  guide.textContent = (overlay ? 'Blue / gold: measured / median of ' + data.count +
    ' regional warmup probes. ' : data.count ? 'Measured durations. ' : 'Collecting warmup probes. ') + margin;
}

function inspect(minute, center = false) {
  if (center || !windowRange || minute < windowRange.start || minute > windowRange.end) {
    windowRange = bounds(minute, samples.length, zoom);
    cursor.min = windowRange.start;
    cursor.max = windowRange.end;
  }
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
  byId('site').textContent = region;
  byId('clock').textContent = clock(minute) + ' UTC';
  byId('total').textContent = total;
  byId('decision').className = idle ? 'idle' : row.alert ? 'alert' : '';
  byId('decision').textContent = decision;
  byId('probability').textContent = lost ? 'No score' : percent(row.score) + ' score';
  byId('fixed').className = !idle && row.baseline ? 'alert' : '';
  byId('fixed').textContent = idle ? 'Inactive' : row.baseline ? 'Alert' : 'No alert';
  drawStages(row);
  const truth = row.truth ? row.truth.toUpperCase() + ' delay injected.' : 'No injected delay.';
  let detail = (row.phase || '').toUpperCase() + ' has the highest ratio to its warmup median.';
  if (idle) detail = lost ? 'This missing probe resets both streaks.' : 'Building the regional reference. Alerts are off.';
  byId('interpretation').textContent = detail + ' ' + (note || truth);
  byId('outcome').hidden = !outcome;
  byId('result').textContent = outcome;
  byId('announcement').textContent = cursor.getAttribute('aria-valuetext') + ', fixed rule ' + byId('fixed').textContent;
  for (const item of visible) {
    item.button.setAttribute('aria-current', String(contains(item, region, minute)));
  }
  drawChart();
}

function selectRegion(name, minute) {
  region = name;
  samples = replay.rows.filter(row => row.region === region);
  for (const button of byId('region').children) {
    button.setAttribute('aria-pressed', String(button.textContent === region));
  }
  inspect(minute, true);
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

  incidents = incidentLog(replay);
  showLog();
}

function jump(item) {
  if (!item) return;
  selectRegion(item.region, item.jump);
  cursor.focus({preventScroll:true});
  byId('chart').scrollIntoView({ block: 'nearest' });
}

function stepEvent(direction) {
  jump(adjacent(visible, region, cursor.valueAsNumber, direction));
}

function showLog() {
  visible = filterLog(incidents, byId('filter').value);
  byId('count').textContent = visible.length + ' / ' + incidents.length;
  byId('back').disabled = byId('forward').disabled = !visible.length;
  const buttons = visible.map(item => {
    const button = element('button', '', 'log-row incident');
    const timing = event => event ? '+' + event.delay : 'Missed';
    button.append(
      element('time', clock(item.start) + '–' + clock(item.end)),
      element('b', item.region),
      element('small', item.phase.toUpperCase()),
      element('span', timing(item.model), item.model ? 'hit' : 'miss'),
      element('span', timing(item.fixed), item.fixed ? 'hit' : 'miss')
    );
    button.setAttribute('aria-label', [
      item.region, item.phase.toUpperCase(), clock(item.start) + ' UTC',
      'Model ' + timing(item.model), 'Fixed ' + timing(item.fixed)
    ].join(', '));
    button.addEventListener('click', () => jump(item));
    item.button = button;
    return button;
  });
  byId('incidents').replaceChildren(...(buttons.length ? buttons : [element('p', 'No incidents match this filter.')]));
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
    const pool = visible.length ? visible : incidents;
    const first = pool.find(item => item.model && !item.fixed) ?? pool[0];
    selectRegion(first.region, first.jump);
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

byId('filter').addEventListener('change', () => {
  showLog();
  inspect(cursor.valueAsNumber);
});
byId('zoom').addEventListener('click', () => {
  zoom = !zoom;
  byId('zoom').setAttribute('aria-pressed', String(zoom));
  byId('zoom').textContent = zoom ? 'Show 4h' : 'Zoom 1h';
  inspect(cursor.valueAsNumber, true);
});
byId('back').addEventListener('click', () => stepEvent(-1));
byId('forward').addEventListener('click', () => stepEvent(1));
cursor.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === '[' || event.key === ']') {
    event.preventDefault();
    stepEvent(event.key === '[' ? -1 : 1);
  }
});
byId('reference').addEventListener('click', event => {
  const toggle = event.currentTarget;
  toggle.setAttribute('aria-pressed', String(toggle.getAttribute('aria-pressed') !== 'true'));
  drawStages(samples[cursor.valueAsNumber]);
});
byId('previous').addEventListener('click', () => inspect(cursor.valueAsNumber - 1));
byId('next').addEventListener('click', () => inspect(cursor.valueAsNumber + 1));
byId('download').addEventListener('click', download);
cursor.addEventListener('input', () => inspect(cursor.valueAsNumber));
threshold.addEventListener('input', refresh);
seed.addEventListener('change', refresh);
new ResizeObserver(drawChart).observe(byId('chart'));
refresh();

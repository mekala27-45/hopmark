const names = {stage: 'Stage', regional: 'Regional', fixed: 'Fixed'};
const labels = {both: 'Both', modelOnly: 'Model only', ruleOnly: 'Rule only', neither: 'Neither'};
const count = n => Number.isSafeInteger(n) && n >= 0;

// Verify the aggregate counts before using them to draw individual marks.
export function comparison(data, key) {
  if (!Object.hasOwn(names, key)) throw new RangeError('Unknown detector');
  const {policies, comparedWithModel, testIncidents: n, byStage, falsePageLimit} = data;
  const model = policies.model;
  const rule = policies[key];
  const pair = comparedWithModel[key];
  const a = model.test, b = rule.test;
  const parts = Object.keys(labels).map(id => pair[id]);
  if (!count(n) || n < 1 || n > 10000 || !count(falsePageLimit) || !parts.every(count)
      || parts.reduce((x,y) => x + y, 0) !== n
      || pair.both + pair.modelOnly !== a.tp || pair.both + pair.ruleOnly !== b.tp
      || ![pair.modelDelay, pair.ruleDelay].every(v => Number.isFinite(v) && v >= 0)) {
    throw new Error('Paired outcomes disagree');
  }
  const stages = Object.keys(byStage);
  for (const policy of [model, rule]) {
    const {validation: val, test: t} = policy;
    if (!Number.isFinite(val.threshold) || !count(val.fp) || val.fp > falsePageLimit
        || !count(t.fp) || t.exceededLimit !== (t.fp > falsePageLimit)
        || t.tp + t.fn !== n || !stages.every(s => count(byStage[s])
          && count(t.detected[s]) && t.detected[s] <= byStage[s])
        || stages.reduce((v,s) => v + byStage[s], 0) !== n
        || stages.reduce((v,s) => v + t.detected[s], 0) !== t.tp) {
      throw new Error('Detector totals disagree');
    }
  }
  const threshold = rule.validation.threshold;
  const desc = {
    stage: threshold + '× the usual time for one stage at a site',
    regional: threshold + '× the usual total time at a site',
    fixed: threshold + ' ms of total latency across all sites'
  };
  const status = fp => fp > falsePageLimit ? (fp - falsePageLimit) + ' over' : (falsePageLimit - fp) + ' under';
  const description = 'Model threshold ' + Math.round(model.validation.threshold * 100)
    + '%. Rule threshold ' + desc[key] + '. Both require two consecutive minutes.';
  const finding = 'The model caught ' + a.tp + ' of ' + n + ' incidents. The '
    + names[key].toLowerCase() + ' rule caught ' + b.tp + '. On the new runs, the model was '
    + status(a.fp) + ' the ' + falsePageLimit + '-alert limit and the rule was ' + status(b.fp) + '.';
  return {name: names[key], model, rule, pair, n, description, finding, stages};
}

const el = id => document.getElementById(id);
function node(tag, value) {
  const item = document.createElement(tag);
  if (value != null) item.textContent = value;
  return item;
}
function draw(data, key) {
  const {name, model, rule, pair, n, description, finding, stages} = comparison(data, key);
  const a = model.test, b = rule.test;
  el('threshold').textContent = description;
  el('finding').textContent = finding;
  el('rule').textContent = name;
  const marks = document.createDocumentFragment();
  const legend = Object.entries(labels).map(([id, label]) => {
    const item = node('div');
    item.className = id;
    item.append(node('dt',label),node('dd',pair[id]));
    for (let i = 0; i < pair[id]; i++) {
      const dot = node('i');
      dot.className = id;
      marks.append(dot);
    }
    return item;
  });
  el('marks').replaceChildren(marks);
  el('key').replaceChildren(...legend);
  const percent = hits => (100 * hits / n).toFixed(1) + '%';
  const rows = [
    ['Caught',a.tp,b.tp],
    ['Missed',a.fn,b.fn],
    ['Recall',percent(a.tp),percent(b.tp)],
    ['False alerts in validation',model.validation.fp,rule.validation.fp],
    ['False alerts in test',a.fp,b.fp,true],
    ['Shared delay',pair.modelDelay.toFixed(2),pair.ruleDelay.toFixed(2)]
  ];
  el('values').replaceChildren(...rows.map(([label,x,y,flag]) => {
    const row = node('tr');
    const th = node('th', label);
    th.scope = 'row';
    row.append(th);
    for (const value of [x,y]) {
      const td = node('td', value);
      if (flag && value > data.falsePageLimit) td.className = 'breach';
      row.append(td);
    }
    return row;
  }));
  el('stages').replaceChildren(...stages.map(s => {
    const li = node('li');
    const total = data.byStage[s];
    li.append(node('b',s.toUpperCase() + ' / ' + total));
    for (const [label, detector] of [['Model',a],[name,b]]) {
      const missed = total - detector.detected[s];
      const line = node('span', label);
      line.append(node('b',missed));
      const meter = node('meter');
      meter.max = total;
      meter.value = missed;
      meter.setAttribute('aria-label',s.toUpperCase() + ' misses for ' + label);
      li.append(line,meter);
    }
    return li;
  }));
  for (const button of el('controls').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.rule === key));
  }
}

async function loadStudy() {
  const response = await fetch('./docs/alert-budget.json');
  if (!response.ok) throw new Error('Report unavailable');
  const data = await response.json();
  for (const key of Object.keys(names)) comparison(data, key);
  const show = () => {
    const key = location.hash.slice(1);
    draw(data, Object.hasOwn(names,key) ? key : 'stage');
  };
  for (const button of el('controls').querySelectorAll('button')) {
    button.onclick = () => { location.hash = button.dataset.rule; };
  }
  window.addEventListener('hashchange', show);
  show();
  el('loading').hidden = true;
  el('study').hidden = false;
}

if (typeof document !== 'undefined') {
  loadStudy().catch(() => {
    el('loading').textContent = 'The report could not be verified. Open the raw results below.';
  });
}

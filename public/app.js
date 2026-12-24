const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2,
});
const pct = (n) => (n === null ? '—' : `${n.toFixed(2)}%`);
const dateLabel = (d) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
let data,
  metric = 'errorRate',
  controller;
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function investigate(service) {
  $('service').value = service;
  load();
}

async function load(initial = false) {
  controller?.abort();
  controller = new AbortController();
  const params = new URLSearchParams();
  if (initial) {
    const urlParams = new URLSearchParams(location.search);
    for (const key of ['service', 'q', 'from', 'to'])
      if (urlParams.has(key)) params.set(key, urlParams.get(key));
  } else {
    for (const [key, id] of [
      ['service', 'service'],
      ['q', 'search'],
      ['from', 'from'],
      ['to', 'to'],
    ])
      if ($(id).value) params.set(key, $(id).value);
  }
  $('status').textContent = 'Loading service data…';
  $('status').className = 'status';
  $('dashboard').hidden = true;
  try {
    const response = await fetch(`/api/dashboard?${params}`, { signal: controller.signal });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Unable to load data');
    data = result;
    $('service').replaceChildren(
      new Option('All services', ''),
      ...data.services.map((s) => new Option(s, s)),
    );
    $('service').value = data.filters.service;
    $('search').value = data.filters.q;
    $('from').value = data.filters.from;
    $('to').value = data.filters.to;
    $('from').min = data.bounds.from;
    $('from').max = data.bounds.to;
    $('to').min = data.bounds.from;
    $('to').max = data.bounds.to;
    const canonical = new URLSearchParams();
    for (const [key, value] of Object.entries(data.filters)) if (value) canonical.set(key, value);
    history.replaceState(null, '', `/?${canonical}`);
    $('status').textContent = '';
    $('dashboard').hidden = false;
    render();
  } catch (error) {
    if (error.name === 'AbortError') return;
    $('status').className = 'status error';
    $('status').replaceChildren(el('span', `${error.message}. `));
    const retry = el('button', 'Retry', 'reset');
    retry.type = 'button';
    retry.onclick = () => load(initial);
    $('status').append(retry);
  }
}
function render() {
  const { summary: s, coverage } = data;
  const missing = coverage.expected - coverage.actual;
  const gaps = data.daily.filter((d) => d.missingServices.length);
  const coverageNote = $('coverage-note');
  coverageNote.hidden = !missing;
  coverageNote.textContent = missing
    ? `${coverage.actual} of ${coverage.expected} service-days reported. Missing ${gaps.map((d) => d.missingServices.join(', ') + ' on ' + dateLabel(d.date)).join(' · ')}.`
    : '';
  $('snapshot').textContent =
    `Snapshot · ${dateLabel(data.bounds.to)} ${data.bounds.to.slice(0, 4)}`;
  $('nav-count').textContent = data.services.length;
  $('range-label').textContent =
    `${dateLabel(data.filters.from)} — ${dateLabel(data.filters.to)} ${data.filters.to.slice(0, 4)}`;
  $('requests').textContent = s.samples ? compact.format(s.requests) : '—';
  $('requests').title = s.samples ? fmt.format(s.requests) : 'Unavailable';
  $('requests-note').textContent = s.samples
    ? `${fmt.format(s.requests)} requests · ${data.byService.length} ${data.byService.length === 1 ? 'service' : 'services'}`
    : 'No traffic data';
  $('error-rate').textContent = pct(s.errorRate);
  $('errors-note').textContent = s.samples
    ? `${fmt.format(s.errors)} errors${s.incompleteTraffic ? ' · incomplete counts' : ' · weighted by traffic'}`
    : 'No error data';
  $('cost').textContent = s.cost === null ? '—' : money.format(s.cost);
  $('cost-note').textContent =
    s.cost === null
      ? 'Spend unavailable'
      : missing || s.missingCost
        ? `Partial total · ${missing + s.missingCost} of ${coverage.expected} costs unavailable`
        : 'USD · across selected services';
  $('cost-note').className = missing || s.missingCost ? 'warning' : '';
  $('service-count').textContent = data.byService.length;
  renderInsight();
  renderChart();
  renderTable();
  $('coverage').replaceChildren(
    el('span', `${data.coverage.actual} / ${data.coverage.expected} expected service-day records`),
    el('span', 'Source: service-usage.json'),
  );
  const count = data.issues.length + gaps.length;
  $('issue-count').textContent = `${count} ${count === 1 ? 'note' : 'notes'}`;
  $('issues').replaceChildren(
    ...data.issues.map((i) =>
      el('li', `${i.date} · ${i.service} · source row ${i.row}: ${i.message}`),
    ),
  );
  gaps.forEach((d) =>
    $('issues').append(el('li', d.date + ' · Missing records for ' + d.missingServices.join(', '))),
  );
  if (!gaps.length && !data.issues.length)
    $('issues').append(el('li', 'No data-quality issues detected in this selection.'));
}

function weeklyImpact(target) {
  const { previous, recent } = target.comparison;
  const extra = recent.errors - previous.errors;
  const traffic = (recent.requests / previous.requests - 1) * 100;
  const errors =
    extra === 0
      ? 'Unchanged error count'
      : `${fmt.format(Math.abs(extra))} ${extra > 0 ? 'more' : 'fewer'} errors`;
  const volume =
    Math.abs(traffic) < 0.05
      ? 'traffic steady'
      : `traffic ${traffic > 0 ? 'up' : 'down'} ${Math.abs(traffic).toFixed(1)}%`;
  const latency =
    previous.medianDailyP95 !== null && recent.medianDailyP95 !== null
      ? `Median daily p95 latency: ${fmt.format(previous.medianDailyP95)} → ${fmt.format(recent.medianDailyP95)} ms.`
      : 'Latency comparison unavailable.';
  const dates = (week) => `${dateLabel(week.start)}–${dateLabel(week.end)}`;
  return [
    el(
      'h2',
      `${target.service} · Error rate rose from ${pct(previous.errorRate)} to ${pct(recent.errorRate)}`,
    ),
    el('p', `${errors}, ${volume}. ${latency}`, 'impact'),
    el('p', `${dates(previous)} vs ${dates(recent)}. Check recent deployments and error logs.`),
  ];
}

function renderInsight() {
  const target = data.byService.find((s) => s.attention);
  const box = $('insight');
  box.replaceChildren();
  box.className = `insight${target ? '' : ' neutral'}`;
  box.append(el('span', target ? '!' : 'i', 'insight-mark'));
  const content = el('div');
  if (target) {
    content.append(...weeklyImpact(target));
    const button = el('button', 'Investigate service ↗');
    button.type = 'button';
    button.onclick = () => investigate(target.service);
    box.append(content);
    if (data.filters.service !== target.service) box.append(button);
  } else {
    if (!data.byService.length) {
      const gap = data.coverage.expected > 0;
      content.append(
        el('h2', gap ? 'No usage records received' : 'No services match these filters'),
        el(
          'p',
          gap
            ? 'Usage is unknown. Check the data feed or choose another date.'
            : 'Clear the search or reset filters to see all services.',
        ),
      );
      box.append(content);
      return;
    }
    const comparable = data.byService.filter((s) => s.comparison).length;
    const short = data.daily.length < 14;
    content.append(
      el(
        'h2',
        comparable
          ? 'No sharp increase in error rate'
          : short
            ? 'Select at least 14 days to compare weeks'
            : 'Weekly comparison unavailable',
      ),
      el(
        'p',
        comparable
          ? `Compared ${comparable} of ${data.byService.length} services. None rose by 0.50 percentage points or more.`
          : short
            ? 'The comparison uses the last seven days and the seven days before them.'
            : 'The last two weeks need complete daily counts and traffic in both weeks. Check data quality below.',
      ),
    );
    box.append(content);
  }
}
function renderTable() {
  const tbody = $('service-rows');
  tbody.replaceChildren();
  if (!data.byService.length) {
    const tr = el('tr');
    const td = el(
      'td',
      data.coverage.expected
        ? 'No records for these dates.'
        : 'No matching services. Try resetting your filters.',
      'empty',
    );
    td.colSpan = 6;
    tr.append(td);
    tbody.append(tr);
    return;
  }
  data.byService.forEach((s) => {
    const tr = el('tr'),
      nameCell = el('td'),
      button = el('button', undefined, 'service-button');
    button.type = 'button';
    button.setAttribute('aria-label', `Filter to ${s.service}`);
    const name = el('span', s.service);
    const partial = s.samples < data.daily.length;
    const days = partial ? ` · ${s.samples}/${data.daily.length} days` : '';
    name.append(el('span', s.regions.join(', ') + days, 'service-region'));
    button.append(el('span', s.service.slice(0, 2).toUpperCase(), 'service-avatar'), name);
    button.onclick = () => investigate(s.service);
    nameCell.append(button);
    tr.append(nameCell);
    tr.append(el('td', compact.format(s.requests)));
    const rateCell = el('td');
    rateCell.append(el('span', pct(s.errorRate), `rate${s.attention ? ' elevated' : ''}`));
    tr.append(rateCell);
    const change = el('td');
    change.append(
      el(
        'span',
        s.change === null
          ? data.daily.length < 14
            ? 'Needs 14 days'
            : 'Incomplete data'
          : Math.abs(s.change) < 0.005
            ? '0.00 pp'
            : `${s.change > 0 ? '+' : ''}${s.change.toFixed(2)} pp`,
        `change ${s.change >= 0.5 ? 'up' : s.change < 0 ? 'down' : ''}`,
      ),
    );
    tr.append(change);
    tr.append(
      el(
        'td',
        s.maxDailyP95 === null
          ? '—'
          : `${fmt.format(s.maxDailyP95)} ms${s.missingLatency ? '*' : ''}`,
      ),
      el(
        'td',
        s.cost === null ? '—' : money.format(s.cost) + (s.missingCost || partial ? '*' : ''),
      ),
    );
    if (s.missingLatency)
      tr.children[4].title = `${s.missingLatency} missing latency sample(s) excluded`;
    if (s.missingCost || partial) tr.children[5].title = 'Missing or invalid costs excluded';
    tbody.append(tr);
  });
}
function renderChart() {
  const container = $('chart');
  container.replaceChildren();
  document.querySelector('.chart-footer').hidden =
    !data.summary.samples || (metric === 'cost' && data.summary.cost === null);
  const labels = {
    errorRate: ['Daily error rate', 'Weighted errors across selected services'],
    requests: ['Daily requests', 'Traffic volume across selected services'],
    cost: ['Daily known spend', 'USD · invalid cost values excluded'],
  };
  $('legend').textContent =
    labels[metric][0] +
    (data.daily.some(
      (d) => !d.missing && (d.missingServices.length || (metric === 'cost' && d.missingCost)),
    )
      ? ' · Orange marks incomplete data'
      : '');
  $('chart-subtitle').textContent = labels[metric][1];
  if (!data.summary.samples) {
    container.append(el('p', 'No data to chart for this selection.', 'empty'));
    return;
  }
  const ns = 'http://www.w3.org/2000/svg',
    svg = document.createElementNS(ns, 'svg');
  const chartWidth = Math.max(300, Math.min(1000, container.clientWidth - 32));
  svg.setAttribute('viewBox', `0 0 ${chartWidth} 205`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', labels[metric][0]);
  const make = (tag, attrs, text) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    svg.append(node);
    return node;
  };
  const days = data.daily,
    w = chartWidth - 74,
    left = 55,
    top = 14,
    h = 147;
  if (metric === 'cost' && data.summary.cost === null) {
    container.append(el('p', 'No valid spend data for this selection.', 'empty'));
    return;
  }
  const value = (d) => (d.missing ? null : d[metric]);
  const max = Math.max(...days.map((d) => value(d) ?? 0), metric === 'errorRate' ? 0.1 : 1) * 1.18;
  const x = (i) => left + (days.length === 1 ? w / 2 : (i / (days.length - 1)) * w),
    y = (v) => top + h - (v / max) * h;
  const display = (n) =>
    metric === 'errorRate'
      ? `${n.toFixed(2)}%`
      : metric === 'cost'
        ? `$${compact.format(n)}`
        : compact.format(n);
  for (let i = 0; i <= 3; i++) {
    const amount = (max / 3) * i,
      pos = y(amount);
    make('line', { x1: left, x2: left + w, y1: pos, y2: pos, class: 'gridline' });
    make('text', { x: left - 12, y: pos + 3, 'text-anchor': 'end' }, display(amount));
  }
  let segment = [];
  const draw = () => {
    if (!segment.length) return;
    const path = segment.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
    make('path', {
      d: `${path} L${segment.at(-1)[0]},${top + h} L${segment[0][0]},${top + h} Z`,
      class: 'area',
    });
    make('path', { d: path, class: 'line' });
    if (segment.length === 1)
      make('circle', { cx: segment[0][0], cy: segment[0][1], r: 3, fill: '#335ce9' });
    segment = [];
  };
  days.forEach((d, i) => {
    const v = value(d);
    if (v === null) draw();
    else segment.push([x(i), y(v)]);
  });
  draw();
  const tooltip = el('div', ' ', 'chart-tooltip');
  tooltip.setAttribute('aria-live', 'polite');
  days.forEach((d, i) => {
    if (
      i === 0 ||
      i === days.length - 1 ||
      (days.length > 8 &&
        i < days.length - 2 &&
        i % Math.ceil(days.length / (chartWidth < 500 ? 3 : 6)) === 0)
    )
      make(
        'text',
        {
          x: x(i),
          y: 187,
          'text-anchor': i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle',
        },
        dateLabel(d.date),
      );
    const v = value(d),
      desc = `${dateLabel(d.date)} · ${v === null ? 'Unavailable' : display(v)}${metric === 'cost' && d.missingCost ? ' (invalid cost excluded)' : ''}${d.missingServices.length ? ' · Missing: ' + d.missingServices.join(', ') : ''}`;
    const start = i === 0 ? left : (x(i - 1) + x(i)) / 2;
    const end = i === days.length - 1 ? left + w : (x(i) + x(i + 1)) / 2;
    if (v !== null && (d.missingServices.length || (metric === 'cost' && d.missingCost)))
      make('circle', { cx: x(i), cy: y(v), r: 4, fill: '#b86918' });
    const hit = make('rect', {
      x: start,
      y: top,
      width: end - start,
      height: h,
      tabindex: 0,
      class: 'chart-hit',
      'aria-label': desc,
    });
    const title = document.createElementNS(ns, 'title');
    title.textContent = desc;
    hit.append(title);
    hit.addEventListener('mouseenter', () => (tooltip.textContent = desc));
    hit.addEventListener('focus', () => (tooltip.textContent = desc));
  });
  container.append(svg, tooltip);
}
$('filters').addEventListener('submit', (event) => {
  event.preventDefault();
  load();
});
$('service').addEventListener('change', () => load());
$('reset-filters').addEventListener('click', () => {
  $('filters').reset();
  $('from').value = '';
  $('to').value = '';
  load();
});
document.querySelectorAll('[data-metric]').forEach((button) =>
  button.addEventListener('click', () => {
    metric = button.dataset.metric;
    document
      .querySelectorAll('[data-metric]')
      .forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
    if (data) renderChart();
  }),
);
let lastChartWidth = 0;
new ResizeObserver((entries) => {
  const width = Math.round(entries[0].contentRect.width);
  if (width > 0 && width !== lastChartWidth) {
    lastChartWidth = width;
    if (data && !$('dashboard').hidden) renderChart();
  }
}).observe($('chart'));
document
  .querySelectorAll('a[href="#quality"]')
  .forEach((link) => link.addEventListener('click', () => ($('quality').open = true)));
$('quality').addEventListener('toggle', () => {
  document.querySelector('.details-toggle').textContent = $('quality').open
    ? 'Hide details −'
    : 'View details +';
});
load(true);

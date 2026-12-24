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
  const { summary: s } = data;
  $('snapshot').textContent =
    `Snapshot · ${dateLabel(data.bounds.to)} ${data.bounds.to.slice(0, 4)}`;
  $('nav-count').textContent = data.services.length;
  $('range-label').textContent =
    `${dateLabel(data.filters.from)} — ${dateLabel(data.filters.to)} ${data.filters.to.slice(0, 4)}`;
  $('requests').textContent = s.samples ? compact.format(s.requests) : '—';
  $('requests').title = fmt.format(s.requests);
  $('requests-note').textContent =
    `${fmt.format(s.requests)} requests · ${data.byService.length} ${data.byService.length === 1 ? 'service' : 'services'}`;
  $('error-rate').textContent = pct(s.errorRate);
  $('errors-note').textContent =
    `${fmt.format(s.errors)} errors${s.incompleteTraffic ? ' · incomplete counts' : ' · weighted by traffic'}`;
  $('cost').textContent = s.cost === null ? '—' : money.format(s.cost);
  $('cost-note').textContent =
    s.cost === null
      ? 'Spend unavailable'
      : s.missingCost
        ? `Partial total · ${s.missingCost} invalid cost excluded`
        : 'USD · across selected services';
  $('cost-note').className = s.missingCost ? 'warning' : '';
  $('service-count').textContent = data.byService.length;
  renderInsight();
  renderChart();
  renderTable();
  $('coverage').replaceChildren(
    el('span', `${data.coverage.actual} / ${data.coverage.expected} expected service-day records`),
    el('span', 'Source: service-usage.json'),
  );
  $('issue-count').textContent =
    `${data.issues.length} ${data.issues.length === 1 ? 'note' : 'notes'}`;
  $('issues').replaceChildren(
    ...data.issues.map((i) =>
      el('li', `${i.date} · ${i.service} · source row ${i.row}: ${i.message}`),
    ),
  );
  const gaps = data.daily.filter((d) => d.missingServices.length);
  gaps.forEach((d) =>
    $('issues').append(el('li', d.date + ' · Missing records for ' + d.missingServices.join(', '))),
  );
  if (gaps.length) $('issue-count').textContent = data.issues.length + gaps.length + ' notes';
  if (!gaps.length && !data.issues.length)
    $('issues').append(el('li', 'No data-quality issues detected in this selection.'));
}
function renderInsight() {
  const target = data.byService.find((s) => s.attention);
  const box = $('insight');
  box.replaceChildren();
  box.className = `insight${target ? '' : ' neutral'}`;
  box.append(el('span', target ? '!' : 'i', 'insight-mark'));
  const content = el('div');
  if (target) {
    content.append(
      el('h2', `${target.service} needs a closer look`),
      el(
        'p',
        `Error rate rose from ${pct(target.previousRate)} to ${pct(target.recentRate)} (+${target.change.toFixed(2)} pp) over the latest two 7-day windows. Check recent deployments and error logs.`,
      ),
    );
    const button = el('button', 'Investigate service ↗');
    button.type = 'button';
    button.onclick = () => investigate(target.service);
    box.append(content);
    if (data.filters.service !== target.service) box.append(button);
  } else {
    if (!data.byService.length) {
      content.append(
        el('h2', 'No records in this selection'),
        el('p', 'Clear the search or reset filters to see all services.'),
      );
      box.append(content);
      return;
    }
    const comparable = data.byService.some((s) => s.change !== null);
    content.append(
      el(
        'h2',
        comparable
          ? 'No worsening-service flags in this selection'
          : 'More history needed for a trend comparison',
      ),
      el(
        'p',
        comparable
          ? 'No service crossed the +0.50 percentage-point rule. Review the breakdown for absolute error rates; this does not imply all services are healthy.'
          : 'Choose a range with two complete 7-day windows ending on the selected end date to compare error rates.',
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
    const td = el('td', 'No matching services. Try resetting your filters.', 'empty');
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
    name.append(el('span', s.regions.join(', '), 'service-region'));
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
          ? 'Insufficient history'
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
      el('td', `${s.cost === null ? '—' : money.format(s.cost)}${s.missingCost ? '*' : ''}`),
    );
    if (s.missingLatency)
      tr.children[4].title = `${s.missingLatency} missing latency sample(s) excluded`;
    if (s.missingCost) tr.children[5].title = 'Partial total: invalid cost excluded';
    tbody.append(tr);
  });
}
function renderChart() {
  const container = $('chart');
  container.replaceChildren();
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
  .querySelector('a[href="#quality"]')
  .addEventListener('click', () => ($('quality').open = true));
load(true);

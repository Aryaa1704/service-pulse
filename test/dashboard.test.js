import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeData, summarize, dashboard, validDate } from '../lib/data.js';
import { createApp } from '../server.js';
const raw = JSON.parse(
  await readFile(new URL('../data/service-usage.json', import.meta.url), 'utf8'),
);
const dataset = normalizeData(raw);
const sample = {
  date: '2026-10-01',
  service: 'api',
  region: 'us-east-1',
  requests: 100,
  errors: 1,
  p95_ms: 30,
  cost_usd: 5,
};

test('real dataset: canonical services, deduplication and transparent missing metrics', () => {
  assert.equal(raw.length, 241);
  assert.equal(dataset.rows.length, 239);
  assert.equal(new Set(dataset.rows.map((r) => r.service)).size, 8);
  assert.equal(dataset.issues.length, 6);
  assert.equal(dataset.rows.filter((r) => r.p95_ms === null).length, 2);
  assert.equal(dataset.rows.filter((r) => r.cost_usd === null).length, 1);
  assert.equal(raw[66].cost_usd, -130.28, 'source data remains unchanged');
});
test('weighted error rate, zero traffic and missing values', () => {
  assert.equal(
    summarize([
      { ...sample, requests: 10, errors: 5 },
      { ...sample, requests: 990, errors: 0 },
    ]).errorRate,
    0.5,
  );
  assert.equal(summarize([{ ...sample, requests: 0, errors: 0 }]).errorRate, null);
  const result = summarize(
    normalizeData([{ ...sample, requests: null, errors: 2, cost_usd: -10, p95_ms: null }]).rows,
  );
  assert.equal(result.errorRate, null);
  assert.equal(result.cost, null);
  assert.equal(result.missingCost, 1);
  assert.equal(result.maxDailyP95, null);
});
test('invalid counts and conflicting duplicate records are reported', () => {
  const result = normalizeData([
    { ...sample, errors: 101 },
    { ...sample, requests: 200 },
  ]);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].errors, null);
  assert.match(result.issues.at(-1).message, /Conflicting duplicate/);
  assert.equal(validDate('2026-02-30'), false);
});
test('filters are inclusive, case-normalized, searchable, and can be empty', () => {
  const result = dashboard(
    dataset,
    new URLSearchParams('service=Payments-API&from=2026-10-12&to=2026-10-12'),
  );
  assert.equal(result.summary.samples, 1);
  assert.equal(result.byService[0].service, 'payments-api');
  assert.equal(dashboard(dataset, new URLSearchParams('q=missing')).summary.samples, 0);
  assert.equal(dashboard(dataset, new URLSearchParams('q=API')).byService.length, 2);
  assert.throws(
    () => dashboard(dataset, new URLSearchParams('from=2026-10-30&to=2026-10-01')),
    /valid/,
  );
  assert.throws(() => dashboard(dataset, new URLSearchParams('service=unknown')), /Unknown/);
});
test('search deterioration is surfaced, incomplete comparison windows are not invented', () => {
  const result = dashboard(dataset);
  const search = result.byService.find((r) => r.service === 'search');
  assert.equal(search.attention, true);
  assert.ok(search.change >= 0.5);
  assert.equal(result.coverage.actual, 239);
  assert.equal(result.coverage.expected, 240);
  const short = dashboard(dataset, new URLSearchParams('from=2026-10-25&to=2026-10-30'));
  assert.ok(short.byService.every((r) => r.change === null && !r.attention));
});

test('weekly impact is aligned to the selected end date and based on actual counts', () => {
  const result = dashboard(dataset, new URLSearchParams('service=search'));
  const { previous, recent } = result.byService[0].comparison;
  assert.equal(previous.start, '2026-10-17');
  assert.equal(recent.end, '2026-10-30');
  assert.equal(recent.errors - previous.errors, 28661);
  assert.equal(((recent.requests / previous.requests - 1) * 100).toFixed(1), '-2.6');
  assert.deepEqual([previous.medianDailyP95, recent.medianDailyP95], [264, 1102]);
  const earlier = dashboard(dataset, new URLSearchParams('service=search&to=2026-10-20'));
  assert.equal(earlier.byService[0].comparison.previous.start, '2026-10-07');
  assert.equal(earlier.byService[0].attention, false);
});

test('a missing latency sample suppresses only the affected latency comparison', () => {
  const result = dashboard(dataset, new URLSearchParams('service=auth-api&to=2026-10-21'));
  const service = result.byService[0];
  assert.equal(service.comparison.recent.medianDailyP95, null);
  assert.ok(service.comparison.previous.medianDailyP95 > 0);
  assert.ok(Number.isFinite(service.change));
});

test('missing service-day, unmatched filter and real zero traffic remain distinguishable', () => {
  const gap = dashboard(
    dataset,
    new URLSearchParams('service=web-gateway&from=2026-10-19&to=2026-10-19'),
  );
  assert.deepEqual(gap.coverage, { actual: 0, expected: 1 });
  assert.equal(gap.daily[0].missing, true);
  assert.deepEqual(dashboard(dataset, new URLSearchParams('q=not-here')).coverage, {
    actual: 0,
    expected: 0,
  });
  const zero = dashboard(normalizeData([{ ...sample, requests: 0, errors: 0 }]));
  assert.deepEqual(zero.coverage, { actual: 1, expected: 1 });
  assert.equal(zero.daily[0].missing, false);
  assert.equal(zero.daily[0].requests, 0);
  assert.equal(zero.daily[0].errorRate, null);
  const gateway = dashboard(dataset, new URLSearchParams('service=web-gateway'));
  assert.equal(gateway.byService[0].comparison, null);
});
test('missing cost is distinct from free usage and the gateway gap stays visible', () => {
  const result = dashboard(
    dataset,
    new URLSearchParams('service=search&from=2026-10-09&to=2026-10-09'),
  );
  assert.equal(result.summary.cost, null);
  assert.equal(result.daily[0].cost, null);
  assert.equal(result.summary.requests, 273809);
  assert.equal(summarize([{ ...sample, cost_usd: 0 }]).cost, 0);
  const day = dashboard(dataset).daily.find((d) => d.date === '2026-10-19');
  assert.deepEqual(day.missingServices, ['web-gateway']);
});

test('HTTP API, validation, page serving and method restrictions', async (t) => {
  const app = await createApp();
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const base = `http://127.0.0.1:${app.address().port}`;
  const response = await fetch(`${base}/api/dashboard`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).summary.samples, 239);
  assert.equal((await fetch(`${base}/api/dashboard?from=bad`)).status, 400);
  assert.equal((await fetch(`${base}/api/dashboard?from=2020-01-01&to=2026-01-01`)).status, 400);
  assert.equal((await fetch(`${base}/api/dashboard`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/missing`)).status, 404);
  assert.match(await (await fetch(base)).text(), /Operations overview/);
  for (const asset of ['/app.js', '/styles.css', '/api/usage'])
    assert.equal((await fetch(base + asset)).status, 200);
});

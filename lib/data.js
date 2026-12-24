const fields = ['requests', 'errors', 'p95_ms', 'cost_usd'];
export function validDate(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

export function normalizeData(input) {
  if (!Array.isArray(input)) throw new Error('Dataset must be an array');
  const rows = [],
    issues = [],
    seen = new Map();
  input.forEach((source, index) => {
    const row = { ...source };
    const issue = (message) =>
      issues.push({ row: index + 1, date: row.date, service: row.service, message });
    if (
      !validDate(row.date) ||
      typeof row.service !== 'string' ||
      !row.service.trim() ||
      typeof row.region !== 'string' ||
      !row.region.trim()
    ) {
      issue('Invalid date, service or region; row excluded');
      return;
    }
    row.service = row.service.trim().toLowerCase();
    row.region = row.region.trim().toLowerCase();
    if (row.service !== source.service) issue(`Service name normalized from ${source.service}`);
    const key = `${row.date}|${row.service}|${row.region}`;
    if (seen.has(key)) {
      const exact = fields.every((f) => seen.get(key)[f] === row[f]);
      issue(
        exact ? 'Exact duplicate removed' : 'Conflicting duplicate excluded; first record retained',
      );
      return;
    }
    seen.set(key, { ...row });
    fields.forEach((field) => {
      const value = row[field];
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value < 0 ||
        (['requests', 'errors'].includes(field) && !Number.isInteger(value))
      ) {
        row[field] = null;
        issue(`${field}: ${value == null ? 'missing' : 'invalid'} value excluded from this metric`);
      }
    });
    if (row.requests !== null && row.errors !== null && row.errors > row.requests) {
      row.errors = null;
      issue('Errors exceed requests; error count excluded');
    }
    rows.push(row);
  });
  return {
    rows: rows.sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service)),
    issues,
    sourceRows: input.length,
  };
}

export function summarize(rows) {
  const sum = (field) => rows.reduce((n, r) => n + (r[field] ?? 0), 0);
  const paired = rows.filter((r) => r.requests !== null && r.errors !== null);
  const denominator = paired.reduce((n, r) => n + r.requests, 0);
  const errors = paired.reduce((n, r) => n + r.errors, 0);
  const latency = rows.filter((r) => r.p95_ms !== null).map((r) => r.p95_ms);
  return {
    requests: sum('requests'),
    errors,
    errorRate: denominator ? (errors / denominator) * 100 : null,
    cost: rows.some((r) => r.cost_usd !== null)
      ? rows.reduce((c, r) => c + Math.round((r.cost_usd ?? 0) * 100), 0) / 100
      : null,
    maxDailyP95: latency.length ? Math.max(...latency) : null,
    samples: rows.length,
    missingCost: rows.filter((r) => r.cost_usd === null).length,
    missingLatency: rows.filter((r) => r.p95_ms === null).length,
    incompleteTraffic: rows.filter((r) => r.requests === null || r.errors === null).length,
  };
}

const offset = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);

// One observation per service-day. A week needs seven distinct days to be comparable.
function week(records, end) {
  const start = offset(end, -6);
  const days = records.filter((r) => r.date >= start && r.date <= end);
  if (days.length !== 7 || new Set(days.map((r) => r.date)).size !== 7) return null;
  const { requests, errors, errorRate, incompleteTraffic, missingLatency } = summarize(days);
  if (incompleteTraffic || errorRate === null) return null;
  const medianDailyP95 = missingLatency ? null : days.map((r) => r.p95_ms).sort((a, b) => a - b)[3];
  return { start, end, requests, errors, errorRate, medianDailyP95 };
}

export function dashboard(dataset, query = new URLSearchParams()) {
  const { rows, issues } = dataset;
  const dates = rows.map((r) => r.date).sort();
  const bounds = { from: dates[0] ?? null, to: dates.at(-1) ?? null };
  const from = query.get('from') || bounds.from,
    to = query.get('to') || bounds.to;
  if (!validDate(from) || !validDate(to) || from > to)
    throw new RangeError('Use valid YYYY-MM-DD dates with from <= to');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 >= 366)
    throw new RangeError('Date range must be 366 days or less');
  if (from < bounds.from || to > bounds.to) throw new RangeError('Select dates within the dataset');
  const services = [...new Set(rows.map((r) => r.service))].sort();
  const service = (query.get('service') || '').trim().toLowerCase();
  if (service && !services.includes(service)) throw new RangeError('Unknown service');
  const search = (query.get('q') || '').trim().toLowerCase();
  const selectedServices = services.filter(
    (s) => (!service || s === service) && s.includes(search),
  );
  const filtered = rows.filter(
    (r) => r.date >= from && r.date <= to && selectedServices.includes(r.service),
  );
  const daily = [];
  for (let d = from; d <= to; d = offset(d, 1)) {
    const dayRows = filtered.filter((r) => r.date === d);
    daily.push({
      date: d,
      ...summarize(dayRows),
      missing: dayRows.length === 0,
      missingServices: selectedServices.filter((name) => !dayRows.some((r) => r.service === name)),
    });
  }
  const byService = selectedServices
    .map((name) => {
      const records = filtered.filter((r) => r.service === name);
      const recent = week(records, to);
      const previous = week(records, offset(to, -7));
      const comparison = recent && previous ? { recent, previous } : null;
      const change = comparison ? recent.errorRate - previous.errorRate : null;
      return {
        service: name,
        regions: [...new Set(records.map((r) => r.region))],
        ...summarize(records),
        comparison,
        recentRate: comparison ? recent.errorRate : null,
        previousRate: comparison ? previous.errorRate : null,
        change,
        attention: change !== null && change >= 0.5,
      };
    })
    .filter((r) => r.samples)
    .sort(
      (a, b) =>
        Number(b.attention) - Number(a.attention) || (b.errorRate ?? -1) - (a.errorRate ?? -1),
    );
  return {
    bounds,
    filters: { from, to, service, q: search },
    services,
    summary: summarize(filtered),
    daily,
    byService,
    issues: issues.filter(
      (i) => i.date >= from && i.date <= to && selectedServices.includes(i.service),
    ),
    coverage: { actual: filtered.length, expected: daily.length * selectedServices.length },
    source: { rows: dataset.sourceRows, retained: rows.length, name: 'service-usage.json' },
  };
}

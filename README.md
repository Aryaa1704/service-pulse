# Service Pulse

An operations lead's first page of the morning: traffic, weighted error rate, known spend, and a service breakdown that points out deteriorating error rates.

[Live dashboard](https://service-pulse-aryaa1704.vercel.app) · [Source](https://github.com/Aryaa1704/service-pulse)

**Investigate [search](https://service-pulse-aryaa1704.vercel.app/?service=search&from=2026-10-17&to=2026-10-30) first.** Its traffic fell 2.6% while it recorded 28,661 more errors. The slowdown makes it worth checking deployment history and error logs. The snapshot alone cannot establish a cause.

| Search | Oct 17–23 | Oct 24–30 |
| --- | ---: | ---: |
| Requests | 1,605,568 | 1,564,182 |
| Errors | 13,495 | 42,156 |
| Weighted error rate | 0.84% | 2.70% |
| Median of daily p95 values | 264 ms | 1,102 ms |

Try [October 19 for web-gateway](https://service-pulse-aryaa1704.vercel.app/?service=web-gateway&from=2026-10-19&to=2026-10-19) to see how a missing report differs from a day with zero traffic. The coverage link opens an explanation.

## Run

Install Node.js 22.12 or newer, then run:

```sh
npm start
```

Open **http://localhost:3000**. No dependencies, installation step, API keys, database, or build step. `PORT` and `HOST` are configurable; the default binds to loopback. For a hosted container use `HOST=0.0.0.0` and the platform's `PORT`.

```sh
npm test
```

## What's included

- A Node HTTP API and responsive dashboard, served together.
- Three metrics: request volume, traffic-weighted error rate, and known USD spend.
- Service selection, name search, inclusive date filters, reset, and shareable filter URLs.
- Daily error-rate / traffic / spend charts with keyboard-accessible data points.
- Service drill-down and an automatic deterioration flag.
- Visible data quality notes, loading, error/retry, and empty states.
- Tests covering the supplied data, metric math, invalid data, filters, trend detection, and HTTP behavior.

## Data decisions

A selection with no valid costs returns null and displays a dash. Partial days list missing services in chart details and the quality panel.

The original `data/service-usage.json` is retained unchanged. Source: https://hiring.id8devhub.com/datasets/service-usage.json (downloaded for this assignment).

The supplied file contains 241 rows. Normalization retains 239 records for eight services over 30 days (239/240 expected service-days):

1. Remove one exact duplicate for `payments-api` on October 12, keyed by date, canonical service and region. A second, conflicting payments record on October 19 appears after canonicalizing the name. Keep the first record and disclose the conflict.
2. Normalize `Payments-API` to `payments-api` (trim and lowercase identifiers). October 19 has no `web-gateway` record. The conflicting record resembles gateway traffic, but without evidence it is excluded rather than reassigned. Coverage exposes the missing day.
3. Keep the two missing `p95_ms` observations as null. Never replace them with zero or interpolate them.
4. Exclude search's negative October 9 cost from spend; mark spend as a **partial known total**. There is no evidence it is a valid credit, so it is not converted to a positive charge.

Invalid metric values are excluded only from their metric. Invalid dates/identifiers exclude the record. Invalid/fractional request counts and errors exceeding requests are reported. Error-rate calculations use only rows with both request and error counts, avoiding mismatched denominators. The quality panel lists every detected issue within the filters; source row numbers are 1-based.

Error rate = `sum(errors) / sum(requests) * 100`, with a null result for zero traffic. A daily chart follows the same rule. Missing service-days remain chart gaps rather than fabricated zeroes. Coverage assumes one service-day record because that is the supplied dataset's grain; multiple regions per service would require a revised coverage model.

Daily p95 values cannot be combined to compute a true monthly p95 without distributions. The table shows **maximum daily p95**, excluding missing observations. The alert compares the median of seven daily p95 values in each week. If either week lacks a latency sample, it omits that comparison while retaining valid traffic and error counts. Orange points mark incomplete days with usable values. An asterisk marks partial totals or missing latency samples.

## What deserves attention?

Services are flagged when their weighted error rate increases by at least **0.50 percentage points** in the latest 7 days versus the preceding 7 days, ending on the selected end date. Both windows must contain all seven dates and complete request/error metrics. Insufficient history is explicit. The rule surfaces `search` in the supplied data and suggests reviewing deployments and error logs; it does not claim to know the cause. Thresholds are a transparent triage heuristic, not an SLA. Table ordering puts flagged services first, then highest overall error rate.

## API

- `GET /api/dashboard?service=search&from=2026-10-01&to=2026-10-30&q=search` returns filtered summaries, daily series, service comparisons, coverage, and quality notes. All parameters are optional. Invalid dates, unknown services and reversed or excessive ranges return JSON with HTTP 400. A query with no matches returns an empty result.
- `GET /api/usage` returns normalized source records and the complete quality log.

The frontend renders source strings as text, with no external scripts/fonts/analytics. The server allowlists static files, restricts requests to GET, and sends a content security policy. This is a static-file-backed take-home, not a production monitoring platform.

## Scope and tradeoffs

Vanilla JavaScript and Node's standard library keep the one-hour brief reviewable and the startup reproducible. Pure data functions are separate from HTTP and DOM rendering. No framework, database, authentication system, ingestion pipeline, or invented real-time data is needed for this snapshot. The data is loaded at startup, so replacing it requires restarting the app.

With more time, I would make alert thresholds service-specific and compare latency with historical baselines, supported by a testable ingestion schema. For production, I would first establish telemetry contracts and expected service/region coverage.

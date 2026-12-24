import raw from '../data/service-usage.json' with { type: 'json' };
import { dashboard, normalizeData } from './data.js';

const dataset = normalizeData(raw);

export default function handle(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.writeHead(405, { Allow: 'GET' });
    return res.end(JSON.stringify({ error: 'GET required' }));
  }
  try {
    const url = new URL(req.url, 'http://localhost');
    const result = url.pathname === '/api/usage' ? dataset : dashboard(dataset, url.searchParams);
    res.end(JSON.stringify(result));
  } catch (error) {
    if (error instanceof RangeError) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: error.message }));
    }
    console.error(error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Could not process usage data' }));
  }
}

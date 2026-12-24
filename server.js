import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import handle from './lib/handler.js';

const root = new URL('./', import.meta.url);
export async function createApp() {
  const assets = {
    '/': ['public/index.html', 'text/html'],
    '/app.js': ['public/app.js', 'text/javascript'],
    '/styles.css': ['public/styles.css', 'text/css'],
  };
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    );
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.writeHead(405, { Allow: 'GET' });
      res.end('Method not allowed');
      return;
    }
    try {
      const url = new URL(req.url, 'http://localhost');
      if (['/api/dashboard', '/api/usage'].includes(url.pathname)) return handle(req, res);
      if (!Object.hasOwn(assets, url.pathname)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const [file, type] = assets[url.pathname];
      const body = await readFile(new URL(file, root));
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
      res.end(body);
    } catch (error) {
      console.error(error);
      res.writeHead(500);
      res.end('Unable to load dashboard');
    }
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await createApp();
  app.listen(Number(process.env.PORT) || 3000, process.env.HOST || '127.0.0.1', () =>
    console.log(
      `Service Pulse → http://${process.env.HOST || '127.0.0.1'}:${Number(process.env.PORT) || 3000}`,
    ),
  );
}

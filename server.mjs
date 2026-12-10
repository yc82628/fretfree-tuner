// Tiny zero-dependency static server for local development: `npm start`
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

const ROOT = resolve('www');
const PORT = Number(process.argv[2] || process.env.PORT) || 5173;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);

  // Debug mode (?debug) posts the detector's readings here so they can be analysed after a test
  if (req.method === 'POST' && path === '/debug-log') {
    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > 20e6) { res.writeHead(413).end(); return; } chunks.push(c); }
    await writeFile(resolve('debug-log.json'), Buffer.concat(chunks));
    res.writeHead(204).end();
    return;
  }

  const file = normalize(join(ROOT, path.endsWith('/') ? path + 'index.html' : path));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(PORT, '127.0.0.1', () => console.log(`FretFree running at http://localhost:${PORT}`));

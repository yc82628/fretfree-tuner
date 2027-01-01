// Tiny zero-dependency static server for local development: `npm start`
import { createServer } from 'node:http';
import { appendFile, readFile, rename, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';

const ROOT = resolve('www');
const PORT = Number(process.argv[2] || process.env.PORT) || 5173;
let audioSession = null, audioBytes = 0;
// The only names this server answers to. Anything else is another site, or DNS rebinding
// (a web page that points its own domain at 127.0.0.1 to read or write through this server).
const LOCAL = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`, `[::1]:${PORT}`]);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

const server = createServer(async (req, res) => {
  if (!LOCAL.has(req.headers.host)) { res.writeHead(403).end(); return; }
  // Browsers attach Origin to every POST. Without this check, any website open in the same
  // browser could post here and fill the disk or overwrite the debug files.
  if (req.method === 'POST' && !LOCAL.has(String(req.headers.origin).replace(/^http:\/\//, ''))) {
    res.writeHead(403).end();
    return;
  }
  let path;
  try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (process.env.LOG_REQUESTS) console.log(new Date().toLocaleTimeString(), req.method, path, req.headers['user-agent']?.match(/Edg|Chrome|Firefox/)?.[0] ?? '');

  // Debug mode (?debug) posts the detector's readings here so they can be analysed after a test
  if (req.method === 'POST' && path === '/debug-log') {
    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > 20e6) { res.writeHead(413).end(); return; } chunks.push(c); }
    await writeFile(resolve('debug-log.json'), Buffer.concat(chunks));
    res.writeHead(204).end();
    return;
  }

  // ...and the raw microphone sound (16-bit PCM, appended in order), so the detector can be
  // re-run on exactly what it heard. A new session id starts the file over.
  if (req.method === 'POST' && path === '/debug-audio') {
    const q = new URL(req.url, 'http://x').searchParams;
    const session = q.get('session') || '';
    if (!/^[a-z0-9]{1,20}$/i.test(session)) { res.writeHead(400).end(); return; }   // it goes into a file name
    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > 20e6) { res.writeHead(413).end(); return; } chunks.push(c); }
    const body = Buffer.concat(chunks);
    if (session !== audioSession) {
      audioSession = session;
      audioBytes = 0;
      // keep the previous recording (a page reload starts a new session) instead of overwriting it
      await rename(resolve('debug-audio.raw'), resolve(`debug-audio-before-${session}.raw`)).catch(() => {});
      await rename(resolve('debug-audio.json'), resolve(`debug-audio-before-${session}.json`)).catch(() => {});
      await writeFile(resolve('debug-audio.json'), JSON.stringify({ session, sampleRate: Number(q.get('rate')), format: 's16le mono' }));
      await writeFile(resolve('debug-audio.raw'), body);
    } else if (audioBytes < 400e6) {
      await appendFile(resolve('debug-audio.raw'), body);
    }
    audioBytes += body.length;
    res.writeHead(204).end();
    return;
  }

  const file = normalize(join(ROOT, path.endsWith('/') ? path + 'index.html' : path));
  if (!file.startsWith(ROOT + sep)) { res.writeHead(403).end(); return; }   // + sep: not a sibling like www-old
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
});
// localhost can mean 127.0.0.1 or ::1 depending on the browser; answer on both, never on the network
server.listen(PORT, '127.0.0.1', () => console.log(`FretFree running at http://localhost:${PORT}`));
createServer((req, res) => server.emit('request', req, res)).listen(PORT, '::1').on('error', () => {});

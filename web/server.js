// LiveLine web server: serves the built app and a runtime config (no secrets: only the public Supabase URL + anon key).
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const config = 'window.LL_CONFIG=' + JSON.stringify({ url: process.env.SUPABASE_URL || '', anonKey: process.env.SUPABASE_ANON_KEY || '' }) + ';';
const headers = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY' };

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/config.js') { res.writeHead(200, { ...headers, 'content-type': types['.js'], 'cache-control': 'no-store' }); return res.end(config); }
  if (u.pathname === '/health') { res.writeHead(200, headers); return res.end('ok'); }
  let p = decodeURIComponent(u.pathname);
  if (p === '/' || !path.extname(p)) p = '/index.html';
  const file = path.normalize(path.join(root, p));
  if (!file.startsWith(root + path.sep)) { res.writeHead(403, headers); return res.end(); }
  try {
    const data = await fs.readFile(file);
    const ext = path.extname(file);
    res.writeHead(200, { ...headers, 'content-type': types[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=300' });
    res.end(data);
  } catch { res.writeHead(404, headers); res.end('Not found'); }
}).listen(process.env.PORT || 3000, () => console.log('LiveLine web on', process.env.PORT || 3000));

// Serves portal/dist to the TV (dev builds) and to a PC browser.
//   node dev-server.mjs [port] [host]     default 8765 on all interfaces
// To try the portal in a PC browser, use the same address as on the TV:
//   node dev-server.mjs 8177 127.0.0.1    then open http://127.0.0.1:8177/portal/index.html
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), 'portal', 'dist');
const port = Number(process.argv[2] || 8765);
const host = process.argv[3] || '0.0.0.0';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

// On the TV the app's service answers /api/. For a PC preview, --sample makes up a little history.
const sample = process.argv.includes('--sample');
let history = sample ? [
  { url: 'https://uk.wikipedia.org/wiki/Київ', title: 'Київ — Вікіпедія', time: 3 },
  { url: 'https://www.google.com/search?q=погода', title: 'погода - Пошук Google', time: 2 },
  { url: 'https://example.com/', title: '', time: 1 },
] : [];
let iptv = [{ id: '1', name: 'Проба', url: 'http://example.com/list.m3u' }];
let newBookmarks = sample ? [{ url: 'https://example.org/', title: 'Example Domain' }] : [];

createServer(async (req, res) => {
  if (req.url.startsWith('/api/')) {
    let body = null;
    if (req.url === '/api/history') body = history;
    if (req.url === '/api/history/clear') body = history = [];
    if (req.url.startsWith('/api/history/remove?url=')) body = history = history.filter(h => h.url !== decodeURIComponent(req.url.split('url=')[1]));
    if (req.url === '/api/bookmarks/new') { body = newBookmarks; newBookmarks = []; }
    if (sample && req.url.startsWith('/api/iptv')) {
      const query = new URL(req.url, 'http://x').searchParams;
      if (req.url.startsWith('/api/iptv/add')) iptv.push({ id: String(iptv.length + 1), name: query.get('name') || 'Список', url: query.get('url') });
      if (req.url.startsWith('/api/iptv/remove')) iptv = iptv.filter(l => l.id !== query.get('id'));
      body = iptv;
      if (req.url.startsWith('/api/iptv/channels')) {
        body = { name: 'Проба', channels: Array.from({ length: 300 }, (_, i) => ({ name: 'Канал ' + (i + 1), group: ['Новини', 'Кіно', ''][i % 3], logo: '', url: 'http://example.com/' + i + '.m3u8' })) };
      }
    }
    if (req.url === '/api/adblock') body = { on: true, total: 128, page: 0 };
    if (sample && req.url.startsWith('/api/video')) body = { id: '1', type: 'file', label: 'MP4', title: 'Пробне відео', pageUrl: 'https://example.com/', seconds: 0, live: false, direct: '/sample-missing.mp4', relayed: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4' };
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    return;
  }
  let rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/portal\//, '/');
  if (rel === '/') rel = '/index.html';
  const file = normalize(join(dist, rel));
  if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(data);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, host, () => console.log(`portal/dist on http://${host}:${port}`));

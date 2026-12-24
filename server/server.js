// server.js - serves the site and referees online games.
// All dice are rolled here and every move is checked here, so a tampered
// browser cannot cheat. Environment: PORT, HOST, DATA_DIR.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { randomInt, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url'; import { WebSocketServer } from 'ws';
import { newMatch, reduce } from '../public/js/game.js';

const PORT = +(process.env.PORT || 8137), HOST = process.env.HOST || '127.0.0.1';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const DATA = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'rooms.json') : null;
const MAX_ROOMS = 500, IDLE_MS = 7 * 864e5, MAX_SOCKETS_PER_IP = 20, MAX_JOIN_MISSES = 30;
const die = () => randomInt(1, 7);

// ------------------------------------------------------------------ website
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm', '.bin': 'application/octet-stream', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const files = new Map();
(function scan(dir, url) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) scan(path.join(dir, e.name), url + e.name + '/');
    else { const f = path.join(dir, e.name), body = fs.readFileSync(f), st = fs.statSync(f);
      files.set(url + e.name, { body, type: TYPES[path.extname(e.name)] || 'application/octet-stream', etag: `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"` }); }
  }
})(ROOT, '/');
const HEAD = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" };
const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ ok: true, rooms: rooms.size })); }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  const f = files.get(p === '/' ? '/index.html' : p);
  if (!f) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
  const h = { ...HEAD, 'Content-Type': f.type, ETag: f.etag, 'Cache-Control': 'no-cache' };
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); return res.end(); }
  res.writeHead(200, { ...h, 'Content-Length': f.body.length }); res.end(req.method === 'HEAD' ? undefined : f.body);
});

// ------------------------------------------------------------------ tables
// room = { code, state, seats: [{token, name}|null, ...], touched }; sockets kept separately
const rooms = new Map(), live = new Map();
if (DATA && fs.existsSync(DATA)) { try { for (const r of JSON.parse(fs.readFileSync(DATA, 'utf8'))) rooms.set(r.code, r); console.log(`restored ${rooms.size} tables`); } catch (e) { console.error('could not read saved tables:', e.message); } }
let dirty = false;
function save() { if (!DATA || !dirty) return; dirty = false; try { fs.writeFileSync(DATA + '.tmp', JSON.stringify([...rooms.values()])); fs.renameSync(DATA + '.tmp', DATA); } catch (e) { console.error('save failed:', e.message); } }
setInterval(() => { const now = Date.now(); for (const [c, r] of rooms) if (now - r.touched > IDLE_MS) { rooms.delete(c); dirty = true; } save(); }, 5000).unref();
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
function newCode() { let c; do { c = Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); } while (rooms.has(c)); return c; }
const cleanName = n => String(n ?? '').replace(/[\p{C}<>]/gu, '').trim().slice(0, 20);
const same = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const socks = code => live.get(code) || new Set();
const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
function broadcast(r, event) {
  const on = [0, 1].map(i => [...socks(r.code)].some(w => w.seat === i));
  const players = r.seats.map((s, i) => s && { name: s.name, online: on[i] });
  for (const w of socks(r.code)) send(w, { t: 'state', code: r.code, seat: w.seat, state: r.state, players, event: event || null });
}
function sit(ws, r, seat) {
  leave(ws); ws.code = r.code; ws.seat = seat;
  if (!live.has(r.code)) live.set(r.code, new Set()); live.get(r.code).add(ws);
  r.touched = Date.now(); dirty = true;
  send(ws, { t: 'seat', code: r.code, seat, token: r.seats[seat].token }); broadcast(r);
}
function leave(ws) { const set = live.get(ws.code); if (!set) return; set.delete(ws); const r = rooms.get(ws.code); if (!set.size) live.delete(ws.code); else if (r) broadcast(r); ws.code = null; }

const perIp = new Map(), misses = new Map(); setInterval(() => misses.clear(), 6e5).unref();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096, perMessageDeflate: false,
  verifyClient: ({ req }) => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host || new URL(o).host === req.headers['x-forwarded-host']; } catch { return false; } } });
wss.on('connection', (ws, req) => {
  // Behind Apache every connection comes from 127.0.0.1, so trust the last address Apache added.
  const ip = (req.socket.remoteAddress || '').includes('127.0.0.1') && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',').pop().trim() : req.socket.remoteAddress;
  const n = (perIp.get(ip) || 0) + 1; perIp.set(ip, n);
  ws.on('close', () => { const k = perIp.get(ip) - 1; k > 0 ? perIp.set(ip, k) : perIp.delete(ip); leave(ws); });
  ws.on('error', () => {});
  if (n > MAX_SOCKETS_PER_IP) return ws.close(1008, 'too many connections');
  ws.alive = true; ws.on('pong', () => ws.alive = true); let budget = 30, refill = Date.now();
  ws.on('message', data => {
    const now = Date.now(); budget = Math.min(30, budget + (now - refill) / 100); refill = now; if (--budget < 0) return ws.close(1008, 'too fast');
    let m; try { m = JSON.parse(data); } catch { return; } if (!m || typeof m !== 'object') return;
    try {
      if (m.t === 'create') {
        if (rooms.size >= MAX_ROOMS) throw new Error('The server is full. Try again later.');
        const r = { code: newCode(), state: newMatch({ target: +m.target, rules: m.rules || {}, die }), seats: [{ token: randomBytes(18).toString('base64url'), name: cleanName(m.name) || 'Player 1' }, null], touched: now };
        rooms.set(r.code, r); return sit(ws, r, 0);
      }
      if (m.t === 'join') {
        if ((misses.get(ip) || 0) > MAX_JOIN_MISSES) throw new Error('Too many wrong codes. Wait ten minutes.');
        const r = rooms.get(String(m.code || '').toUpperCase());
        if (!r) { misses.set(ip, (misses.get(ip) || 0) + 1); return send(ws, { t: 'gone', msg: 'No table has that code. Check it with your friend, or open a new table.' }); }
        const back = r.seats.findIndex(s => s && same(m.token, s.token));
        if (back >= 0) return sit(ws, r, back);
        if (r.seats[1]) return send(ws, { t: 'gone', msg: 'That table already has two players.' });
        r.seats[1] = { token: randomBytes(18).toString('base64url'), name: cleanName(m.name) || 'Player 2' }; return sit(ws, r, 1);
      }
      if (m.t === 'act') {
        const r = rooms.get(ws.code); if (!r) throw new Error('You are not at a table.');
        if (!r.seats[1]) throw new Error('Wait for the other player to sit down.');
        const { state, event } = reduce(r.state, m.a || {}, ws.seat, die);
        r.state = state; r.touched = now; dirty = true; return broadcast(r, event);
      }
    } catch (e) { send(ws, { t: 'error', msg: e.message }); const r = rooms.get(ws.code); if (r) broadcast(r); }
  });
});
setInterval(() => { for (const w of wss.clients) { if (!w.alive) { w.terminate(); continue; } w.alive = false; w.ping(); } }, 25000).unref();
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { dirty = true; save(); process.exit(0); });
server.listen(PORT, HOST, () => console.log(`Takhteh is running at http://${HOST}:${PORT}`));

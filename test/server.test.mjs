// Starts the server, plays a whole online match between two clients, tries to
// cheat, drops and restores a connection, and restarts the server mid-game.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import WebSocket from 'ws';
import { legalTurns } from '../public/js/rules.js'; import { position } from '../public/js/game.js';
const PORT = 18137, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk')); let proc;
const start = () => new Promise(ok => { proc = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, PORT, DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] }); proc.stdout.on('data', d => String(d).includes('running') && ok()); });
const stop = () => new Promise(ok => { proc.on('exit', ok); proc.kill('SIGTERM'); });
const check = (c, t) => { if (!c) { console.log('FAILED:', t); proc.kill(); process.exit(1); } console.log('ok  ', t); };
class C { constructor() { this.q = []; this.w = []; } open(headers) { this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers }); this.ws.on('message', d => { const m = JSON.parse(d); if (m.t === 'state') this.s = m; if (m.t === 'seat') this.seat = m; const i = this.w.findIndex(x => x.f(m)); if (i >= 0) this.w.splice(i, 1)[0].ok(m); else this.q.push(m); }); return new Promise((ok, no) => { this.ws.on('open', ok); this.ws.on('error', no); }); }
  send(m) { this.ws.send(JSON.stringify(m)); } get(f) { const i = this.q.findIndex(f); if (i >= 0) return Promise.resolve(this.q.splice(0, i + 1).pop()); return new Promise((ok, no) => { const x = { f, ok }; this.w.push(x); setTimeout(() => no(new Error('timeout')), 5000).unref(); }); } }
const st = m => m.t === 'state', err = m => m.t === 'error';
await start(); const a = new C(), b = new C(); await a.open(); await b.open();
a.send({ t: 'create', name: 'Ali <b>', target: 1 }); await a.get(m => m.t === 'seat'); const code = a.seat.code; check(/^[A-Z]{6}$/.test(code), 'a table opens with a code');
a.send({ t: 'act', a: { type: 'roll' } }); check((await a.get(err)).msg.includes('Wait'), 'nobody can play before the friend arrives');
b.send({ t: 'join', code: code.toLowerCase(), name: 'Sara' }); await b.get(m => m.t === 'seat'); await a.get(m => st(m) && m.players[1]); check(a.s.players[0].name === 'Ali b', 'names are cleaned');
const c = new C(); await c.open(); c.send({ t: 'join', code }); check((await c.get(m => m.t === 'gone')).msg.includes('two players'), 'a third person cannot sit down');
let bad = false; try { await new C().open({ Origin: 'https://evil.example' }); } catch { bad = true; } check(bad, 'other websites cannot connect');
const P = [a, b], other = () => P[1 - a.s.state.turn], cur = () => P[a.s.state.turn];
other().send({ t: 'act', a: { type: 'roll' } }); check((await other().get(err)).msg.includes('not your turn'), 'cannot roll out of turn');
let turns = 0, cheated = false, restarted = false; a.q = []; b.q = [];
while (a.s.state.phase !== 'matchover') {
  a.q = []; b.q = []; const p = cur(); p.send({ t: 'act', a: { type: 'roll' } }); await Promise.all(P.map(x => x.get(m => st(m) && m.event?.type === 'roll')));
  const s = a.s.state, L = legalTurns(position(s), ...s.dice, s.rules);
  if (L.length && !cheated) { p.send({ t: 'act', a: { type: 'turn', steps: [{ from: 23, to: -1, die: 6 }] } }); check((await p.get(err)).msg.includes('not legal'), 'illegal moves are refused'); cheated = true; a.q = []; b.q = []; }
  if (turns === 12) { await stop(); await start(); for (const x of P) { const t = x.seat.token; await x.open(); x.send({ t: 'join', code, token: t }); await x.get(m => m.t === 'seat'); } await new Promise(r => setTimeout(r, 200)); check(JSON.stringify(a.s.state) === JSON.stringify(s) && a.s.players.every(x => x.online), 'the game survives a server restart'); restarted = true; a.q = []; b.q = []; }
  p.send({ t: 'act', a: { type: 'turn', steps: L.length ? L[Math.floor(Math.random() * L.length)].steps : [] } }); await Promise.all(P.map(x => x.get(m => st(m) && m.event?.type === 'turn'))); turns++;
  await new Promise(r => setTimeout(r, 160));
}
check(restarted && a.s.state.score.some(x => x >= 1), `a full match finished after ${turns} turns`);
const h = await fetch(`http://127.0.0.1:${PORT}/../server/server.js`); check(h.status === 404, 'server files are not exposed');
await stop(); fs.rmSync(dir, { recursive: true }); process.exit(0);

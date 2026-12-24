// ui.js - the screens and the flow of play in the browser.
import * as B from './board.js';
import { legalTurns, nextSteps, applyStep, pips, count, OFF } from './rules.js';
import { newMatch, reduce, position } from './game.js';

const $ = s => document.querySelector(s), panel = $('#panel');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('tk_' + k)) ?? d; } catch { return d; } }, set(k, v) { try { v === null ? localStorage.removeItem('tk_' + k) : localStorage.setItem('tk_' + k, JSON.stringify(v)); } catch { } } };
const fairDie = () => { const b = new Uint8Array(1); do crypto.getRandomValues(b); while (b[0] >= 252); return 1 + b[0] % 6; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const LEVELS = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', expert: 'World class' };
const NUM = ['', 'yek', 'do', 'se', 'chahar', 'panj', 'shesh'];
const callRoll = ([a, b]) => { const h = Math.max(a, b), l = Math.min(a, b); return a === b ? `Joft-e ${NUM[a]}` : h === 6 && l === 5 ? 'Shesh-o-besh' : `${NUM[h][0].toUpperCase() + NUM[h].slice(1)}-o-${NUM[l]}`; };

let opt = { who: 'ai', level: 'intermediate', target: 5, rules: { noHitAndRun: true, noWaste: true }, name: '', sound: true, ...store.get('opt', {}) };
let G = null;       // {mode, state, seat, names, online:[..]}
let T = null;       // this turn: {turns, steps, pos, undo}
let sel = null, note = '', warn = '', hint = null, busy = false, fresh = false, gen = 0;

// ------------------------------------------------------------------ sound
let ac; function click(kind) {
  if (!opt.sound) return; try { ac ||= new AudioContext(); if (ac.state === 'suspended') ac.resume(); const n = kind === 'dice' ? 5 : 1;
    for (let i = 0; i < n; i++) { const t = ac.currentTime + i * (.045 + Math.random() * .03), len = .05, b = ac.createBuffer(1, ac.sampleRate * len, ac.sampleRate), d = b.getChannelData(0); for (let j = 0; j < d.length; j++) d[j] = (Math.random() * 2 - 1) * Math.exp(-j / (ac.sampleRate * .006)); const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); f.type = 'bandpass'; f.frequency.value = kind === 'dice' ? 2600 + Math.random() * 900 : 1100; f.Q.value = 2.5; g.gain.value = kind === 'dice' ? .35 : .7; s.buffer = b; s.connect(f).connect(g).connect(ac.destination); s.start(t); } } catch { }
}
// ------------------------------------------------------------------ computer player
let worker, asks = new Map(), askId = 0;
function think(state, level) {
  if (!worker) { worker = new Worker('/js/ai-worker.js', { type: 'module' }); worker.onmessage = ({ data }) => { const a = asks.get(data.id); asks.delete(data.id); data.error ? a?.no(new Error(data.error)) : a?.ok(data); }; worker.onerror = e => { for (const a of asks.values()) a.no(new Error(e.message || 'worker failed')); asks.clear(); worker = null; }; }
  return new Promise((ok, no) => { const id = ++askId; asks.set(id, { ok, no }); worker.postMessage({ id, pos: position(state), dice: state.dice, rules: state.rules, level }); });
}
// The engine reports from/to pairs; find the matching legal sequence of steps.
function stepsFor(state, moves) {
  let p = position(state); for (const [f, t] of moves) p = applyStep(p, f, t); const key = JSON.stringify(p);
  return legalTurns(position(state), ...state.dice, state.rules).find(t => JSON.stringify(t.end) === key)?.steps || null;
}
// ------------------------------------------------------------------ online
let ws, retry = 0, wantOnline = null, queue = Promise.resolve();
function connect() {
  const my = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`); ws = my;
  my.onopen = () => { retry = 0; warn = ''; const w = wantOnline; if (!w) return my.close(); my.send(JSON.stringify(w.code ? { t: 'join', code: w.code, name: opt.name, token: store.get('seat_' + w.code, null) } : { t: 'create', name: opt.name, target: opt.target, rules: opt.rules })); };
  my.onmessage = e => { const m = JSON.parse(e.data);
    if (m.t === 'seat') { wantOnline = { code: m.code }; store.set('seat_' + m.code, m.token); history.replaceState(null, '', '#' + m.code); }
    else if (m.t === 'state') queue = queue.then(() => { if (wantOnline && ws === my) return receive(m); }).catch(console.error);
    else if (m.t === 'gone') { if (wantOnline?.code) store.set('seat_' + wantOnline.code, null); wantOnline = null; my.close(); G = null; history.replaceState(null, '', '/'); opt.who = 'online'; warn = m.msg; home(); }
    else if (m.t === 'error') { warn = m.msg; render(); } };
  my.onclose = () => { if (!wantOnline || ws !== my) return; warn = 'Connection lost. Trying again.'; render(); setTimeout(() => wantOnline && connect(), Math.min(8000, 500 * 2 ** retry++)); };
}
async function receive(m) {
  const old = G; const names = m.players.map((p, i) => p?.name || 'Waiting for a friend');
  G = { mode: 'online', code: m.code, seat: m.seat, state: old?.mode === 'online' && m.event ? old.state : m.state, names, here: m.players.map(p => !!p?.online), full: !!m.players[1] };
  if (m.event) return happen(m.event, m.state);
  const sameTurn = T && old && JSON.stringify(old.state) === JSON.stringify(m.state); if (!sameTurn) begin(); else render();
}
// ------------------------------------------------------------------ flow
const myTurn = () => G && (G.mode === 'local' || G.state.turn === G.seat) && (G.mode !== 'online' || G.full);
const viewSeat = () => G ? G.seat : 0;
function act(a) {
  if (G.mode === 'online') { if (ws?.readyState === 1) ws.send(JSON.stringify({ t: 'act', a })); else { warn = 'Not connected. Trying again.'; render(); } return; }
  const seat = a.type === 'resign' ? (G.mode === 'ai' ? 0 : G.state.turn) : G.state.turn;
  const { state, event } = reduce(G.state, a, seat, fairDie); return happen(event, state);
}
async function happen(ev, state) {              // animate what happened, then show the new state
  const my = gen;
  if (ev.type === 'turn' && !(ev.by === G.seat && G.mode !== 'local') && G.mode !== 'local') {
    busy = true; T = null; hint = null; render();
    let s = [G.state.board[0].slice(), G.state.board[1].slice()];
    for (const st of ev.steps) {
      const v = viewSeat(), sides = [s[v], s[1 - v]], who = ev.by === v ? 0 : 1;
      await B.fly(who, ev.by, st.from, st.to, sides); if (my !== gen) return; click('move');
      const p = applyStep([s[ev.by], s[1 - ev.by]], st.from, st.to); s[ev.by] = p[0]; s[1 - ev.by] = p[1]; G.state = { ...G.state, board: s.slice() }; render();
    }
    busy = false;
  }
  if (ev.type === 'roll') { click('dice'); fresh = true; }
  G.state = state; if (G.mode !== 'online') store.set('game', { mode: G.mode, state, names: G.names, level: G.level, seat: 0 });
  begin();
}
function begin() {                               // a new state is on the table: set up whoever acts next
  const s = G.state; T = null; sel = null; hint = null; note = ''; const my = gen;
  if (s.phase === 'move') {
    const turns = legalTurns(position(s), ...s.dice, s.rules);
    if (myTurn()) { T = { turns, steps: [], pos: position(s), hist: [] }; if (!turns.length) { note = 'No legal move with this roll, so the turn passes.'; const st = s; setTimeout(() => { if (my === gen && G?.state === st) act({ type: 'turn', steps: [] }); }, 1700); } }
    else if (G.mode === 'ai') computer();
    else if (!turns.length) note = `${G.names[s.turn]} has no legal move.`;
  } else if (s.phase === 'roll' && G.mode === 'ai' && s.turn === 1) setTimeout(() => { if (my === gen && G?.state === s) act({ type: 'roll' }); }, s.opening ? 1900 : 650);
  render(); fresh = false;
}
async function computer() {
  const s = G.state, my = gen; const t0 = Date.now();
  try {
    let steps = []; if (legalTurns(position(s), ...s.dice, s.rules).length) { const r = await think(s, G.level); steps = stepsFor(s, r.moves); if (!steps) throw new Error('engine move not recognised'); }
    await wait(Math.max(0, (steps.length ? 800 : 1500) - (Date.now() - t0))); if (my === gen && G?.state === s) act({ type: 'turn', steps });
  } catch (e) { if (my !== gen) return; console.error(e); warn = `The computer player could not start (${e.message}). Reload the page to try again.`; render(); }
}
// ------------------------------------------------------------------ choosing a move
function reach(from) {                           // where one checker can go, using one or more dice
  const out = new Map(); const walk = (steps, at, path) => { for (const s of nextSteps(T.turns, steps)) if (s.from === at) { const p = [...path, s]; const old = out.get(s.to); if (!old || old.length > p.length || (old.length === p.length && p[0].die > old[0].die && s.to < 0)) out.set(s.to, p); if (s.to >= 0 && p.length < 4) walk([...steps, s], s.to, p); } };
  walk(T.steps, from, []); return out;
}
const movable = () => new Set(T && !busy ? nextSteps(T.turns, T.steps).map(s => s.from) : []);
const complete = () => T && T.turns.length && T.steps.length === T.turns[0].steps.length;
async function play(path) {
  const who = G.state.turn === viewSeat() ? 0 : 1, c = G.state.turn; busy = true; sel = null; T.hist.push({ steps: T.steps, pos: T.pos });
  for (const s of path) { const sides = who ? [T.pos[1], T.pos[0]] : T.pos; if (!path.dropped) await B.fly(who, c, s.from, s.to, sides); if (!T) return; T.pos = applyStep(T.pos, s.from, s.to); T.steps = [...T.steps, s]; click('move'); render(); }
  busy = false; render();
}
function finishTurn() { if (complete() && !busy) { const steps = T.steps.map(({ from, to, die }) => ({ from, to, die })); const pos = T.pos, t = G.state.turn; const b = []; b[t] = pos[0]; b[1 - t] = pos[1]; if (G.mode === 'online') { G.state = { ...G.state, board: b, phase: 'sent' }; T = null; render(); } act({ type: 'turn', steps }); } }
function point(slot, how) {
  if (how === 'button') return mainAction(); if (!T || busy || slot == null) { sel = null; return render(); }
  if (sel != null && slot !== sel) { const p = reach(sel).get(slot); if (p) { p.dropped = how === 'drop' && p.length === 1; return play(p); } }
  if (how === 'drop') { sel = null; return render(); }
  if (movable().has(slot)) {
    const r = reach(slot); if (how !== 'key' && sel === slot) { const best = [...r.values()].filter(p => p.length === 1).sort((a, b) => b[0].die - a[0].die)[0]; if (best) return play(best); }   // second tap: play the higher die
    sel = slot; const only = [...r.values()]; if (only.length === 1 && how !== 'key') return play(only[0]);
  } else sel = null; render();
}
function mainAction() {
  if (!G) return; const s = G.state; if (busy) return;
  if (s.phase === 'roll' && myTurn()) act({ type: 'roll' }); else if (s.phase === 'move' && complete()) finishTurn(); else if (s.phase === 'over') act({ type: 'next' });
}
// ------------------------------------------------------------------ drawing
const START = (() => { const p = new Array(25).fill(0); p[5] = 5; p[7] = 3; p[12] = 5; p[23] = 2; return p; })();
function drawBoard() {
  if (!G) return B.draw({ sides: [START, START], colors: [0, 1] });
  const s = G.state, v = viewSeat(); let b = s.board; if (T) { b = []; b[s.turn] = T.pos[0]; b[1 - s.turn] = T.pos[1]; }
  const mover = s.turn === v ? 0 : 1; let dice = null, button = null;
  if (s.dice) { const [x, y] = s.dice, list = x === y ? [x, x, x, x] : [x, y]; const used = (T ? T.steps : []).map(t => t.die); dice = list.map(d => { const i = used.indexOf(d); if (i >= 0) used.splice(i, 1); return { v: d, used: i >= 0, c: s.turn }; }); }
  else if (s.phase === 'roll' && s.opening && !myTurn()) dice = s.opening.map((d, i) => ({ v: d, c: i }));
  if (s.phase === 'roll' && myTurn()) button = 'Roll dice'; if (s.phase === 'move' && complete() && !busy) { button = 'Done'; dice = null; }
  if (s.phase === 'over') button = 'Next game';
  const arrows = T && !busy && hint?.steps ? leftOf(hint.steps, T.steps) : null;
  const targets = T && sel != null && !busy ? new Map([...reach(sel).keys()].map(k => [k, 1])) : null;
  B.draw({ sides: [b[v], b[1 - v]], colors: [v, 1 - v], mover, movable: movable(), selected: sel, targets, hint: arrows, dice, diceSide: mover, button, fresh });
}
function status() {
  const s = G.state, n = i => G.mode !== 'local' && i === G.seat ? 'You' : G.names[i], you = i => G.mode !== 'local' && i === G.seat;
  if (G.mode === 'online' && !G.full) return ['Waiting for your friend', ''];
  if (s.phase === 'over' || s.phase === 'matchover') { const r = s.result, w = r.winner, verb = you(w) ? 'win' : 'wins'; const why = r.how === 'resign' ? `${n(1 - w)} resigned. ` : ''; return [s.phase === 'matchover' ? `${n(w)} ${verb} the match` : `${n(w)} ${verb}${r.value === 2 ? ' with a mars' : ''}`, `${why}${r.value === 2 ? 'Mars counts two points.' : 'One point.'}${s.phase === 'over' ? ' The winner starts the next game.' : ''}`]; }
  if (s.phase === 'roll') { if (s.opening) { const w = s.turn, o = s.opening; return [`${n(w)} ${you(w) ? 'start' : 'starts'}`, `Opening dice: ${n(0)} ${o[0]}, ${n(1)} ${o[1]}. The higher die starts and rolls again.`]; } return [`${you(s.turn) ? 'Your' : n(s.turn) + '’s'} roll`, s.last ? `${n(s.last.by)} rolled ${callRoll(s.last.dice).replace(/^./, x => x.toLowerCase())}${s.last.steps.length ? ': ' + notation(s.last.steps) : ' and could not move'}.` : '']; }
  if (s.phase === 'sent') return [callRoll(s.dice), ''];
  const c = callRoll(s.dice); if (note) return [c, note]; if (!myTurn()) return [c, G.mode === 'ai' ? 'The computer is thinking.' : `${n(s.turn)} is moving.`];
  if (complete()) return [c, 'Press Done to end your turn, or undo.']; return [c, sel != null ? 'Choose where it lands. Tap it again to use the higher die.' : `${G.mode === 'local' ? n(s.turn) + ': c' : 'C'}hoose a checker to move.`];
}
function render() {
  drawBoard(); if (!G) return; const s = G.state, [head, text] = status();
  const row = i => { let p = s.board[i]; if (T) p = i === s.turn ? T.pos[0] : T.pos[1]; return `<span class="disc ${i ? 'b' : ''}"></span><span class="nm">${esc(G.names[i])}<small>${pips(p)} pips${G.mode === 'online' && G.full && !G.here[i] ? ', away' : ''}</small></span><span class="sc">${s.score[i]}</span>`; };
  const order = G.mode !== 'local' && G.seat === 1 ? [0, 1] : [1, 0]; const url = `${location.origin}/#${G.code}`; const playing = s.phase === 'roll' || s.phase === 'move';
  panel.innerHTML = `<div class="players">${order.map(row).join('')}</div>
  <p class="call">${esc(head)}</p>` + (G.mode === 'online' && !G.full ? `<p>Send your friend this link, or read them the code.</p><p class="share">${G.code}</p><div class="row"><button class="go" data-a="copy">Copy link</button>${navigator.share ? '<button class="quiet" data-a="share">Share</button>' : ''}</div><p style="overflow-wrap:anywhere">${esc(url)}</p>` : `<p class="say">${esc(text)}</p>`) +
  (warn ? `<p class="warn" role="alert">${esc(warn)}</p>` : '') +
  (T && T.turns.length ? `<div class="row"><button class="quiet" data-a="undo" ${T.steps.length && !busy ? '' : 'disabled'}>Undo</button>${G.mode === 'ai' ? `<button class="quiet" data-a="hint" ${busy ? 'disabled' : ''}>${hint ? 'Hide' : 'Show'} best move</button>` : ''}</div>` : '') + (hint ? `<p>${esc(hint.text)}</p>` : '') +
  (s.phase === 'matchover' ? '<div class="row"><button class="go" data-a="rematch">Play another match</button></div>' : '') +
  `<div class="foot">${G.full !== false && playing ? '<button class="link" data-a="resign">Resign game</button>' : ''}<button class="link" data-a="sound">Sound ${opt.sound ? 'on' : 'off'}</button><button class="link" data-a="leave">Leave table</button></div>
  <p style="margin-top:8px"><small>Match to ${s.target}${G.mode === 'ai' ? `, ${LEVELS[G.level].toLowerCase()} computer` : ''}</small></p>`;
  const say = `${head}. ${text}`; if ($('#live').textContent !== say) $('#live').textContent = say;
}
const notation = st => st.map(x => `${ptName(x.from)}/${ptName(x.to)}${x.hit ? '*' : ''}`).join(', ');
const ptName = i => i === 24 ? 'bar' : i < 0 ? 'off' : i + 1;
// The steps of the suggestion still to be played, or null if the player went another way.
function leftOf(all, played) {
  const left = all.slice();
  for (const p of played) { const i = left.findIndex(s => s.from === p.from && s.to === p.to); if (i < 0) return null; left.splice(i, 1); }
  return left;
}
async function showHint() {
  const s = G.state, mine = hint = { text: 'Looking two rolls ahead.' }; render();
  try {
    const r = await think(s, 'expert'), steps = stepsFor(s, r.moves); if (G?.state !== s || hint !== mine) return; if (!steps) throw new Error('engine move not recognised');
    if (T && !busy && !leftOf(steps, T.steps)) { Object.assign(T, T.hist[0], { hist: [] }); sel = null; }   // take back checkers that went elsewhere
    hint = { steps, text: `Best: ${notation(steps)}. After it you win about ${Math.round(r.win * 100)}% of the time, ${Math.round(r.mars * 100)}% with a mars.` };
  } catch (e) { if (hint !== mine) return; hint = null; warn = 'The hint could not be worked out: ' + e.message; } render();
}
panel.addEventListener('click', async e => {
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return; const url = `${location.origin}/#${G?.code}`;
  if (a === 'undo' && T?.hist.length && !busy) { Object.assign(T, T.hist.pop()); sel = null; render(); }
  if (a === 'hint') { if (hint) { hint = null; render(); } else showHint(); }
  if (a === 'copy') { try { await navigator.clipboard.writeText(url); e.target.textContent = 'Link copied'; } catch { e.target.textContent = 'Select the link below'; } }
  if (a === 'share') navigator.share({ title: 'Takhteh', text: 'Play backgammon with me', url }).catch(() => { });
  if (a === 'sound') { opt.sound = !opt.sound; store.set('opt', opt); render(); }
  if (a === 'rematch') act({ type: 'rematch' });
  if (a === 'resign') { const seat = G.mode === 'local' ? G.state.turn : G.seat, two = count(G.state.board[seat]) === 15; if (confirm(two ? 'Resign this game? You have borne no checkers off, so it counts as a mars: two points.' : 'Resign this game? It costs one point.')) { gen++; busy = false; act({ type: 'resign' }); } }
  if (a === 'leave') { gen++; busy = false; wantOnline = null; ws?.close(); store.set('game', null); G = T = null; note = warn = ''; hint = null; history.replaceState(null, '', '/'); home(); }
  if (a === 'resume') { const g = store.get('game', null); if (g) { gen++; G = g; warn = ''; begin(); } }
  if (a === 'join') { const c = $('#code').value.trim().toUpperCase().replace(/.*#/, ''); saveOpts(); if (c.length !== 6) { warn = 'A table code has six letters.'; return home(); } goOnline({ code: c }); }
});
// ------------------------------------------------------------------ start screen
function saveOpts() { const f = new FormData($('#setup')); opt.who = f.get('who'); opt.level = f.get('level') || opt.level; opt.target = +f.get('target'); opt.name = (f.get('name') ?? opt.name).trim(); opt.rules = { noHitAndRun: f.has('r1'), noWaste: f.has('r2') }; store.set('opt', opt); }
function goOnline(w) { gen++; warn = ''; wantOnline = w; G = T = null; panel.innerHTML = '<p class="call">Opening the table</p>'; connect(); }
function home() {
  drawBoard(); const saved = store.get('game', null); const radio = (n, v, l, on) => `<label><input type="radio" name="${n}" value="${v}" ${on ? 'checked' : ''}><span>${l}</span></label>`;
  panel.innerHTML = `<form id="setup" class="setup"><h1><span lang="fa">تخته نرد</span>Takhteh</h1><p>Backgammon by the Persian rules: no doubling cube, and no hit and run in your own house.</p>
  ${warn ? `<p class="warn" role="alert">${esc(warn)}</p>` : ''}${saved ? '<div class="row"><button type="button" class="quiet" data-a="resume">Continue your last game</button></div>' : ''}
  <fieldset><legend class="sr">Opponent</legend><div class="pick col">${radio('who', 'ai', 'Play the computer', opt.who === 'ai')}${radio('who', 'local', 'Two players on this device', opt.who === 'local')}${radio('who', 'online', 'Two players on two devices', opt.who === 'online')}</div></fieldset>
  ${opt.who === 'ai' ? `<fieldset><legend>Computer level</legend><div class="pick" style="display:grid;grid-template-columns:1fr 1fr">${Object.entries(LEVELS).map(([k, l]) => radio('level', k, l, opt.level === k)).join('')}</div></fieldset>` : ''}
  ${opt.who === 'online' ? `<label class="lab" for="name">Your name</label><input class="text" id="name" name="name" maxlength="20" autocomplete="nickname" value="${esc(opt.name)}" style="margin-bottom:18px">` : ''}
  <fieldset><legend>Points to win the match</legend><div class="pick">${[1, 3, 5, 7, 11].map(n => radio('target', n, n, opt.target === n)).join('')}</div></fieldset>
  <details><summary>House rules</summary><label class="check"><input type="checkbox" name="r1" ${opt.rules.noHitAndRun ? 'checked' : ''}><span>No hit and run: a checker that hits in its own house stays there for the rest of the turn.</span></label><label class="check"><input type="checkbox" name="r2" ${opt.rules.noWaste ? 'checked' : ''}><span>No wasted pips: when bearing off, you may not shuffle first to make a big die count for less.</span></label></details>
  <button class="go">${opt.who === 'online' ? 'Open a table' : 'Start playing'}</button>
  ${opt.who === 'online' ? '<label class="lab" for="code" style="margin-top:24px">Joining a friend? Enter their code</label><div class="row"><input class="text code" id="code" maxlength="6" autocomplete="off" autocapitalize="characters"><button type="button" class="quiet" data-a="join">Join</button></div>' : ''}</form>`;
  const f = $('#setup'); f.onchange = e => { const o = opt.who; saveOpts(); if (opt.who !== o) { warn = ''; home(); $(`[value=${opt.who}]`).focus(); } };
  f.onsubmit = e => { e.preventDefault(); if (document.activeElement?.id === 'code') return $('[data-a=join]').click(); saveOpts(); warn = ''; if (opt.who === 'online') return goOnline({}); gen++; busy = false;
    G = { mode: opt.who, level: opt.level, seat: 0, names: opt.who === 'ai' ? ['You', 'Computer'] : ['Ivory', 'Lapis'], state: newMatch({ target: opt.target, rules: opt.rules, die: fairDie }) }; store.set('game', { ...G }); begin(); };
}
B.setup($('#board'), { point, redraw: () => G ? render() : drawBoard(), drag: slot => { if (!T || busy || !movable().has(slot)) return null; sel = slot; render(); return G.state.turn; } });
B.listen(() => G && G.state.turn !== viewSeat() ? 1 : 0);
addEventListener('keydown', e => { if (!G || e.target.closest?.('button,input,[tabindex]')) return; if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); mainAction(); } });
function invited(code) {                         // opened from a friend's link
  opt.who = 'online'; drawBoard(); panel.innerHTML = `<form id="invite" class="setup"><h1><span lang="fa">تخته نرد</span>Takhteh</h1><p>A friend has a table waiting for you: ${code}.</p><label class="lab" for="name">Your name</label><input class="text" id="name" maxlength="20" autocomplete="nickname" value="${esc(opt.name)}" style="margin-bottom:18px"><button class="go">Join the table</button></form>`;
  $('#invite').onsubmit = e => { e.preventDefault(); opt.name = $('#name').value.trim(); store.set('opt', opt); goOnline({ code }); };
}
const enter = code => store.get('seat_' + code, null) ? goOnline({ code }) : invited(code);
const hash = location.hash.slice(1).toUpperCase(); if (/^[A-Z]{6}$/.test(hash)) enter(hash); else home();
addEventListener('hashchange', () => { const h = location.hash.slice(1).toUpperCase(); if (/^[A-Z]{6}$/.test(h) && h !== G?.code) enter(h); });

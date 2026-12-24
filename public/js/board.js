// board.js - draws the board. Knows nothing about rules or turns.
const NS = 'http://www.w3.org/2000/svg';
const COL = 72, HALF = COL * 6, FR = 30, BARW = 58, GAP = 14, TRAY = 70, R = 33;
const LEFT = FR, RIGHT = FR + HALF + BARW, W = RIGHT + HALF + GAP + TRAY + FR;
let H = 780; const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const el = (n, a = {}, kids = '') => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (kids) e.innerHTML = kids; return e; };

// slot = 0..23 viewer's point, 24 bar, -1 off. who: 0 = viewer (bottom), 1 = other (top)
const colX = i => { const c = i < 12 ? 11 - i : i - 12; return (c < 6 ? LEFT + c * COL : RIGHT + (c - 6) * COL) + COL / 2; };
export function spot(who, i, k, n) {
  if (i === 24) return [LEFT + HALF + BARW / 2, who ? H / 2 - 62 - k * Math.min(60, 200 / n) : H / 2 + 62 + k * Math.min(60, 200 / n)];
  if (i < 0) return [RIGHT + HALF + GAP + TRAY / 2, who ? FR + 14 + k * 19 : H - FR - 14 - k * 19];
  const v = who ? 23 - i : i, room = H / 2 - FR - 58, step = Math.min(R * 2 - 1, (room - 2 * R) / Math.max(1, n - 1));
  return [colX(v), v < 12 ? H - FR - R - 1 - k * step : FR + R + 1 + k * step];
}

function khatam() { // marquetry: six-pointed stars of bone, turquoise, brass and pomegranate
  const s = 26, h = s * Math.sqrt(3); const poly = (cx, cy, r, n, rot) => Array.from({ length: n }, (_, i) => { const a = rot + i * 2 * Math.PI / n; return (cx + r * Math.cos(a)).toFixed(2) + ',' + (cy + r * Math.sin(a)).toFixed(2); }).join(' ');
  let o = `<rect width="${s}" height="${h}" fill="#2a1710"/>`; const q = Math.PI / 6;
  for (const [x, y] of [[0, 0], [s, 0], [0, h], [s, h], [s / 2, h / 2]]) o += `<polygon points="${poly(x, y, 14, 6, q)}" fill="#c79a4b" stroke="#2a1710" stroke-width="1.4"/><polygon points="${poly(x, y, 10.5, 3, q)}" fill="#efe2be"/><polygon points="${poly(x, y, 10.5, 3, -q)}" fill="#efe2be"/><polygon points="${poly(x, y, 6, 6, 0)}" fill="#0f6e70"/><circle cx="${x}" cy="${y}" r="2.6" fill="#9a1c3b"/>`;
  return `<pattern id="khatam" width="${s}" height="${h}" patternUnits="userSpaceOnUse">${o}</pattern>`;
}
let svg, gHi, gCk, gHint, gDice, gFly, onPoint, onDrag;
export function setup(node, handlers) {
  svg = node; onPoint = handlers.point; onDrag = handlers.drag; frame();
  matchMedia('(orientation: portrait)').addEventListener('change', () => { frame(); handlers.redraw(); });
}
function frame() {
  H = matchMedia('(orientation: portrait)').matches && innerWidth < 1000 ? 1080 : 780;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.replaceChildren();
  const inH = H - 2 * FR, tip = H / 2 - FR - 44;
  let s = `<defs>${khatam()}<linearGradient id="wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#75462b"/><stop offset=".5" stop-color="#6a3e25"/><stop offset="1" stop-color="#75462b"/></linearGradient></defs>
  <rect width="${W}" height="${H}" rx="8" fill="#2a1710"/><rect x="4" y="4" width="${W - 8}" height="${H - 8}" rx="5" fill="url(#khatam)"/>`;
  for (const [x, w] of [[LEFT, HALF], [RIGHT, HALF], [RIGHT + HALF + GAP, TRAY]]) s += `<rect x="${x - 4}" y="${FR - 4}" width="${w + 8}" height="${inH + 8}" fill="#2a1710"/><rect x="${x}" y="${FR}" width="${w}" height="${inH}" fill="url(#wood)"/>`;
  s += `<rect x="${RIGHT + HALF + GAP}" y="${H / 2 - 7}" width="${TRAY}" height="14" fill="#2a1710"/>`;
  for (let i = 0; i < 24; i++) { // slender lancets, like inlaid cypress leaves
    const x = colX(i), up = i < 12, y0 = up ? H - FR : FR, d = up ? -1 : 1, t = y0 + d * tip, light = (i + (i >= 12)) % 2;
    s += `<path d="M${x - 33} ${y0}C${x - 33} ${y0 + d * tip * .42} ${x - 9} ${y0 + d * tip * .62} ${x} ${t}C${x + 9} ${y0 + d * tip * .62} ${x + 33} ${y0 + d * tip * .42} ${x + 33} ${y0}Z" fill="${light ? '#d3a566' : '#2f1a12'}" stroke="${light ? '#8a5a2c' : '#c79a4b'}" stroke-width="1.5"/>`;
  }
  svg.innerHTML = s; gHi = el('g'); gCk = el('g'); gHint = el('g', { 'pointer-events': 'none' }); gDice = el('g'); gFly = el('g', { 'pointer-events': 'none' }); svg.append(gHi, gCk, gHint, gDice, gFly);
}
const checker = (c, sel, n) => `<circle r="${R}" fill="${c ? '#152a5c' : '#b98d4a'}"/><circle class="ring" r="${R - 3}" fill="${c ? '#1f3a78' : '#f1e3bd'}" stroke="${sel ? '#ff5d7d' : c ? '#8fa9da' : '#d9c186'}" stroke-width="${sel ? 6 : 1.5}"/><circle r="${R - 13}" fill="none" stroke="${c ? '#8fa9da' : '#b98d4a'}" stroke-width="2"/><circle r="4" fill="${c ? '#8fa9da' : '#b98d4a'}"/>` + (n ? `<text y="11" text-anchor="middle" font-family="Markazi" font-weight="700" font-size="34" fill="${c ? '#fff' : '#2a1710'}" stroke="${c ? '#1f3a78' : '#f1e3bd'}" stroke-width="7" paint-order="stroke">${n}</text>` : '');

/** view: {sides:[mine,theirs], colors:[c0,c1], movable:Set, targets:Map(slot->label), selected, dice:[{v,used}], diceSide} */
export function draw(v) {
  gCk.replaceChildren(); gHi.replaceChildren(); gDice.replaceChildren(); const mover = v.mover ?? 0;
  for (const who of [0, 1]) {
    const p = v.sides[who], c = v.colors[who];
    for (let i = 0; i <= 24; i++) for (let k = 0; k < p[i]; k++) {
      const [x, y] = spot(who, i, k, p[i]), top = k === p[i] - 1, can = top && who === mover && v.movable?.has(i);
      const g = el('g', { transform: `translate(${x} ${y})` }, checker(c, top && who === mover && v.selected === i, top && p[i] > 5 ? p[i] : 0));
      if (can) { g.append(el('circle', { r: R + 1, fill: 'none', stroke: '#ffe08a', 'stroke-width': 3 })); g.setAttribute('tabindex', 0); g.setAttribute('role', 'button'); g.setAttribute('aria-label', `Checker on ${i === 24 ? 'the bar' : 'point ' + (i + 1)}`); g.dataset.slot = i; }
      gCk.append(g);
    }
    const off = 15 - p.reduce((a, b) => a + b, 0);
    for (let k = 0; k < off; k++) { const [x, y] = spot(who, -1, k); gCk.append(el('rect', { x: x - 31, y: y - 8, width: 62, height: 16, rx: 3, fill: c ? '#1f3a78' : '#f1e3bd', stroke: c ? '#8fa9da' : '#b98d4a', 'stroke-width': 2 })); }
  }
  for (const [slot, label] of v.targets || []) {
    const vs = mover ? 23 - slot : slot; let g;
    if (slot < 0) { g = el('g', {}, `<rect x="${RIGHT + HALF + GAP}" y="${mover ? FR : H / 2 + 7}" width="${TRAY}" height="${H / 2 - FR - 7}" fill="#ffe08a" fill-opacity=".35" stroke="#ffe08a" stroke-width="3"/>`); }
    else { const x = colX(vs), up = vs < 12, n = v.sides[mover][slot], [, y] = spot(mover, slot, n, n + 1); g = el('g', {}, `<rect x="${x - 36}" y="${up ? H / 2 + 10 : FR}" width="72" height="${H / 2 - FR - 10}" fill="#ffe08a" fill-opacity=".16"/><circle cx="${x}" cy="${y}" r="${R - 4}" fill="#ffe08a" fill-opacity=".55" stroke="#ffe08a" stroke-width="3"/>`); }
    g.setAttribute('tabindex', 0); g.setAttribute('role', 'button'); g.setAttribute('aria-label', slot < 0 ? 'Bear off' : `Move to point ${slot + 1}`); g.dataset.target = slot; g.classList.add('hot'); gHi.append(g);
  }
  drawHint(v.hint, v.sides, mover, v.colors[mover]);
  if (v.dice) {
    const n = v.dice.length, cx = (v.diceSide ? LEFT : RIGHT) + HALF / 2;
    v.dice.forEach((d, i) => { const g = el('g', { transform: `translate(${cx + (i - (n - 1) / 2) * 74} ${H / 2})`, opacity: d.used ? .35 : 1 }, `<g>${die(d.v, d.c)}</g>`); gDice.append(g); if (v.fresh && !reduced()) g.firstChild.animate([{ transform: `translate(${60 + i * 30}px,-20px) rotate(${200 + i * 90}deg)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.3,1)' }); });
  }
  if (v.button) { const cx = (v.diceSide ? LEFT : RIGHT) + HALF / 2; const g = el('g', { transform: `translate(${cx} ${H / 2})`, tabindex: 0, role: 'button', 'aria-label': v.button }, `<rect class="ring" x="-92" y="-30" width="184" height="60" rx="5" fill="#1c2f63" stroke="#ffe08a" stroke-width="2.5"/><text y="10" text-anchor="middle" font-family="Markazi" font-weight="600" font-size="36" fill="#fff">${v.button}</text>`); g.dataset.button = 1; g.classList.add('hot'); gDice.append(g); }
}
/** The suggested move: numbered ghost checkers where each step lands, with arrows leading to them. */
function drawHint(steps, sides, who, color) {
  gHint.replaceChildren(); if (!steps?.length) return;
  const me = sides[who].slice(), lines = el('g'), ghosts = el('g'); let off = 15 - me.reduce((a, b) => a + b, 0), outs = 0;
  steps.forEach((s, i) => {
    if (!me[s.from]) return;
    const [x0, y0] = spot(who, s.from, me[s.from] - 1, me[s.from]); me[s.from]--;
    const n = s.to < 0 ? off : me[s.to]++, [x1, yy] = spot(who, s.to, n, n + 1), y1 = s.to < 0 ? yy + (who ? 1 : -1) * (14 + 50 * outs++) : yy;
    // bend the arrow towards the middle of the board so it stays clear of the checkers
    const len = Math.hypot(x1 - x0, y1 - y0) || 1, my = (y0 + y1) / 2, bend = Math.min(150, 30 + len * .25) * (Math.abs(my - H / 2) < 90 ? 0 : my > H / 2 ? -1 : 1);
    const cx = (x0 + x1) / 2, cy = my + bend, a = Math.atan2(y1 - cy, x1 - cx), r = s.to < 0 ? 24 : R + 3, ex = x1 - r * Math.cos(a), ey = y1 - r * Math.sin(a), bx = ex - 20 * Math.cos(a), by = ey - 20 * Math.sin(a);
    const d = `M${x0} ${y0}Q${cx} ${cy} ${bx} ${by}`, head = `${ex},${ey} ${bx - 13 * Math.sin(a)},${by + 13 * Math.cos(a)} ${bx + 13 * Math.sin(a)},${by - 13 * Math.cos(a)}`;
    lines.innerHTML += `<path d="${d}" fill="none" stroke="#0a2b2c" stroke-width="13" stroke-linecap="round"/><polygon points="${head}" fill="#0a2b2c" stroke="#0a2b2c" stroke-width="7" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#5ff0dc" stroke-width="7" stroke-linecap="round"/><polygon points="${head}" fill="#5ff0dc"/><circle cx="${x0}" cy="${y0}" r="7" fill="#5ff0dc" stroke="#0a2b2c" stroke-width="3"/>`;
    ghosts.innerHTML += `<g class="ghost" transform="translate(${x1} ${y1})"><circle r="${s.to < 0 ? 20 : R - 2}" fill="${color ? '#1f3a78' : '#f1e3bd'}" stroke="#0a2b2c" stroke-width="9"/><circle r="${s.to < 0 ? 20 : R - 2}" fill="none" stroke="#5ff0dc" stroke-width="5"/><text y="11" text-anchor="middle" font-family="Markazi" font-weight="700" font-size="36" fill="${color ? '#fff' : '#2a1710'}">${i + 1}</text></g>`;
  });
  gHint.append(lines, ghosts);
}
function die(v, c) {
  const P = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] }[v];
  return `<rect x="-29" y="-29" width="58" height="58" rx="9" fill="${c ? '#1f3a78' : '#f6ecd0'}" stroke="${c ? '#8fa9da' : '#b98d4a'}" stroke-width="2.5"/>` + P.map(([x, y]) => `<circle cx="${x * 15}" cy="${y * 15}" r="5.4" fill="${c ? '#fff' : '#2a1710'}"/>`).join('');
}
/** Slide a checker; resolves when it lands. */
export function fly(who, color, from, to, sides) {
  if (reduced()) return Promise.resolve();
  const [x0, y0] = spot(who, from, Math.max(0, sides[who][from] - 1), sides[who][from]); const n = to < 0 ? 15 - sides[who].reduce((a, b) => a + b, 0) : sides[who][to]; const [x1, y1] = spot(who, to, n, n + 1);
  const g = el('g', {}, checker(color)); gFly.append(g); const src = [...gCk.children].find(c => c.getAttribute('transform') === `translate(${x0} ${y0})`); if (src) src.style.visibility = 'hidden';
  return new Promise(ok => { const t0 = performance.now(), D = 240 + Math.hypot(x1 - x0, y1 - y0) * .22; let done = false; const end = () => { if (!done) { done = true; g.remove(); ok(); } }; setTimeout(end, D + 200);
    const f = t => { const k = Math.min(1, Math.max(0, (t - t0) / D)), e = k < .5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2; g.setAttribute('transform', `translate(${x0 + (x1 - x0) * e} ${y0 + (y1 - y0) * e})`); k < 1 ? requestAnimationFrame(f) : end(); }; f(t0); });
}
// ---- input: tap, drag, keyboard ------------------------------------------------
function toSlot(ev, mover) {
  const m = svg.getScreenCTM(); const x = (ev.clientX - m.e) / m.a, y = (ev.clientY - m.f) / m.d; if (x < 0 || y < 0 || x > W || y > H) return null;
  if (x > RIGHT + HALF + GAP / 2) return -1; if (x > LEFT + HALF && x < RIGHT) return 24;
  const c = x < LEFT + HALF ? Math.floor((x - LEFT) / COL) : 6 + Math.floor((x - RIGHT) / COL); const k = Math.min(11, Math.max(0, c)), v = y > H / 2 ? 11 - k : 12 + k; return mover ? 23 - v : v;
}
export function listen(getMover) {
  let start = null, ghost = null;
  svg.addEventListener('pointerdown', e => { if (e.button) return; if (e.target.closest('[data-button]')) return; const s = toSlot(e, getMover()); start = { s, x: e.clientX, y: e.clientY, drag: false }; });
  svg.addEventListener('pointermove', e => {
    if (!start) return; if (!start.drag && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) { const c = onDrag(start.s); if (c == null) { start = null; return; } start.drag = true; svg.setPointerCapture(e.pointerId); ghost = el('g', { opacity: .9 }, checker(c)); gFly.append(ghost); }
    if (ghost) { const m = svg.getScreenCTM(); ghost.setAttribute('transform', `translate(${(e.clientX - m.e) / m.a} ${(e.clientY - m.f) / m.d})`); }
  });
  const up = e => { if (!start) return; const s = toSlot(e, getMover()), st = start; start = null; ghost?.remove(); ghost = null; if (e.type === 'pointercancel') return; if (st.drag) onPoint(s, 'drop'); else if (s != null && s === st.s) onPoint(s, 'tap'); };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  svg.addEventListener('click', e => { if (e.target.closest('[data-button]')) onPoint(null, 'button'); });
  svg.addEventListener('keydown', e => { if (e.key !== 'Enter' && e.key !== ' ') return; const g = e.target.closest('[tabindex]'); if (!g) return; e.preventDefault(); if (g.dataset.button) onPoint(null, 'button'); else if (g.dataset.target != null) onPoint(+g.dataset.target, 'drop'); else onPoint(+g.dataset.slot, 'key'); });
}

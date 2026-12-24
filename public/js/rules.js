// rules.js - the rules of the game. Used by the browser AND the server, so both
// always agree about which moves are legal.
//
// state = { points: [w, b], ... } is not used here; a "position" is simply
//   pos = [mine, theirs], each an array of 25 counts from that player's own side:
//   index 0..23 = points 1..24, index 24 = bar. My point i is their point 23-i.
// A step is { from, to } in the mover's own numbering; to = -1 means borne off.

export const PERSIAN = { noHitAndRun: true, noWaste: true };
export const BAR = 24, OFF = -1;

export function startSide() {
  const p = new Array(25).fill(0);
  p[5] = 5; p[7] = 3; p[12] = 5; p[23] = 2;
  return p;
}
export const count = p => p.reduce((a, b) => a + b, 0);
export const pips = p => p.reduce((a, c, i) => a + c * (i + 1), 0);
const highest = p => { for (let i = 24; i >= 0; i--) if (p[i]) return i; return -1; };

/** One checker, one die. Returns null if not allowed, else {to, hit, waste}. */
export function tryStep(pos, from, die, pinned) {
  const [me, op] = pos;
  if (!me[from]) return null;
  if (me[BAR] && from !== BAR) return null;                 // must enter first
  if (pinned.includes(from) && me[from] === 1) return null; // no hit-and-run
  const to = from - die;
  if (to >= 0) {
    if (op[23 - to] >= 2) return null;
    return { to, hit: op[23 - to] === 1, waste: 0 };
  }
  const hi = highest(me);
  if (hi > 5) return null;                                  // not all home
  if (to < -1 && from !== hi) return null;                  // bigger die only from the rearmost point
  return { to: OFF, hit: false, waste: -1 - to };
}

export function applyStep(pos, from, to) {
  const me = pos[0].slice(), op = pos[1].slice();
  me[from]--;
  if (to >= 0) {
    me[to]++;
    if (op[23 - to] === 1) { op[23 - to] = 0; op[BAR]++; }
  }
  return [me, op];
}

/**
 * Every complete legal turn for a roll: a list of step sequences
 * [{from, to, die, hit}, ...]. Honours: use as many dice as possible; if only one
 * can be played, play the higher; no hit-and-run at home; no wasted pips.
 */
export function legalTurns(pos, d1, d2, rules = PERSIAN) {
  const orders = d1 === d2 ? [[d1, d1, d1, d1]] : [[d1, d2], [d2, d1]];
  const homeAtStart = highest(pos[0]) <= 5;
  let all = [], best = 0;
  for (const dice of orders) {
    const walk = (p, k, pinned, steps, waste) => {
      let any = false;
      if (k < dice.length) {
        for (let from = BAR; from >= 0; from--) {
          const s = tryStep(p, from, dice[k], pinned);
          if (!s) continue;
          any = true;
          const pins = s.hit && s.to <= 5 && rules.noHitAndRun ? [...pinned, s.to].sort((a, b) => a - b) : pinned;
          walk(applyStep(p, from, s.to), k + 1, pins,
            [...steps, { from, to: s.to, die: dice[k], hit: s.hit }], waste + s.waste);
        }
      }
      if (!any) { best = Math.max(best, k); all.push({ steps, waste, end: p }); }
    };
    walk(pos, 0, [], [], 0);
  }
  all = all.filter(t => t.steps.length === best);
  if (best === 1 && d1 !== d2) {
    const hi = Math.max(d1, d2);
    if (all.some(t => t.steps[0].die === hi)) all = all.filter(t => t.steps[0].die === hi);
  }
  if (rules.noWaste && homeAtStart && best) {
    const least = Math.min(...all.map(t => t.waste));
    all = all.filter(t => t.waste === least);
  }
  return best ? all : [];
}

/** Steps that may be played next, given the ones already played this turn. */
export function nextSteps(turns, played) {
  const out = new Map();
  for (const t of turns) {
    if (t.steps.length <= played.length) continue;
    if (!played.every((s, i) => s.from === t.steps[i].from && s.to === t.steps[i].to && s.die === t.steps[i].die)) continue;
    const s = t.steps[played.length];
    out.set(s.from + ':' + s.die, s);
  }
  return [...out.values()];
}

/** Is `steps` ([{from,to,die}]) a complete legal turn? Returns the canonical turn or null. */
export function findTurn(turns, steps) {
  return turns.find(t => t.steps.length === steps.length &&
    t.steps.every((s, i) => s.from === steps[i].from && s.to === steps[i].to && s.die === steps[i].die)) || null;
}

/** 0 = still playing, 1 = win, 2 = mars (gammon). For the side that just moved. */
export function winValue(pos) {
  if (count(pos[0]) > 0) return 0;
  return count(pos[1]) === 15 ? 2 : 1;
}

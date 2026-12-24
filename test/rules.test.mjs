// Plays random games and checks that the JavaScript rules and the C++ engine
// produce exactly the same set of legal positions for every roll.
import fs from 'node:fs'; import * as R from '../public/js/rules.js';
const m = (await WebAssembly.instantiate(fs.readFileSync(new URL('../public/ai/engine.wasm', import.meta.url)))).instance.exports;
m.init(); const die = () => 1 + Math.floor(Math.random() * 6); let n = 0;
const games = +(process.argv[2] || 150);
for (let g = 0; g < games; g++) {
  const rules = { noHitAndRun: g % 4 < 2, noWaste: g % 2 === 0 }; const bits = (rules.noHitAndRun ? 1 : 0) | (rules.noWaste ? 2 : 0);
  let pos = [R.startSide(), R.startSide()];
  for (;;) {
    const a = die(), b = die();
    new Int8Array(m.memory.buffer, m.board_ptr(), 50).set([...pos[0], ...pos[1]]);
    const c = m.gen(a, b, bits); const raw = new Int8Array(m.memory.buffer, m.gen_ptr(), 50 * c);
    const cs = new Set(); for (let i = 0; i < c; i++) cs.add(raw.slice(i * 50, i * 50 + 50).join());
    const turns = R.legalTurns(pos, a, b, rules); const js = new Set(turns.map(t => [...t.end[0], ...t.end[1]].join()));
    if (cs.size !== js.size || [...cs].some(x => !js.has(x))) { console.log('MISMATCH', JSON.stringify(pos), a, b, rules, cs.size, js.size); process.exit(1); }
    n++;
    if (turns.length) pos = turns[Math.floor(Math.random() * turns.length)].end;
    if (R.winValue(pos)) break; pos = [pos[1], pos[0]];
  }
}
// Hand-written cases for the house rules
const side = o => { const p = new Array(25).fill(0); for (const k in o) p[k] = o[k]; return p; };
const ok = (c, t) => { if (!c) { console.log('FAILED:', t); process.exit(1); } console.log('ok  ', t); };
let p = [side({ 7: 1, 12: 14 }), side({ 19: 1, 0: 14 })];     // enemy blot on my 5-point (index 4)
const hitRun = ts => ts.some(t => t.steps.some((s, i) => s.hit && s.to === 4 && t.steps[i + 1]?.from === 4));
ok(!hitRun(R.legalTurns(p, 3, 1)), 'cannot hit at home and run on with the same checker');
ok(hitRun(R.legalTurns(p, 3, 1, { noHitAndRun: false, noWaste: true })), 'can when the house rule is off');
p = [side({ 12: 1, 13: 14 }), side({ 13: 1, 0: 14 })];        // blot on my 11-point: outside home
ok(R.legalTurns(p, 2, 1).some(t => t.steps[0].hit && t.steps[1].from === t.steps[0].to), 'hit-and-run outside home is allowed');
p = [side({ 2: 1, 0: 3 }), side({ 0: 5 })];
ok(R.legalTurns(p, 5, 2).every(t => t.steps[0].die === 5), 'with 5-2 and the rearmost checker on the 3-point, the 5 bears off first');
ok(R.legalTurns(p, 5, 2, { noHitAndRun: true }).some(t => t.steps[0].die === 2), 'the 2 may go first when the house rule is off');
console.log(`rules agree on ${n} random rolls (${games} games)`);

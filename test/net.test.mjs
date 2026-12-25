// Checks that the browser engine can read the network and picks legal moves with it.
//   node test/net.test.mjs [network file]
import fs from 'node:fs'; import * as R from '../public/js/rules.js';
const file = process.argv[2] || new URL('../public/ai/net.bin', import.meta.url), net = fs.readFileSync(file);
const m = (await WebAssembly.instantiate(fs.readFileSync(new URL('../public/ai/engine.wasm', import.meta.url)))).instance.exports;
const fail = t => { console.log('FAILED:', t); process.exit(1); };
if (net.length > m.net_max()) fail('the network is too large for engine.wasm; run "make wasm" in engine/');
new Uint8Array(m.memory.buffer, m.net_ptr(), net.length).set(net); m.init();
const width = m.load_net(net.length); if (!width) fail('engine.wasm cannot read this network');
const die = () => 1 + Math.floor(Math.random() * 6), ms = []; let pos = [R.startSide(), R.startSide()];
while (true) {
  const a = die(), b = die(), legal = R.legalTurns(pos, a, b);
  new Int8Array(m.memory.buffer, m.board_ptr(), 50).set([...pos[0], ...pos[1]]);
  const t = performance.now(); m.choose(a, b, 3, 2, 0, 1); ms.push(performance.now() - t);
  const mv = new Int8Array(m.memory.buffer, m.move_ptr(), 9); let end = pos; for (let i = 0; i < mv[0]; i++) end = R.applyStep(end, mv[1 + 2 * i], mv[2 + 2 * i]);
  if (legal.length ? !legal.some(x => JSON.stringify(x.end) === JSON.stringify(end)) : mv[0]) fail('illegal move');
  if (R.winValue(end)) break; pos = [end[1], end[0]];
}
ms.sort((x, y) => x - y); console.log(`ok   network with ${width} hidden units played ${ms.length} legal turns, typically ${ms[ms.length >> 1].toFixed(0)} ms each`);

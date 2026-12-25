// ai-worker.js - runs the neural network in the background so the page never freezes.
let ex; const ready = (async () => {
  const [w, n] = await Promise.all(['../ai/engine.wasm', '../ai/net.bin'].map(async u => { const r = await fetch(new URL(u, import.meta.url)); if (!r.ok) throw new Error(u + ' ' + r.status); return r.arrayBuffer(); }));
  ex = (await WebAssembly.instantiate(w)).instance.exports;
  if (n.byteLength > ex.net_max()) throw new Error('net.bin is too large for engine.wasm');
  new Uint8Array(ex.memory.buffer, ex.net_ptr(), n.byteLength).set(new Uint8Array(n)); ex.init();
  if (!ex.load_net(n.byteLength)) throw new Error('net.bin does not match engine.wasm');
})();
// Each level: how many rolls to look ahead, and how much to blur its judgement.
const LEVELS = { beginner: [0, 0.25], intermediate: [0, 0.10], advanced: [0, 0.04], expert: [2, 0] };
onmessage = async ({ data: q }) => {
  try {
    await ready; const [ply, noise] = LEVELS[q.level] || LEVELS.expert;
    new Int8Array(ex.memory.buffer, ex.board_ptr(), 50).set([...q.pos[0], ...q.pos[1]]);
    ex.choose(q.dice[0], q.dice[1], (q.rules.noHitAndRun ? 1 : 0) | (q.rules.noWaste ? 2 : 0), ply, noise, crypto.getRandomValues(new Uint32Array(1))[0]);
    const m = new Int8Array(ex.memory.buffer, ex.move_ptr(), 9), r = new Float32Array(ex.memory.buffer, ex.result_ptr(), 4), moves = [];
    for (let i = 0; i < m[0]; i++) moves.push([m[1 + 2 * i], m[2 + 2 * i]]);
    postMessage({ id: q.id, moves, win: r[0], mars: r[1], lostMars: r[2] });
  } catch (e) { postMessage({ id: q.id, error: String(e.message || e) }); }
};

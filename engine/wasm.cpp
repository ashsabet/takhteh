// wasm.cpp - the small interface the browser calls.
#include "engine.h"
using namespace bg;
extern "C" void* memset(void* d, int c, __SIZE_TYPE__ n) { char* p = (char*)d; while (n--) *p++ = (char)c; return d; }
extern "C" void* memcpy(void* d, const void* s, __SIZE_TYPE__ n) { char* p = (char*)d; const char* q = (const char*)s; while (n--) *p++ = *q++; return d; }
static Brain brain; static Searcher S; static Board io; static i8 mv[9]; static float res[4]; static MoveList tmp;
#define API extern "C" __attribute__((visibility("default")))
static float file[(NF + 33) * (MAX_HIDDEN + RACE_HIDDEN) + 2 * 6 * 32];
API void* net_ptr() { return file; }                        // copy net.bin here, then call load_net
API int net_max() { return sizeof file; }
API int load_net(int bytes) { return unpack(brain, file, bytes / 4) ? brain.width : 0; }
API i8* board_ptr() { return &io.p[0][0]; }
API i8* move_ptr() { return mv; }
API float* result_ptr() { return res; }
API void init() { initTables(); S.B = &brain; }
static void put(const Move& m) { mv[0] = m.n; for (int i = 0; i < m.n; i++) { mv[1 + 2 * i] = m.src[i]; mv[2 + 2 * i] = m.dst[i]; } }
// Pick a move. `noise` blurs the network's judgement (weaker levels); r is a random seed.
API int choose(int d1, int d2, int rules, int ply, float noise, u32 seed) {
  S.rules = rules; Out o; float e; int k = S.choose(io, d1, d2, ply, &e, &o);
  if (noise > 0) {
    MoveList& L = S.ml[0]; u64 s = seed | 1; float be = -1e9f;
    auto rnd = [&]() { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return (float)((u32)((s * 2685821657736338717ULL) >> 32)) * (1.f / 4294967296.f); };
    for (int i = 0; i < L.n; i++) { Board t = L.b[i]; swapSides(t); float q = -evalNet(brain, t).eq() + noise * (rnd() + rnd() - rnd() - rnd()); if (q > be) { be = q; k = i; } }
  }
  put(S.ml[0].m[k]); res[0] = o.w; res[1] = o.wg; res[2] = o.lg; res[3] = e; return S.ml[0].n;
}
API void evaluate(int ply, int rules) { S.rules = rules; Out o = S.eval(io, ply, 1); res[0] = o.w; res[1] = o.wg; res[2] = o.lg; res[3] = o.eq(); }
API int gen(int d1, int d2, int rules) { S.gen.run(io, d1, d2, rules, &tmp); return tmp.used ? tmp.n : 0; }
API i8* gen_ptr() { return &tmp.b[0].p[0][0]; }

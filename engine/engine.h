// engine.h - backgammon rules, neural-network evaluation and look-ahead search.
//
// The same file is compiled natively (for training) and to WebAssembly (for the
// browser), so it uses no standard library beyond fixed-size integer types.
//
// Board convention (same idea as GNU Backgammon):
//   p[0] = the player about to roll,  p[1] = the opponent.
//   Index 0..23 are points counted from each player's OWN ace point, 24 = bar.
//   A point i of one player is point 23-i of the other. Checkers off = 15 - sum.
#pragma once
#include <stdint.h>

namespace bg {

typedef int8_t i8; typedef uint8_t u8; typedef uint32_t u32; typedef uint64_t u64;

struct Board { i8 p[2][25]; };

// Persian house rules, both on by default.
enum { RULE_NO_HIT_AND_RUN = 1, RULE_NO_WASTE = 2, RULES_PERSIAN = 3, RULES_WESTERN = 0 };

struct Move { u8 n; i8 src[4]; i8 dst[4]; };           // dst < 0 means borne off
static const int MAX_MOVES = 3100;
struct MoveList { int n; int used; Board b[MAX_MOVES]; Move m[MAX_MOVES]; };

static inline void swapSides(Board& b) {
  for (int i = 0; i < 25; i++) { i8 t = b.p[0][i]; b.p[0][i] = b.p[1][i]; b.p[1][i] = t; }
}
static inline int onBoard(const i8* p) { int s = 0; for (int i = 0; i < 25; i++) s += p[i]; return s; }
static inline int highest(const i8* p) { for (int i = 24; i >= 0; i--) if (p[i]) return i; return -1; }

static inline void startBoard(Board& b) {
  for (int s = 0; s < 2; s++) {
    for (int i = 0; i < 25; i++) b.p[s][i] = 0;
    b.p[s][5] = 5; b.p[s][7] = 3; b.p[s][12] = 5; b.p[s][23] = 2;
  }
}

// ---------------------------------------------------------------- tables
struct Tables {
  u64 z[2][25];
  u8 escape[4096];               // rolls (of 36) that jump the block ahead, by 12-bit block mask
  int nWays[25];                 // ways to travel an exact distance
  struct Way { u64 rolls; int n; int via[3]; } ways[25][8];
  bool ready;
};
static Tables T;

static inline int popc(u64 x) { return __builtin_popcountll(x); }
static inline u64 rollBits(int a, int b) { // bits of the 36 ordered rolls
  return (1ULL << (a * 6 + b)) | (1ULL << (b * 6 + a));
}

static void initTables() {
  if (T.ready) return;
  u64 s = 0x9E3779B97F4A7C15ULL;
  for (int i = 0; i < 2; i++) for (int j = 0; j < 25; j++) {
    s += 0x9E3779B97F4A7C15ULL; u64 x = s;
    x = (x ^ (x >> 30)) * 0xBF58476D1CE4E5B9ULL; x = (x ^ (x >> 27)) * 0x94D049BB133111EBULL;
    T.z[i][j] = (x ^ (x >> 31)) | 1;
  }
  for (int m = 0; m < 4096; m++) {
    int far = 0; for (int d = 1; d <= 6; d++) if (m >> (d - 1) & 1) far = d;
    if (!far) { T.escape[m] = 36; continue; }
    int c = 0;
    for (int a = 1; a <= 6; a++) for (int b = 1; b <= 6; b++) {
      auto open = [&](int d) { return d > 12 || !(m >> (d - 1) & 1); };
      int best = 0;
      if (a == b) { for (int k = 1; k <= 4 && open(k * a); k++) best = k * a; }
      else {
        if (open(a)) best = a > best ? a : best;
        if (open(b)) best = b > best ? b : best;
        if ((open(a) || open(b)) && open(a + b)) best = a + b;
      }
      c += best > far;
    }
    T.escape[m] = (u8)c;
  }
  for (int d = 0; d < 25; d++) T.nWays[d] = 0;
  auto add = [&](int d, u64 r, int n, int v0, int v1, int v2) {
    if (d > 24) return; Tables::Way& w = T.ways[d][T.nWays[d]++];
    w.rolls = r; w.n = n; w.via[0] = v0; w.via[1] = v1; w.via[2] = v2;
  };
  for (int d = 1; d <= 6; d++) { u64 r = 0; for (int o = 1; o <= 6; o++) r |= rollBits(d - 1, o - 1); add(d, r, 0, 0, 0, 0); }
  for (int a = 1; a <= 6; a++) for (int b = 1; b <= 6; b++) if (a != b) add(a + b, rollBits(a - 1, b - 1), 1, a, 0, 0);
  for (int a = 1; a <= 6; a++) {
    add(2 * a, rollBits(a - 1, a - 1), 1, a, 0, 0);
    add(3 * a, rollBits(a - 1, a - 1), 2, a, 2 * a, 0);
    add(4 * a, rollBits(a - 1, a - 1), 3, a, 2 * a, 3 * a);
  }
  T.ready = true;
}

// ---------------------------------------------------------------- move generation
struct Gen {
  Board b; MoveList* out; u32 rules; int die[4]; int nd; bool dbl; bool homeAtStart;
  int best, minWaste; bool noSingles; u64 key; Move cur;
  static const int H = 8192; u64 hk[H]; u32 hs[H]; u32 stamp;

  void clear() { out->n = 0; stamp++; }
  void record(int depth, int waste) {
    if (depth < best) return;
    if (depth == 1 && noSingles) return;
    if (depth > best) { best = depth; minWaste = waste; clear(); }
    else if ((rules & RULE_NO_WASTE) && homeAtStart) {
      if (waste > minWaste) return;
      if (waste < minWaste) { minWaste = waste; clear(); }
    }
    u32 h = (u32)(key >> 40) & (H - 1);
    while (hs[h] == stamp) { if (hk[h] == key) return; h = (h + 1) & (H - 1); }
    if (out->n >= MAX_MOVES) return;
    hs[h] = stamp; hk[h] = key;
    out->b[out->n] = b; cur.n = (u8)depth; out->m[out->n++] = cur;
  }
  void rec(int depth, int maxSrc, u32 pins, int waste) {
    bool any = false;
    if (depth < nd && depth < 4) {
      int d = die[depth]; i8* me = b.p[0]; i8* op = b.p[1];
      int hi = highest(me);
      int top = hi == 24 ? 24 : (maxSrc < hi ? maxSrc : hi);
      int low = hi == 24 ? 24 : 0;
      for (int s = top; s >= low; s--) {
        if (!me[s]) continue;
        if ((pins >> s & 1) && me[s] == 1) continue;       // hit here this turn: must stay
        int t = s - d, w = 0; bool hit = false; u32 np = pins;
        if (t >= 0) {
          i8 o = op[23 - t]; if (o >= 2) continue;
          hit = o == 1;
        } else {
          if (hi > 5) continue;
          if (t < -1 && s != hi) continue;
          w = -1 - t;
        }
        any = true;
        u64 k0 = key;
        me[s]--; key -= T.z[0][s];
        if (t >= 0) {
          me[t]++; key += T.z[0][t];
          if (hit) {
            op[23 - t]--; op[24]++; key += T.z[1][24] - T.z[1][23 - t];
            if (t <= 5 && (rules & RULE_NO_HIT_AND_RUN)) np |= 1u << t;
          }
        }
        cur.src[depth] = (i8)s; cur.dst[depth] = (i8)(t >= 0 ? t : -1);
        rec(depth + 1, dbl ? s : 24, np, waste + w);
        me[s]++; if (t >= 0) { me[t]--; if (hit) { op[23 - t]++; op[24]--; } }
        key = k0;
      }
    }
    if (!any) record(depth, waste);
  }
  // Fills `out` with every distinct legal resulting position (mover still p[0]).
  void run(const Board& from, int d1, int d2, u32 r, MoveList* o) {
    b = from; rules = r; out = o; best = 0; minWaste = 999; key = 0; noSingles = false;
    homeAtStart = highest(b.p[0]) <= 5;
    clear();
    if (stamp == 0) { for (int i = 0; i < H; i++) hs[i] = 0; stamp = 1; }
    if (d1 == d2) {
      nd = 4; dbl = true; for (int i = 0; i < 4; i++) die[i] = d1;
      rec(0, 24, 0, 0);
    } else {
      nd = 2; dbl = false; int h = d1 > d2 ? d1 : d2, l = d1 + d2 - h;
      die[0] = h; die[1] = l; rec(0, 24, 0, 0);
      noSingles = best >= 1;          // only one die playable: it must be the higher one
      die[0] = l; die[1] = h; rec(0, 24, 0, 0);
    }
    out->used = best;
  }
};

// ---------------------------------------------------------------- features
static const int NF = 248;
struct Feat { int n; short i[96]; float v[96]; inline void add(int k, float x) { i[n] = (short)k; v[n++] = x; } };

static inline bool isContact(const Board& b) { return highest(b.p[0]) + highest(b.p[1]) > 23; }

static inline int blockMask(const i8* opp, int s) { // opposing points in the 12 pips ahead of my checker at s
  int m = 0;
  for (int d = 1; d <= 12; d++) { int t = s - d; if (t < 0) break; if (opp[23 - t] >= 2) m |= 1 << (d - 1); }
  return m;
}
static inline u64 shotRolls(const i8* a, const i8* v, int* nblots) { // rolls with which a hits a blot of v
  u64 r = 0; int nb = 0; int lo = a[24] ? 24 : 0;
  for (int j = 0; j < 24; j++) if (v[j] == 1) {
    int t = 23 - j; bool f = false;
    for (int s = 24; s > t && s >= lo; s--) if (a[s]) {
      int d = s - t;
      for (int w = 0; w < T.nWays[d]; w++) {
        const Tables::Way& y = T.ways[d][w]; if ((r | y.rolls) == r) { f = true; continue; }
        bool ok = true;
        if (y.n == 1 && d != 2 * y.via[0]) ok = v[23 - (s - y.via[0])] < 2;
        else for (int k = 0; k < y.n; k++) if (v[23 - (s - y.via[k])] >= 2) { ok = false; break; }
        if (ok) { r |= y.rolls; f = true; }
      }
    }
    nb += f;
  }
  *nblots = nb; return r;
}

static void features(const Board& b, Feat& f, bool contact) {
  f.n = 0; int pip[2];
  for (int s = 0; s < 2; s++) {
    const i8* p = b.p[s]; int base = s * 104, pc = 0, tot = 0;
    for (int i = 0; i < 24; i++) {
      int c = p[i]; if (!c) continue;
      pc += c * (i + 1); tot += c; int k = base + i * 4;
      if (c == 1) f.add(k, 1); else if (c == 2) f.add(k + 1, 1);
      else { f.add(k + 2, 1); if (c > 3) f.add(k + 3, (c - 3) * 0.5f); }
    }
    int bar = p[24]; pc += 25 * bar; tot += bar;
    if (bar) { f.add(base + 96, 1); if (bar > 1) f.add(base + 97, (bar - 1) * 0.5f); }
    int off = 15 - tot;
    if (off > 0) { f.add(base + 98, 1); f.add(base + 99, off * 0.2f);
      if (off > 5) f.add(base + 100, (off - 5) * 0.2f); if (off > 10) f.add(base + 101, (off - 10) * 0.2f); }
    f.add(base + 102, pc * 0.01f);
    pip[s] = pc;
  }
  f.add(103, (pip[0] - pip[1]) * 0.02f);
  if (!contact) return;
  for (int s = 0; s < 2; s++) {
    const i8* a = b.p[s]; const i8* v = b.p[1 - s]; int base = 208 + s * 20;
    int home = 0; for (int i = 0; i < 6; i++) home += a[i] >= 2;
    f.add(base + home, 1);                                   // 0..6 home points made
    int run = 0, pr = 0; for (int i = 0; i < 18; i++) { run = a[i] >= 2 ? run + 1 : 0; if (run > pr) pr = run; }
    if (pr >= 3) f.add(base + 7, (pr - 2) * 0.5f); if (pr >= 5) f.add(base + 8, pr - 4);
    int h1 = highest(a);
    if (h1 >= 0) {
      int e = T.escape[blockMask(v, h1)]; f.add(base + 9, e * (1 / 36.f)); f.add(base + 10, e * e * (1 / 1296.f));
      int h2 = h1 - 1; while (h2 >= 0 && !a[h2]) h2--;
      if (h2 >= 12) f.add(base + 11, T.escape[blockMask(v, h2)] * (1 / 36.f)); else f.add(base + 12, 1);
    }
    int nb; int sh = popc(shotRolls(a, v, &nb));
    if (sh) { f.add(base + 13, sh * (1 / 36.f)); f.add(base + 14, sh * sh * (1 / 1296.f)); f.add(base + 15, nb * 0.5f); }
    int hv = highest(v); int past = 0;                       // checkers still needing to get past the enemy
    for (int i = 24; i > 23 - hv && i >= 0; i--) past += a[i];
    f.add(base + 16, past * 0.1f);
    int sum = 0, cnt = 0; for (int i = 18; i < 25; i++) if (a[i]) { cnt += a[i]; sum += a[i] * T.escape[blockMask(v, i)]; }
    if (cnt) { f.add(base + 17, sum * (1 / 144.f)); f.add(base + 18, cnt * 0.25f); }
    int spare = 0; for (int i = 6; i < 18; i++) spare += a[i]; f.add(base + 19, spare * 0.1f); // timing
  }
}

// ---------------------------------------------------------------- network
// Outputs for the player on roll: P(win), P(win a gammon), P(lose a gammon).
struct Out { float w, wg, lg; inline float eq() const { return 2 * w - 1 + wg - lg; } };
static inline Out flip(const Out& o) { Out r; r.w = 1 - o.w; r.wg = o.lg; r.lg = o.wg; return r; }

static inline float fexp(float x) {
  if (x < -30) x = -30; if (x > 30) x = 30;
  float t = x * 1.44269504f; int i = (int)(t < 0 ? t - 1 : t); float f = t - i;
  float y = 1 + f * (0.69314718f + f * (0.24022651f + f * (0.05550411f + f * (0.00961813f + f * 0.00133336f))));
  union { float f; int i; } u; u.f = y; u.i += i << 23; return u.f;
}
static inline float sigm(float x) { return 1 / (1 + fexp(-x)); }

// H1 is the room reserved for first-layer units; a network may use fewer (its `width`).
template <int H1, int H2> struct Net {
  static const int NH1 = H1, NH2 = H2;
  alignas(64) float w1[NF][H1];
  alignas(64) float b1[H1];
  alignas(64) float w2[H2][H1];
  alignas(64) float b2[H2];
  alignas(64) float w3[4][H2];
  alignas(64) float b3[H2];                                 // first three used
  void forward(const Feat& f, float* __restrict h1, float* __restrict h2, float* z, int width) const {
    const int H = width & ~63;                              // always a multiple of 64, which lets the compiler vectorise
    for (int j = 0; j < H; j++) h1[j] = b1[j];
    int k = 0;
    for (; k + 6 <= f.n; k += 6) {                          // six rows at a time keeps the CPU's registers busy
      const float *__restrict a = w1[f.i[k]], *__restrict b = w1[f.i[k + 1]], *__restrict c = w1[f.i[k + 2]], *__restrict d = w1[f.i[k + 3]], *__restrict e = w1[f.i[k + 4]], *__restrict g = w1[f.i[k + 5]];
      const float *v = f.v + k; const float va = v[0], vb = v[1], vc = v[2], vd = v[3], ve = v[4], vg = v[5];
      for (int j = 0; j < H; j++) h1[j] += va * a[j] + vb * b[j] + vc * c[j] + vd * d[j] + ve * e[j] + vg * g[j];
    }
    for (; k < f.n; k++) { const float* __restrict w = w1[f.i[k]]; float v = f.v[k]; for (int j = 0; j < H; j++) h1[j] += v * w[j]; }
    for (int j = 0; j < H; j++) h1[j] = h1[j] > 0 ? h1[j] : 0;
    for (int i = 0; i < H2; i++) { const float* __restrict w = w2[i]; float s = 0; for (int j = 0; j < H; j++) s += w[j] * h1[j]; s += b2[i]; h2[i] = s > 0 ? s : 0; }
    for (int o = 0; o < 3; o++) { float s = b3[o]; for (int i = 0; i < H2; i++) s += w3[o][i] * h2[i]; z[o] = s; }
  }
};
static const int MAX_HIDDEN = 512, RACE_HIDDEN = 64;       // raise MAX_HIDDEN to try networks above 512 units
typedef Net<MAX_HIDDEN, 32> ContactNet;
typedef Net<RACE_HIDDEN, 32> RaceNet;
struct Brain { ContactNet c; RaceNet r; int width; };       // width = first-layer units used by c

// Network files hold only the units in use, so the file's size tells how wide the network is.
template <class N, class F> static void eachRow(N& n, int width, F f) {
  for (int i = 0; i < NF; i++) f(n.w1[i], width);
  f(n.b1, width);
  for (int i = 0; i < N::NH2; i++) f(n.w2[i], width);
  f(n.b2, N::NH2); for (int i = 0; i < 4; i++) f(n.w3[i], N::NH2); f(n.b3, N::NH2);
}
static inline int netFloats(int width) { return (NF + 1 + 32) * width + 6 * 32; }
static inline int fileFloats(int width) { return netFloats(width) + netFloats(RACE_HIDDEN); }
static bool unpack(Brain& B, const float* p, int floats) {
  int w = 0; for (int k = 64; k <= MAX_HIDDEN; k += 64) if (fileFloats(k) == floats) w = k;
  if (!w) return false;
  float* a = (float*)&B; for (int i = 0; i < (int)(sizeof(Brain) / 4); i++) a[i] = 0;
  auto get = [&](float* d, int n) { for (int i = 0; i < n; i++) d[i] = *p++; };
  eachRow(B.c, w, get); eachRow(B.r, RACE_HIDDEN, get); B.width = w; return true;
}
static void pack(Brain& B, float* p) {
  auto put = [&](float* d, int n) { for (int i = 0; i < n; i++) *p++ = d[i]; };
  eachRow(B.c, B.width, put); eachRow(B.r, RACE_HIDDEN, put);
}

static inline bool terminal(const Board& b, Out& o) {
  int me = onBoard(b.p[0]), op = onBoard(b.p[1]);
  if (op == 0) { o.w = 0; o.wg = 0; o.lg = me == 15 ? 1 : 0; return true; }
  if (me == 0) { o.w = 1; o.lg = 0; o.wg = op == 15 ? 1 : 0; return true; }
  return false;
}
static Out evalNet(const Brain& B, const Board& b) {
  Out o; if (terminal(b, o)) return o;
  Feat f; float z[3]; bool c = isContact(b); features(b, f, c);
  if (c) { alignas(64) float h1[MAX_HIDDEN], h2[32]; B.c.forward(f, h1, h2, z, B.width); }
  else   { alignas(64) float h1[RACE_HIDDEN], h2[32]; B.r.forward(f, h1, h2, z, RACE_HIDDEN); }
  o.w = sigm(z[0]); o.wg = sigm(z[1]); o.lg = sigm(z[2]);
  if (onBoard(b.p[1]) < 15) o.wg = 0; if (onBoard(b.p[0]) < 15) o.lg = 0;
  if (o.wg > o.w) o.wg = o.w; if (o.lg > 1 - o.w) o.lg = 1 - o.w;
  return o;
}

// ---------------------------------------------------------------- search
struct Searcher {
  const Brain* B; u32 rules; long evals;
  MoveList ml[5]; Gen gen;
  // best move by the network alone; returns index, value for the MOVER
  int pick(MoveList& L, Out* val) {
    int bi = 0; float be = -1e9f; Out bo; bo.w = bo.wg = bo.lg = 0;
    for (int i = 0; i < L.n; i++) {
      Board t = L.b[i]; swapSides(t); Out o = flip(evalNet(*B, t)); evals++;
      float e = o.eq(); if (e > be) { be = e; bi = i; bo = o; }
    }
    *val = bo; return bi;
  }
  // value for the player on roll, averaged over all 21 rolls, `ply` rolls deep
  Out eval(const Board& b, int ply, int lvl) {
    Out o; if (ply == 0) { evals++; return evalNet(*B, b); }
    if (terminal(b, o)) return o;
    float w = 0, wg = 0, lg = 0;
    for (int d1 = 1; d1 <= 6; d1++) for (int d2 = 1; d2 <= d1; d2++) {
      MoveList& L = ml[lvl]; gen.run(b, d1, d2, rules, &L); Out v; int k = pick(L, &v);
      if (ply > 1) { Board t = L.b[k]; swapSides(t); v = flip(eval(t, ply - 1, lvl + 1)); }
      float q = (d1 == d2 ? 1.f : 2.f) / 36.f; w += q * v.w; wg += q * v.wg; lg += q * v.lg;
    }
    o.w = w; o.wg = wg; o.lg = lg; return o;
  }
  // choose a move; ply 0 = network only, 1 = every reply, 2 = every reply and my next roll
  int choose(const Board& b, int d1, int d2, int ply, float* eqOut, Out* best, int width = 8, float window = 0.20f) {
    MoveList& L = ml[0]; gen.run(b, d1, d2, rules, &L);
    static_assert(MAX_MOVES > 0, "");
    int n = L.n; float e0[64]; int id[64]; int m = 0; Out bo;
    // keep the `cap` best by network value
    int cap = ply ? (width > 64 ? 64 : width) : 64;
    for (int i = 0; i < n; i++) {
      Board t = L.b[i]; swapSides(t); Out o = flip(evalNet(*B, t)); evals++; float e = o.eq();
      if (m == cap && e <= e0[m - 1]) continue;
      int k = m < cap ? m++ : m - 1;
      while (k > 0 && e0[k - 1] < e) { e0[k] = e0[k - 1]; id[k] = id[k - 1]; k--; }
      e0[k] = e; id[k] = i; if (k == 0) bo = o;
    }
    int bi = id[0]; float be = e0[0];
    if (ply > 0 && m > 1) {
      be = -1e9f; float top = e0[0]; int lim = m;
      for (int step = ply > 1 ? 1 : ply; ; step = ply) {      // 1-ply pass narrows the field for deeper ones
        be = -1e9f; float r[64]; int rid[64]; int c = 0;
        for (int k = 0; k < lim; k++) {
          if (e0[k] < top - window) continue;
          Board t = L.b[id[k]]; swapSides(t); Out o = flip(eval(t, step, 1)); float e = o.eq();
          int q = c++; while (q > 0 && r[q - 1] < e) { r[q] = r[q - 1]; rid[q] = rid[q - 1]; q--; }
          r[q] = e; rid[q] = id[k]; if (e > be) { be = e; bi = id[k]; bo = o; }
        }
        for (int k = 0; k < c; k++) { e0[k] = r[k]; id[k] = rid[k]; }
        if (step == ply || c == 1) { m = c; break; }
        top = e0[0]; lim = c < 5 ? c : 5; window *= 0.5f;
      }
    }
    if (eqOut) *eqOut = be; if (best) *best = bo;
    rankN = m; for (int k = 0; k < m; k++) { rankId[k] = id[k]; rankEq[k] = e0[k]; }
    return bi;
  }
  int rankN; int rankId[64]; float rankEq[64];
};

} // namespace bg

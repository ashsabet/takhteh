// train.cpp - teaches the network by self-play.
//   ./train td   <minutes> <threads> <out.bin> [in.bin]   temporal-difference self-play from scratch
//        --hidden N sets the first-layer size of a new network (default 512); `look` keeps the size of its input file
//   ./train look <minutes> <threads> <out.bin> <in.bin> [rate]   learn from one-roll look-ahead ("teacher") values
//   ./train match <games> <threads> <a.bin> <plyA> <b.bin> <plyB>
#include "engine.h"
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <random>
#include <string>
#include <thread>
#include <vector>
using namespace bg;
typedef std::chrono::steady_clock Clock;
static double secs(Clock::time_point a) { return std::chrono::duration<double>(Clock::now() - a).count(); }
struct Rng { u64 s; u32 next() { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return (u32)((s * 2685821657736338717ULL) >> 32); }
  int die() { return 1 + (int)(((u64)next() * 6) >> 32); } float uni() { return next() * (1.f / 4294967296.f); } int below(int n) { return (int)(((u64)next() * n) >> 32); } };

template <class N> static void initNet(N& n, Rng& r, int width) {
  float* p = (float*)&n; for (size_t i = 0; i < sizeof(N) / 4; i++) p[i] = 0;
  auto g = [&](float s) { return (r.uni() * 2 - 1) * s; };
  for (auto& row : n.w1) for (float& x : row) x = g(0.15f);
  for (auto& row : n.w2) for (float& x : row) x = g(std::sqrt(6.f / (width + N::NH2)));
  for (int o = 0; o < 3; o++) for (float& x : n.w3[o]) x = g(0.05f);
}
template <class N> struct Adam {
  N m, v; long t = 0; std::mutex mu;
  void step(N& w, N& g, float lr) {
    std::lock_guard<std::mutex> l(mu); t++;
    const float b1 = 0.9f, b2 = 0.999f; float c1 = 1 / (1 - std::pow(b1, (float)t)), c2 = 1 / (1 - std::pow(b2, (float)t));
    float *__restrict W = (float*)&w, *__restrict G = (float*)&g, *__restrict M = (float*)&m, *__restrict V = (float*)&v;
    for (size_t i = 0; i < sizeof(N) / 4; i++) {
      M[i] = b1 * M[i] + (1 - b1) * G[i]; V[i] = b2 * V[i] + (1 - b2) * G[i] * G[i];
      W[i] -= lr * c1 * M[i] / (std::sqrt(V[i] * c2) + 1e-7f); G[i] = 0;
    }
  }
};
// one training example: cross-entropy gradient, returns squared error of the win output
template <class N> static float backprop(const N& n, N& g, const Board& b, const Out& t, bool contact, float scale, int width) {
  const int A = width & ~63, C = N::NH2; Feat f; alignas(64) float h1[N::NH1], h2[C], d1[N::NH1], d2[C]; float z[3];
  features(b, f, contact); n.forward(f, h1, h2, z, width);
  float e[3] = { sigm(z[0]) - t.w, sigm(z[1]) - t.wg, sigm(z[2]) - t.lg }; float err = e[0] * e[0];
  if (onBoard(b.p[1]) < 15) e[1] = 0; if (onBoard(b.p[0]) < 15) e[2] = 0;
  for (int i = 0; i < C; i++) d2[i] = 0; for (int j = 0; j < A; j++) d1[j] = 0;
  for (int o = 0; o < 3; o++) { float s = e[o] * scale; g.b3[o] += s; for (int i = 0; i < C; i++) { g.w3[o][i] += s * h2[i]; d2[i] += s * n.w3[o][i]; } }
  for (int i = 0; i < C; i++) { if (h2[i] <= 0) continue; float s = d2[i]; g.b2[i] += s;
    float* __restrict gw = g.w2[i]; const float* __restrict w = n.w2[i]; for (int j = 0; j < A; j++) { gw[j] += s * h1[j]; d1[j] += s * w[j]; } }
  for (int j = 0; j < A; j++) { d1[j] = h1[j] > 0 ? d1[j] : 0; g.b1[j] += d1[j]; }
  for (int k = 0; k < f.n; k++) { float v = f.v[k]; float* __restrict gw = g.w1[f.i[k]]; for (int j = 0; j < A; j++) gw[j] += v * d1[j]; }
  return err;
}
static bool load(Brain& b, const char* fn) {
  FILE* f = fopen(fn, "rb"); if (!f) { printf("cannot open %s\n", fn); return false; }
  std::vector<float> v(fileFloats(MAX_HIDDEN) + 1); size_t n = fread(v.data(), 4, v.size(), f); fclose(f);
  if (!unpack(b, v.data(), (int)n)) { printf("%s is not a network this program can read (up to %d hidden units)\n", fn, MAX_HIDDEN); return false; }
  return true;
}
static void save(Brain& b, const char* fn) {
  std::vector<float> v(fileFloats(b.width)); pack(b, v.data());
  std::string t = std::string(fn) + ".tmp"; FILE* f = fopen(t.c_str(), "wb"); bool ok = f && fwrite(v.data(), 4, v.size(), f) == v.size(); if (f) ok = !fclose(f) && ok;
  if (!ok || rename(t.c_str(), fn)) { printf("could not write %s\n", fn); exit(1); }
}

struct Trainer {
  Brain net, teacher, avg; Adam<ContactNet> ac; Adam<RaceNet> ar; std::mutex mu, smu;
  std::atomic<long> games{0}, samples{0}; std::atomic<double> err{0}; Clock::time_point t0; double total; std::atomic<float> lr{1e-3f};
};
static void addErr(std::atomic<double>& a, double x) { double o = a.load(); while (!a.compare_exchange_weak(o, o + x)); }

// A start position; sometimes a few random moves first so the network sees unusual structures too.
static void opening(Searcher& S, Rng& r, Board& b) {
  startBoard(b);
  if (r.uni() < 0.25f) { int k = 1 + r.below(r.uni() < 0.3f ? 20 : 6);
    for (int i = 0; i < k; i++) { S.gen.run(b, r.die(), r.die(), S.rules, &S.ml[0]); b = S.ml[0].b[r.below(S.ml[0].n)]; swapSides(b); Out o; if (terminal(b, o)) { startBoard(b); break; } } }
}
static void tdWorker(Trainer& T_, int id) {
  auto S = std::make_unique<Searcher>(); memset(&S->gen, 0, sizeof S->gen); S->B = &T_.net; S->rules = RULES_PERSIAN;
  auto g = std::make_unique<Brain>(); memset(g.get(), 0, sizeof(Brain));
  Rng r{0x1234567ULL * (id + 1) + (u64)std::random_device{}()}; std::vector<Board> H; std::vector<Out> V; const float lam = 0.6f;
  while (secs(T_.t0) < T_.total) {
    Board b; opening(*S, r, b); H.clear(); V.clear(); Out end;
    for (;;) {
      if (terminal(b, end)) break;
      H.push_back(b); V.push_back(evalNet(T_.net, b));
      S->gen.run(b, r.die(), r.die(), S->rules, &S->ml[0]); Out v; int k = S->pick(S->ml[0], &v);
      b = S->ml[0].b[k]; swapSides(b); if (H.size() > 600) break;
    }
    if (H.size() > 600) continue;
    Out G = end; int nc = 0, nr = 0; double e = 0; float sc = 1.f / 32;
    for (int i = (int)H.size() - 1; i >= 0; i--) {
      Out nx = i + 1 < (int)H.size() ? V[i + 1] : end; Out t; t.w = lam * G.w + (1 - lam) * nx.w; t.wg = lam * G.wg + (1 - lam) * nx.wg; t.lg = lam * G.lg + (1 - lam) * nx.lg;
      G = flip(t); bool c = isContact(H[i]);
      if (c) { e += backprop(T_.net.c, g->c, H[i], G, true, sc, T_.net.width); nc++; } else { backprop(T_.net.r, g->r, H[i], G, false, sc, RACE_HIDDEN); nr++; }
    }
    float lr = T_.lr; if (nc) T_.ac.step(T_.net.c, g->c, lr); if (nr) T_.ar.step(T_.net.r, g->r, lr);
    T_.games++; T_.samples += nc; addErr(T_.err, e);
  }
}
struct Sample { Board b; Out t; };
static void lookWorker(Trainer& T_, int id) {
  auto S = std::make_unique<Searcher>(); memset(&S->gen, 0, sizeof S->gen); S->rules = RULES_PERSIAN;
  auto g = std::make_unique<Brain>(); memset(g.get(), 0, sizeof(Brain)); auto mine = std::make_unique<Brain>(); long ver = -1;
  Rng r{0x7654321ULL * (id + 1) + (u64)std::random_device{}()}; const int CAP = 1 << 19; std::vector<Sample> buf[2]; size_t pos[2] = {0, 0}; double lastT = -1e9; (void)ver;
  int cnt[2] = {0, 0};
  while (secs(T_.t0) < T_.total) {
    if (secs(T_.t0) - lastT > 60) { std::lock_guard<std::mutex> l(T_.mu); *mine = T_.teacher; lastT = secs(T_.t0); S->B = mine.get(); }
    Board b; opening(*S, r, b); Out end; int n = 0; float noise = r.uni() < 0.5f ? 0.f : 0.06f;
    while (!terminal(b, end) && n++ < 400) {
      bool c = isContact(b); int q = c ? 0 : 1;
      if (c || r.uni() < 0.35f) { Sample s; s.b = b; s.t = S->eval(b, 1, 1); if (buf[q].size() < (size_t)CAP) buf[q].push_back(s); else { buf[q][pos[q]] = s; pos[q] = (pos[q] + 1) % CAP; } cnt[q]++; T_.samples++;
        while (cnt[q] >= 16) { cnt[q] -= 16; if (buf[q].size() < 2000) break; float lr = T_.lr; double e = 0;
          for (int k = 0; k < 64; k++) { const Sample& x = buf[q][r.below((int)buf[q].size())]; if (c) e += backprop(T_.net.c, g->c, x.b, x.t, true, 1 / 64.f, T_.net.width); else backprop(T_.net.r, g->r, x.b, x.t, false, 1 / 64.f, RACE_HIDDEN); }
          if (c) { T_.ac.step(T_.net.c, g->c, lr); addErr(T_.err, e / 4); } else T_.ar.step(T_.net.r, g->r, lr);
        } }
      S->gen.run(b, r.die(), r.die(), S->rules, &S->ml[0]); MoveList& L = S->ml[0]; int bi = 0; float be = -1e9f;
      for (int i = 0; i < L.n; i++) { Board t = L.b[i]; swapSides(t); float e = -evalNet(*mine, t).eq() + (noise > 0 ? noise * (r.uni() - r.uni()) : 0); if (e > be) { be = e; bi = i; } }
      b = L.b[bi]; swapSides(b);
    }
    T_.games++;
  }
}
// Average points per game for A, each roll sequence played twice with sides reversed.
static void match(const Brain& A, int pa, const Brain& B, int pb, long games, int threads, double& mean, double& se, u32 rules) {
  std::atomic<long> left{games / 2}; std::mutex mu; double s = 0, s2 = 0; long n = 0; std::vector<std::thread> th;
  for (int i = 0; i < threads; i++) th.emplace_back([&, i] {
    auto X = std::make_unique<Searcher>(), Y = std::make_unique<Searcher>(); memset(&X->gen, 0, sizeof X->gen); memset(&Y->gen, 0, sizeof Y->gen);
    X->B = &A; Y->B = &B; X->rules = Y->rules = rules; Rng r{(u64)(i + 1) * 0xABCDEF1234567ULL};
    while (left-- > 0) { u64 seed = ((u64)r.next() << 32) | r.next() | 1; double sum = 0;
      for (int side = 0; side < 2; side++) { Rng q{seed}; Board b; startBoard(b); int turn = side; Out o;
        while (!terminal(b, o)) { int d1 = q.die(), d2 = q.die(); Searcher& S = turn ? *Y : *X; int k = S.choose(b, d1, d2, turn ? pb : pa, nullptr, nullptr); b = S.ml[0].b[k]; swapSides(b); turn ^= 1; }
        double v = -(1.0 + o.lg); sum += turn ? -v : v; }
      sum /= 2; std::lock_guard<std::mutex> l(mu); s += sum; s2 += sum * sum; n++; } });
  for (auto& t : th) t.join(); mean = s / n; se = std::sqrt((s2 / n - mean * mean) / n);
}
int main(int argc, char** argv) {
  initTables(); setvbuf(stdout, 0, _IOLBF, 0); int hidden = MAX_HIDDEN;
  for (int i = 1; i + 1 < argc; i++) if (!strcmp(argv[i], "--hidden")) { hidden = atoi(argv[i + 1]); for (int k = i; k + 2 <= argc; k++) argv[k] = argv[k + 2 > argc ? argc : k + 2]; argc -= 2; break; }
  if (hidden < 64 || hidden > MAX_HIDDEN || hidden % 64) { printf("--hidden must be a multiple of 64, up to %d\n", MAX_HIDDEN); return 1; }
  if (argc < 5) { puts("usage: see top of train.cpp"); return 1; }
  std::string mode = argv[1];
  if (mode == "match") { auto a = std::make_unique<Brain>(), b = std::make_unique<Brain>(); if (!load(*a, argv[4]) || !load(*b, argv[6])) return 1; double m, s; auto t = Clock::now(); match(*a, atoi(argv[5]), *b, atoi(argv[7]), atol(argv[2]), atoi(argv[3]), m, s, RULES_PERSIAN); printf("%s ply%s vs %s ply%s: %+.4f +- %.4f points/game (%.0fs)\n", argv[4], argv[5], argv[6], argv[7], m, s, secs(t)); return 0; }
  auto T_ = std::make_unique<Trainer>(); T_->total = atof(argv[2]) * 60; int th = atoi(argv[3]); const char* out = argv[4]; bool look = mode == "look";
  memset(&T_->ac.m, 0, sizeof T_->ac.m); memset(&T_->ac.v, 0, sizeof T_->ac.v); memset(&T_->ar.m, 0, sizeof T_->ar.m); memset(&T_->ar.v, 0, sizeof T_->ar.v);
  Rng r{42}; if (argc > 5) { if (!load(T_->net, argv[5])) return 1; } else { T_->net.width = hidden; initNet(T_->net.c, r, hidden); initNet(T_->net.r, r, RACE_HIDDEN); }
  printf("network: %d hidden units, %d threads\n", T_->net.width, th);
  T_->teacher = T_->net; T_->avg = T_->net; T_->t0 = Clock::now(); float hi = look ? 6e-4f : 1e-3f, lo = look ? 2e-5f : 1e-4f; if (argc > 6) hi = atof(argv[6]); T_->lr = hi;
  std::vector<std::thread> v; for (int i = 0; i < th; i++) v.emplace_back(look ? lookWorker : tdWorker, std::ref(*T_), i);
  double last = 0; long ls = 0; auto ref = std::make_unique<Brain>(T_->net);
  while (secs(T_->t0) < T_->total) {
    std::this_thread::sleep_for(std::chrono::milliseconds(250)); double t = secs(T_->t0); T_->lr = hi * (float)std::pow(lo / hi, t / T_->total);
    { float *A = (float*)&T_->avg, *W = (float*)&T_->net; for (size_t i = 0; i < (sizeof(ContactNet) + sizeof(RaceNet)) / 4; i++) A[i] += 0.02f * (W[i] - A[i]); } // smoothed weights
    if (t - last >= 60) { last = t; { std::lock_guard<std::mutex> l(T_->mu); T_->teacher = T_->avg; } save(T_->avg, out); long s = T_->samples; double e = T_->err.exchange(0);
      printf("%5.1f min  games %ld  positions %ld  rms win error %.4f  lr %.1e\n", t / 60, T_->games.load(), s, std::sqrt(e / (s - ls + 1)), T_->lr.load()); ls = s; }
  }
  for (auto& t : v) t.join(); save(T_->avg, out); printf("done: %ld games, %ld positions\n", T_->games.load(), T_->samples.load());
}

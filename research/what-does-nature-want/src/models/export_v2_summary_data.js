/*
 * Exports verified 10-seed Monte Carlo ensemble trajectories and factorial regime data
 * for the Paper 1 v2 Summary Figures (fig02-v2-summary.html).
 *
 * Scenarios:
 *   1. Ensemble Warming Trajectories (L = 0.86 -> 1.14, w = 6.2C, 10 seeds):
 *      Nested species subsets: N = 2 (Sp. 4, 8), N = 5 (Sp. 2, 4, 6, 8, 10), N = 12 (Sp. 1..12).
 *      Computes per-timestep median, min, and max envelopes for T_s, LE, cover, H'.
 *   2. Factorial Regime A: Niche Half-Width w in [3.2, 4.6, 5.5, 6.2, 7.5, 9.0] x N in [2, 5, 12]
 *   3. Factorial Regime B: Functional Similarity Span in [16, 12, 8, 4, 0] around 30C (w = 6.2C)
 *   4. Canonical 12-species metabolic niche profiles (for Chart B schematic).
 */
"use strict";

load("01_WhatNatureWants/src/models/daisyworld_et_spatial.js");
const M = DaisyworldSpatialV2;

const SEEDS = [11, 23, 37, 42, 59, 71, 83, 97, 101, 127];
const WARM_OPTS = { l_start: 0.86, l_end: 1.14, steps: 300, ramp_start: 60, record_grids: false };

function median(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}
function r3(v) { return Math.round(v * 1000) / 1000; }
function r2(v) { return Math.round(v * 100) / 100; }

// 1. 10-seed time-series envelopes (sampled every 5 steps => 61 points, crisp & lightweight)
const envelopes = {};
const summaryStats = {};

for (const n of [2, 5, 12]) {
  const seedRuns = SEEDS.map((seed) =>
    M.runSpatialSimulation({ n_species: n }, Object.assign({ seed }, WARM_OPTS)).rows
  );
  const pts = [];
  for (let s = 0; s <= 300; s += 5) {
    const t = seedRuns[0][s].time;
    const lum = seedRuns[0][s].luminosity;
    const tBare = seedRuns[0][s].t_bare_c;
    const grab = (k) => seedRuns.map((rows) => rows[s][k]);
    const stats = (k) => {
      const a = grab(k);
      return [r2(Math.min(...a)), r2(median(a)), r2(Math.max(...a))];
    };
    pts.push({
      t,
      L: r3(lum),
      t_bare: r2(tBare),
      t_s: stats("t_surface_c"),
      le: stats("le_flux"),
      cov: stats("total_abundance"),
      h: stats("shannon_h"),
    });
  }
  envelopes["n" + n] = pts;

  // Ensemble summary KPIs over post-ramp window (step >= 60)
  let dieoffs = 0, dips50 = 0;
  const endCovs = [], minCovs = [], meanLes = [], meanDts = [], endTs = [];
  for (const rows of seedRuns) {
    const post = rows.slice(60);
    const mc = Math.min(...post.map((r) => r.total_abundance));
    const ec = rows[rows.length - 1].total_abundance;
    if (ec < 0.15) dieoffs++;
    if (mc < 0.50) dips50++;
    minCovs.push(mc);
    endCovs.push(ec);
    endTs.push(rows[rows.length - 1].t_surface_c);
    meanLes.push(post.reduce((a, r) => a + r.le_flux, 0) / post.length);
    meanDts.push(post.reduce((a, r) => a + r.delta_t_c, 0) / post.length);
  }
  const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  summaryStats["n" + n] = {
    n,
    seeds: SEEDS.length,
    dieoff_pct: Math.round((100 * dieoffs) / SEEDS.length),
    dip50_pct: Math.round((100 * dips50) / SEEDS.length),
    min_cov: r3(avg(minCovs)),
    end_cov: r3(avg(endCovs)),
    end_t_c: r2(avg(endTs)),
    mean_dt_c: r2(avg(meanDts)),
    mean_le: r2(avg(meanLes)),
  };
}

// 2. Factorial A: Niche Half-Width w x N (6 seeds for crisp fast sweep)
const FAC_SEEDS = [11, 23, 37, 42, 59, 71];
const widthRegimes = [];
for (const w of [3.2, 4.6, 5.5, 6.2, 7.5, 9.0]) {
  for (const n of [2, 5, 12]) {
    let die = 0, dip = 0, sumMin = 0, sumEnd = 0, sumDt = 0, sumLe = 0;
    for (const seed of FAC_SEEDS) {
      const rows = M.runSpatialSimulation(
        { n_species: n, niche_half_width_c: w },
        Object.assign({ seed }, WARM_OPTS)
      ).rows;
      const post = rows.slice(60);
      const mc = Math.min(...post.map((r) => r.total_abundance));
      const ec = rows[rows.length - 1].total_abundance;
      if (ec < 0.15) die++;
      if (mc < 0.50) dip++;
      sumMin += mc;
      sumEnd += ec;
      sumDt += post.reduce((a, r) => a + r.delta_t_c, 0) / post.length;
      sumLe += post.reduce((a, r) => a + r.le_flux, 0) / post.length;
    }
    const K = FAC_SEEDS.length;
    widthRegimes.push({
      w, n,
      min_cov: r3(sumMin / K),
      end_cov: r3(sumEnd / K),
      dieoff_pct: Math.round((100 * die) / K),
      dip50_pct: Math.round((100 * dip) / K),
      mean_dt_c: r2(sumDt / K),
      mean_le: r2(sumLe / K),
    });
  }
}

// 3. Factorial B: Functional Similarity Span (compressing pool around 30C -> 38C warm-anchored vs centered)
// Keep centered at 30C (cool=30-span/2, warm=30+span/2) at w=6.2C so span=16 is identical to baseline!
const spanRegimes = [];
for (const span of [16, 12, 8, 4, 0]) {
  const frac = span / 16.0;
  const cool = 30.0 - span / 2.0;
  const warm = 30.0 + span / 2.0;
  const etCool = 0.62 + 0.20 * frac;
  const etWarm = 0.62 - 0.20 * frac;
  const albCool = 0.195 - 0.055 * frac;
  const albWarm = 0.195 + 0.055 * frac;
  for (const n of [2, 5, 12]) {
    let die = 0, sumEnd = 0, sumDt = 0, sumLe = 0, sumH = 0;
    for (const seed of FAC_SEEDS) {
      const rows = M.runSpatialSimulation(
        {
          n_species: n,
          niche_half_width_c: 6.2,
          t_niche_cool_c: cool,
          t_niche_warm_c: warm,
          et_cool: etCool,
          et_warm: etWarm,
          albedo_cool: albCool,
          albedo_warm: albWarm,
        },
        Object.assign({ seed }, WARM_OPTS)
      ).rows;
      const post = rows.slice(60);
      const ec = rows[rows.length - 1].total_abundance;
      if (ec < 0.15) die++;
      sumEnd += ec;
      sumDt += post.reduce((a, r) => a + r.delta_t_c, 0) / post.length;
      sumLe += post.reduce((a, r) => a + r.le_flux, 0) / post.length;
      sumH += post.reduce((a, r) => a + r.shannon_h, 0) / post.length;
    }
    const K = FAC_SEEDS.length;
    spanRegimes.push({
      span, n,
      end_cov: r3(sumEnd / K),
      dieoff_pct: Math.round((100 * die) / K),
      mean_dt_c: r2(sumDt / K),
      mean_le: r2(sumLe / K),
      mean_h: r2(sumH / K),
    });
  }
}

const payload = {
  meta: {
    seeds: SEEDS,
    warming_l: [0.86, 1.14],
    bare_t_c: [33.9, 44.4],
    niche_half_width_c: 6.2,
    subsets: { n2: [4, 8], n5: [2, 4, 6, 8, 10], n12: [1,2,3,4,5,6,7,8,9,10,11,12] },
  },
  species_pool: M.buildSpeciesPool(M.DEFAULT_PARAMS),
  summary_stats: summaryStats,
  envelopes: envelopes,
  width_regimes: widthRegimes,
  span_regimes: spanRegimes,
};

print("PAYLOAD_BEGIN");
print(JSON.stringify(payload));
print("PAYLOAD_END");

/*
 * Factorial Buffering Experiment — Spatial Daisyworld v2
 * Tests whether biodiversity buffers against collapse via:
 *   1. Species richness N (2, 5, 12) across 8 random seeds (statistical ensemble)
 *   2. Experiment A — Niche overlap / width (w = 3.2, 4.6, 6.5, 9.0 deg C)
 *   3. Experiment B — Functional similarity / niche clustering around 30C
 *      (span = 16C [distinct], 8C [moderate], 3C [similar], 0C [clones])
 *
 * Run via:
 *   /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc \
 *     01_WhatNatureWants/src/models/experiment_niche_buffering.js
 */
"use strict";

load("01_WhatNatureWants/src/models/daisyworld_et_spatial.js");
const M = DaisyworldSpatialV2;

const SEEDS = [11, 23, 37, 42, 59, 71, 83, 97];
const N_LIST = [2, 5, 12];

function summarizeEnsemble(label, paramOverrides, simOpts) {
  const minCovs = [], meanCovs = [], endCovs = [];
  const meanTs = [], meanDts = [], meanLes = [], meanFbs = [], meanHs = [], lCollapses = [];
  let nDip50 = 0, nCrash20 = 0;

  for (const seed of SEEDS) {
    const res = M.runSpatialSimulation(
      paramOverrides,
      Object.assign({ seed: seed, record_grids: false }, simOpts)
    );
    const rows = res.rows;
    // Evaluate post-establishment window (step >= 60, t >= 120)
    const post = rows.slice(60);
    let minC = 1.0, sumC = 0, sumT = 0, sumDt = 0, sumLe = 0, sumFb = 0, sumH = 0;
    let lCol = simOpts.l_end || simOpts.l_start;
    let collapsed = false;

    for (const r of post) {
      if (r.total_abundance < minC) minC = r.total_abundance;
      if (!collapsed && r.total_abundance < 0.25) {
        collapsed = true;
        lCol = r.luminosity;
      }
      sumC += r.total_abundance;
      sumT += r.t_surface_c;
      sumDt += r.delta_t_c;
      sumLe += r.le_flux;
      sumFb += r.f_bio;
      sumH += r.shannon_h;
    }
    const k = post.length;
    minCovs.push(minC);
    meanCovs.push(sumC / k);
    endCovs.push(rows[rows.length - 1].total_abundance);
    meanTs.push(sumT / k);
    meanDts.push(sumDt / k);
    meanLes.push(sumLe / k);
    meanFbs.push(sumFb / k);
    meanHs.push(sumH / k);
    lCollapses.push(lCol);
    if (minC < 0.50) nDip50++;
    if (minC < 0.20) nCrash20++;
  }

  const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const std = (a) => {
    const m = avg(a);
    return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / a.length);
  };

  return {
    label,
    n_seeds: SEEDS.length,
    mean_cov: avg(meanCovs),
    min_cov_mean: avg(minCovs),
    min_cov_std: std(minCovs),
    end_cov_mean: avg(endCovs),
    dip_below_50_pct: (nDip50 / SEEDS.length) * 100,
    crash_below_20_pct: (nCrash20 / SEEDS.length) * 100,
    mean_t_c: avg(meanTs),
    mean_dt_c: avg(meanDts),
    mean_le: avg(meanLes),
    mean_fbio: avg(meanFbs),
    mean_h: avg(meanHs),
    l_collapse_mean: avg(lCollapses),
  };
}

function fmtRow(r) {
  return (
    r.label.padEnd(28) +
    " | cov=" + r.mean_cov.toFixed(2) +
    " (min " + r.min_cov_mean.toFixed(2) + "±" + r.min_cov_std.toFixed(2) + ")" +
    " | dip<50%=" + String(Math.round(r.dip_below_50_pct)).padStart(3) + "%" +
    " | crash<20%=" + String(Math.round(r.crash_below_20_pct)).padStart(3) + "%" +
    " | dT=" + (r.mean_dt_c >= 0 ? "+" : "") + r.mean_dt_c.toFixed(1).padStart(5) + "C" +
    " | LE=" + r.mean_le.toFixed(0).padStart(3) +
    " | H'=" + r.mean_h.toFixed(2)
  );
}

const warmingOpts = { l_start: 0.88, l_end: 1.18, steps: 300, ramp_start: 60 };
const steadyOpts  = { l_start: 1.00, l_end: null, steps: 300, ramp_start: 60 };

const allResults = { expA_niche_width: [], expB_niche_similarity: [], expC_steady_width: [] };

print("=== EXP A: Warming Ramp (L=0.88->1.18, 8 seeds) x Niche Half-Width w (Overlap) ===");
for (const w of [3.2, 4.6, 6.5, 9.0]) {
  for (const n of N_LIST) {
    const r = summarizeEnsemble(
      "w=" + w.toFixed(1) + "C, N=" + String(n).padStart(2),
      { n_species: n, niche_half_width_c: w },
      warmingOpts
    );
    r.w = w; r.n = n;
    allResults.expA_niche_width.push(r);
    print(fmtRow(r));
  }
  print("---");
}

print("\n=== EXP B: Warming Ramp (L=0.88->1.18, 8 seeds) x Functional Similarity (Niche Span around 30C, w=4.6C) ===");
for (const span of [16.0, 8.0, 3.0, 0.0]) {
  const cool = 30.0 - span / 2.0;
  const warm = 30.0 + span / 2.0;
  // Also compress ET & albedo traits proportionally with span so similar-niche species are functionally similar
  const frac = span / 16.0;
  const etMid = 0.62, albMid = 0.195;
  const etCool = etMid + 0.20 * frac, etWarm = etMid - 0.20 * frac;
  const albCool = albMid - 0.055 * frac, albWarm = albMid + 0.055 * frac;
  for (const n of N_LIST) {
    const r = summarizeEnsemble(
      "span=" + String(span).padStart(4) + "C, N=" + String(n).padStart(2),
      {
        n_species: n,
        t_niche_cool_c: cool,
        t_niche_warm_c: warm,
        niche_half_width_c: 4.6,
        et_cool: etCool,
        et_warm: etWarm,
        albedo_cool: albCool,
        albedo_warm: albWarm,
      },
      warmingOpts
    );
    r.span = span; r.n = n;
    allResults.expB_niche_similarity.push(r);
    print(fmtRow(r));
  }
  print("---");
}

print("\n=== EXP C: Steady L=1.00 (T_bare=39.2C, 8 seeds) x Niche Half-Width w ===");
for (const w of [3.2, 4.6, 6.5, 9.0]) {
  for (const n of N_LIST) {
    const r = summarizeEnsemble(
      "steady w=" + w.toFixed(1) + "C, N=" + String(n).padStart(2),
      { n_species: n, niche_half_width_c: w },
      steadyOpts
    );
    r.w = w; r.n = n;
    allResults.expC_steady_width.push(r);
    print(fmtRow(r));
  }
  print("---");
}

print("\nJSON_SUMMARY_BEGIN");
print(JSON.stringify(allResults));
print("JSON_SUMMARY_END");

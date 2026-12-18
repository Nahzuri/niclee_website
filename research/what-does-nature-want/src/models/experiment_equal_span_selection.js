/*
 * Equal-Span & Direct Selection Experiment — Spatial Daisyworld v2
 * Answers Nic's question:
 *   "What happens if no matter how many species niches we add, they still span
 *    the same temperature range of adaptation? Does the system still select for
 *    biodiversity even if niches could be covered by 2 species?"
 *
 * Tests 4 crisp experiments (8 seeds each, Warming L = 0.86 -> 1.14 & Steady L = 0.94):
 *   EXP 1 (Equal Outer Band [16..44C], Fixed Width w=6.2C, Same Endpoints 22C & 38C):
 *     N = 2 [22C, 38C] vs N = 5 [22,26,30,34,38C] vs N = 12 [22..38C].
 *     Every community spans the EXACT same outer bounds [15.8..44.2C], differing only in interior fill.
 *
 *   EXP 2 (Equal Outer Band [16..44C], Proportional Width w_N, ZERO Generalist Cost):
 *     N = 2 broad generalists (optima 25C, 35C; w = 9.0C => [16..44C])
 *     N = 5 mid-width         (optima 22.2..37.8C; w = 6.2C => [16..44C])
 *     N = 12 specialists      (optima 20.5..39.5C; w = 4.5C => [16..44C])
 *     All have identical peak r_max and lambda_ET (no generalist penalty).
 *
 *   EXP 3 (Equal Outer Band [16..44C], Proportional Width w_N, WITH Levins Generalist-Specialist Tradeoff):
 *     Broader thermal tolerance w carries a modest metabolic/ET efficiency penalty:
 *       factor(w) = (w_ref / w)^alpha, with alpha = 0.25 (gentle) and 0.50 (classic constant-area-like).
 *
 *   EXP 4 (DIRECT HEAD-TO-HEAD SELECTION ON THE SAME 56x56m GRID):
 *     Seed 2 broad generalists (25C, 35C; w=9.0C) AND 12 specialists (22..38C; w=6.2C or 4.5C)
 *     TOGETHER on the same grid (equal initial 1% cover for generalist guild vs 1% for specialist guild).
 *     Measure final generalist vs specialist share across tradeoff strength alpha in [0.0, 0.15, 0.30, 0.50]
 *     under BOTH Steady (L=0.94) and Warming (L=0.86->1.14)!
 */
"use strict";

load("01_WhatNatureWants/src/models/daisyworld_et_spatial.js");
const M = DaisyworldSpatialV2;

const SEEDS = [11, 23, 37, 42, 59, 71, 83, 97];
const BASE_P = M.DEFAULT_PARAMS;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a) >>> 0;
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296.0;
  };
}

// Generic spatial runner accepting any explicit species trait list (supports mixed generalists + specialists!)
function runCustomSpecies(spList, opts) {
  const cfg = Object.assign({ l_start: 0.86, l_end: 1.14, steps: 300, ramp_start: 60, seed: 42 }, opts);
  const p = BASE_P;
  const side = p.grid_side, MM = side * side, nSp = spList.length;
  const rng = mulberry32(cfg.seed + nSp * 131);

  const rad = Math.max(1, Math.ceil(3.0 * p.diffusion_sigma_m));
  const kern = new Float64Array(rad * 2 + 1);
  let ks = 0;
  for (let i = 0; i < kern.length; i++) {
    const d = i - rad;
    kern[i] = Math.exp(-(d * d) / (2.0 * p.diffusion_sigma_m * p.diffusion_sigma_m));
    ks += kern[i];
  }
  for (let i = 0; i < kern.length; i++) kern[i] /= ks;

  function diffuse(field, tmp, out) {
    const kLen = kern.length, maxC = side - 1;
    for (let y = 0; y < side; y++) {
      const ro = y * side;
      for (let x = 0; x < side; x++) {
        let a = 0;
        for (let k = 0; k < kLen; k++) {
          let xx = x + k - rad;
          if (xx < 0) xx = 0; else if (xx > maxC) xx = maxC;
          a += field[ro + xx] * kern[k];
        }
        tmp[ro + x] = a;
      }
    }
    for (let y = 0; y < side; y++) {
      const ro = y * side;
      for (let x = 0; x < side; x++) {
        let a = 0;
        for (let k = 0; k < kLen; k++) {
          let yy = y + k - rad;
          if (yy < 0) yy = 0; else if (yy > maxC) yy = maxC;
          a += tmp[yy * side + x] * kern[k];
        }
        out[ro + x] = a;
      }
    }
  }

  const tAir0 = p.t_air_base_c + p.t_air_slope_c * (cfg.l_start - 1.0);
  const tBare0 = tAir0 + (p.solar_constant * cfg.l_start * (1.0 - p.bare_albedo)) / p.h_eff;
  let occ = new Uint8Array(MM).fill(255), nxt = new Uint8Array(MM);
  const temp = new Float64Array(MM).fill(tBare0);
  const tRad = new Float64Array(MM), tmp = new Float64Array(MM), tDiff = new Float64Array(MM);

  // Equal initial seeding (if groups exist, seed each group equally; otherwise uniform)
  const hasGroups = spList.some((s) => s.group !== undefined);
  if (hasGroups) {
    const g0 = spList.map((s, i) => (s.group === 0 ? i : -1)).filter((i) => i >= 0);
    const g1 = spList.map((s, i) => (s.group === 1 ? i : -1)).filter((i) => i >= 0);
    for (let i = 0; i < MM; i++) {
      const u = rng();
      if (u < 0.015) occ[i] = g0[Math.floor(rng() * g0.length)];
      else if (u < 0.030) occ[i] = g1[Math.floor(rng() * g1.length)];
    }
  } else {
    for (let i = 0; i < MM; i++) if (rng() < 0.02) occ[i] = Math.floor(rng() * nSp);
  }

  const nbDx = [-1, 0, 1, -1, 1, -1, 0, 1], nbDy = [-1, -1, -1, 0, 0, 1, 1, 1];
  const counts = new Int32Array(nSp), weights = new Float64Array(nSp);
  const rows = [];

  for (let step = 0; step <= cfg.steps; step++) {
    const lum = (cfg.l_end === null || step <= cfg.ramp_start)
      ? cfg.l_start
      : cfg.l_start + (cfg.l_end - cfg.l_start) * Math.min(1.0, (step - cfg.ramp_start) / (cfg.steps - cfg.ramp_start));
    const sL = p.solar_constant * lum;
    const tAir = p.t_air_base_c + p.t_air_slope_c * (lum - 1.0);
    const fBare = sL * (1.0 - p.bare_albedo);
    const tBare = tAir + fBare / p.h_eff;

    counts.fill(0);
    let fb = 0, leS = 0, wm = 0;
    for (let i = 0; i < MM; i++) {
      const id = occ[i], tl = temp[i];
      let fa = fBare, le = 0;
      if (id !== 255) {
        const sp = spList[id];
        counts[id]++;
        fa = sL * (1.0 - sp.albedo);
        const d = tl - sp.t_opt_c;
        const b = Math.max(0.0, 1.0 - sp.k_temp * d * d);
        le = sp.lambda_et * b * fa;
        fb += fa; leS += le; wm += sp.r_max * b * fa;
      }
      tRad[i] = tAir + (fa - le) / p.h_eff;
    }
    diffuse(tRad, tmp, tDiff);
    let sumT = 0;
    for (let i = 0; i < MM; i++) {
      temp[i] = (1.0 - p.thermal_relaxation) * temp[i] + p.thermal_relaxation * tDiff[i];
      sumT += temp[i];
    }
    const meanT = sumT / MM;
    let liv = 0, g0Cov = 0, g1Cov = 0;
    for (let s = 0; s < nSp; s++) {
      liv += counts[s];
      if (spList[s].group === 0) g0Cov += counts[s];
      if (spList[s].group === 1) g1Cov += counts[s];
    }
    let h = 0;
    if (liv > 0) for (let s = 0; s < nSp; s++) if (counts[s] > 0) { const pr = counts[s] / liv; h -= pr * Math.log(pr); }

    rows.push({
      step, lum, t_s: meanT, t_bare: tBare, dt: meanT - tBare,
      fb: fb / MM, le: leS / MM, wm: wm / MM, cov: liv / MM, h,
      g0_frac: liv > 0 ? g0Cov / liv : 0,
      g1_frac: liv > 0 ? g1Cov / liv : 0,
    });

    if (step === cfg.steps) break;

    nxt.set(occ);
    // Equal per-group or per-species seed rain so neither side has an artificial propagule advantage
    const seedRainFor = (s) => {
      if (!hasGroups) return p.seed_rain / nSp;
      const gSize = spList.filter((x) => x.group === spList[s].group).length;
      return (p.seed_rain * 0.5) / gSize;
    };
    const seedArr = spList.map((_, s) => seedRainFor(s));

    for (let y = 0; y < side; y++) {
      const ro = y * side;
      for (let x = 0; x < side; x++) {
        const i = ro + x, id = occ[i], tl = temp[i];
        if (id !== 255) {
          const sp = spList[id], d = tl - sp.t_opt_c, b = Math.max(0.0, 1.0 - sp.k_temp * d * d);
          let same = 0;
          for (let k = 0; k < 8; k++) {
            const nx = x + nbDx[k], ny = y + nbDy[k];
            if (nx >= 0 && nx < side && ny >= 0 && ny < side && occ[ny * side + nx] === id) same++;
          }
          if (rng() < p.mortality_base + p.mortality_jc * (same / 8.0) + p.mortality_stress * (1 - b) * (1 - b)) nxt[i] = 255;
        } else {
          weights.fill(0);
          for (let k = 0; k < 8; k++) {
            const nx = x + nbDx[k], ny = y + nbDy[k];
            if (nx >= 0 && nx < side && ny >= 0 && ny < side) {
              const ns = occ[ny * side + nx];
              if (ns !== 255) weights[ns] += p.local_dispersal / 8.0;
            }
          }
          let tw = 0;
          for (let s = 0; s < nSp; s++) {
            const sp = spList[s], d = tl - sp.t_opt_c, b = Math.max(0.0, 1.0 - sp.k_temp * d * d);
            if (b > 0) {
              const we = (weights[s] + seedArr[s]) * sp.r_max * b;
              weights[s] = we; tw += we;
            } else weights[s] = 0;
          }
          if (tw > 0 && rng() < 1.0 - Math.exp(-tw)) {
            const pk = rng() * tw;
            let ac = 0, ch = nSp - 1;
            for (let s = 0; s < nSp; s++) { ac += weights[s]; if (pk <= ac) { ch = s; break; } }
            nxt[i] = ch;
          }
        }
      }
    }
    const sw = occ; occ = nxt; nxt = sw;
  }
  return rows;
}

function makeTraitAtTemp(tOpt, w, tradeoffAlpha, wRef, group) {
  const frac = Math.min(1, Math.max(0, (tOpt - 22.0) / 16.0));
  const penalty = tradeoffAlpha > 0 ? Math.pow(wRef / w, tradeoffAlpha) : 1.0;
  const baseEt = BASE_P.et_cool + frac * (BASE_P.et_warm - BASE_P.et_cool);
  const baseR  = BASE_P.growth_cool + frac * (BASE_P.growth_warm - BASE_P.growth_cool);
  return {
    t_opt_c: tOpt,
    half_width_c: w,
    k_temp: 1.0 / (w * w),
    albedo: BASE_P.albedo_cool + frac * (BASE_P.albedo_warm - BASE_P.albedo_cool),
    lambda_et: Math.min(0.88, baseEt * penalty),
    r_max: baseR * penalty,
    group,
  };
}

function makeEqualOuterBand(n, outerLo, outerHi, w, tradeoffAlpha, wRef, group) {
  const optLo = outerLo + w;
  const optHi = outerHi - w;
  const list = [];
  for (let i = 0; i < n; i++) {
    const tOpt = n === 1 ? 0.5 * (optLo + optHi) : optLo + (i / (n - 1)) * (optHi - optLo);
    list.push(makeTraitAtTemp(tOpt, w, tradeoffAlpha, wRef, group));
  }
  return list;
}

function evalEnsemble(label, spList, opts) {
  let meanC = 0, minC = 0, endC = 0, meanDt = 0, meanLe = 0, meanFb = 0, meanH = 0, die = 0, dip50 = 0;
  let g0End = 0, g1End = 0, g0Mean = 0, g1Mean = 0;
  for (const seed of SEEDS) {
    const rows = runCustomSpecies(spList, Object.assign({ seed }, opts));
    const post = rows.slice(60);
    const mc = Math.min(...post.map((r) => r.cov));
    const ec = rows[rows.length - 1].cov;
    if (ec < 0.15) die++;
    if (mc < 0.50) dip50++;
    minC += mc; endC += ec;
    meanC += post.reduce((a, r) => a + r.cov, 0) / post.length;
    meanDt += post.reduce((a, r) => a + r.dt, 0) / post.length;
    meanLe += post.reduce((a, r) => a + r.le, 0) / post.length;
    meanFb += post.reduce((a, r) => a + r.fb, 0) / post.length;
    meanH += post.reduce((a, r) => a + r.h, 0) / post.length;
    g0Mean += post.reduce((a, r) => a + r.g0_frac, 0) / post.length;
    g1Mean += post.reduce((a, r) => a + r.g1_frac, 0) / post.length;
    g0End += rows[rows.length - 1].g0_frac;
    g1End += rows[rows.length - 1].g1_frac;
  }
  const K = SEEDS.length;
  const hasG = spList.some((s) => s.group !== undefined);
  let line =
    label.padEnd(36) +
    " | cov=" + (meanC / K).toFixed(2) +
    " (min " + (minC / K).toFixed(2) + ", end " + (endC / K).toFixed(2) + ")" +
    " | die=" + String(Math.round((100 * die) / K)).padStart(3) + "%" +
    " | dT=" + (meanDt / K).toFixed(1).padStart(5) + "C" +
    " | LE=" + (meanLe / K).toFixed(0).padStart(3) +
    " | H'=" + (meanH / K).toFixed(2);
  if (hasG) {
    line += " | gen=" + Math.round((100 * g0Mean) / K) + "% (end " + Math.round((100 * g0End) / K) + "%) vs spec=" + Math.round((100 * g1Mean) / K) + "% (end " + Math.round((100 * g1End) / K) + "%)";
  }
  print(line);
}

const WARM = { l_start: 0.86, l_end: 1.14, steps: 300, ramp_start: 60 };
const STEADY = { l_start: 0.94, l_end: null, steps: 300, ramp_start: 60 };

print("=== EXP 1: Exact Same Outer Span [15.8..44.2C], Fixed w=6.2C (Endpoints Always 22C & 38C) ===");
evalEnsemble("Warm N=2  [22, 38C] w=6.2",     makeEqualOuterBand(2, 15.8, 44.2, 6.2, 0, 6.2), WARM);
evalEnsemble("Warm N=5  [22..38C] w=6.2",     makeEqualOuterBand(5, 15.8, 44.2, 6.2, 0, 6.2), WARM);
evalEnsemble("Warm N=12 [22..38C] w=6.2",     makeEqualOuterBand(12, 15.8, 44.2, 6.2, 0, 6.2), WARM);

print("\n=== EXP 2: Exact Same Outer Span [16..44C], Proportional Width w_N, ZERO Generalist Penalty ===");
evalEnsemble("Warm N=2  gen [25, 35C] w=9.0", makeEqualOuterBand(2, 16, 44, 9.0, 0, 6.2), WARM);
evalEnsemble("Warm N=5  mid [22..38C] w=6.2", makeEqualOuterBand(5, 16, 44, 6.2, 0, 6.2), WARM);
evalEnsemble("Warm N=12 spc [22..38C] w=6.2", makeEqualOuterBand(12, 16, 44, 6.2, 0, 6.2), WARM);
evalEnsemble("Warm N=12 nar [20.5..39.5]w=4.5",makeEqualOuterBand(12, 16, 44, 4.5, 0, 6.2), WARM);

print("\n=== EXP 3: Exact Same Outer Span [16..44C], Proportional Width w_N, WITH Levins Tradeoff (alpha=0.35) ===");
evalEnsemble("Warm N=2  gen w=9.0 (a=0.35)",  makeEqualOuterBand(2, 16, 44, 9.0, 0.35, 6.2), WARM);
evalEnsemble("Warm N=5  mid w=6.2 (a=0.35)",  makeEqualOuterBand(5, 16, 44, 6.2, 0.35, 6.2), WARM);
evalEnsemble("Warm N=12 spc w=6.2 (a=0.35)",  makeEqualOuterBand(12, 16, 44, 6.2, 0.35, 6.2), WARM);
evalEnsemble("Warm N=12 nar w=4.5 (a=0.35)",  makeEqualOuterBand(12, 16, 44, 4.5, 0.35, 6.2), WARM);

print("\n=== EXP 4: DIRECT SELECTION ON SAME GRID (2 Generalists [25,35C, w=9] vs 12 Specialists [22..38C, w=6.2]) ===");
for (const alpha of [0.0, 0.15, 0.30, 0.50]) {
  const mixed = makeEqualOuterBand(2, 16, 44, 9.0, alpha, 6.2, 0)
    .concat(makeEqualOuterBand(12, 16, 44, 6.2, alpha, 6.2, 1));
  evalEnsemble("Warm   alpha=" + alpha.toFixed(2) + " (2 gen vs 12 sp)", mixed, WARM);
  evalEnsemble("Steady alpha=" + alpha.toFixed(2) + " (2 gen vs 12 sp)", mixed, STEADY);
}

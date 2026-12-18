/*
 * Spatial Multi-Species Daisyworld v2 — Evapotranspiration + 2D Local Heat Diffusion
 * Exact 1-to-1 browser JS port of 01_WhatNatureWants/src/models/daisyworld_et_spatial.py
 * Flat 56m x 56m grid (1 m^2/cell), terrestrial radiative + metabolic ET balance,
 * separable 2D Gaussian heat diffusion, specialist thermal-ET niches, and local dispersal.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.DaisyworldSpatialV2 = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DEFAULT_PARAMS = Object.freeze({
    grid_side: 56,
    cell_size_m: 1.0,

    solar_constant: 680.0,
    bare_albedo: 0.30,
    t_air_base_c: 16.5,
    t_air_slope_c: 15.0,
    h_eff: 21.0,
    diffusion_sigma_m: 1.5,
    thermal_relaxation: 0.55,

    n_species: 12,
    pool_size: 12,
    t_niche_cool_c: 22.0,
    t_niche_warm_c: 38.0,
    niche_half_width_c: 6.2,
    albedo_cool: 0.14,
    albedo_warm: 0.25,
    et_cool: 0.82,
    et_warm: 0.42,
    growth_cool: 1.50,
    growth_warm: 1.15,
    mortality_base: 0.035,
    mortality_jc: 0.14,
    mortality_stress: 0.55,
    seed_rain: 0.016,
    local_dispersal: 1.45,
  });

  function mergeParams(overrides) {
    return Object.assign({}, DEFAULT_PARAMS, overrides || {});
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a) >>> 0;
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296.0;
    };
  }

  function buildSpeciesPool(params) {
    const poolN = params.pool_size;
    const span = params.t_niche_warm_c - params.t_niche_cool_c;
    const w = params.niche_half_width_c;
    const kTemp = 1.0 / (w * w);
    const pool = [];
    for (let i = 0; i < poolN; i++) {
      const frac = i / Math.max(1, poolN - 1);
      pool.push({
        pool_idx: i,
        t_opt_c: Math.round((params.t_niche_cool_c + frac * span) * 1000) / 1000,
        half_width_c: w,
        k_temp: kTemp,
        albedo: Math.round((params.albedo_cool + frac * (params.albedo_warm - params.albedo_cool)) * 10000) / 10000,
        lambda_et: Math.round((params.et_cool + frac * (params.et_warm - params.et_cool)) * 10000) / 10000,
        r_max: Math.round((params.growth_cool + frac * (params.growth_warm - params.growth_cool)) * 10000) / 10000,
      });
    }
    return pool;
  }

  function selectSpecies(params) {
    const pool = buildSpeciesPool(params);
    const n = Math.max(2, Math.min(params.pool_size, Math.floor(params.n_species)));
    let idxs;
    if (n === params.pool_size) {
      idxs = Array.from({ length: params.pool_size }, (_, i) => i);
    } else if (n === 5) {
      idxs = [1, 3, 5, 7, 9];
    } else if (n === 2) {
      idxs = [3, 7];
    } else {
      idxs = Array.from({ length: n }, (_, i) => Math.round((i * (params.pool_size - 1)) / (n - 1)));
    }
    return idxs.map((idx, k) => Object.assign({}, pool[idx], { id: k }));
  }

  function makeGaussianKernel1D(sigmaCells) {
    if (sigmaCells <= 0.05) return { kernel: new Float64Array([1.0]), radius: 0 };
    const radius = Math.max(1, Math.ceil(3.0 * sigmaCells));
    const inv2s2 = 1.0 / (2.0 * sigmaCells * sigmaCells);
    const len = radius * 2 + 1;
    const kernel = new Float64Array(len);
    let total = 0.0;
    for (let i = 0; i < len; i++) {
      const d = i - radius;
      const w = Math.exp(-(d * d) * inv2s2);
      kernel[i] = w;
      total += w;
    }
    for (let i = 0; i < len; i++) kernel[i] /= total;
    return { kernel, radius };
  }

  function diffuse2DGaussian(field, tmp, out, side, kernel, radius) {
    if (radius === 0) {
      out.set(field);
      return;
    }
    const kLen = kernel.length;
    const maxC = side - 1;

    for (let y = 0; y < side; y++) {
      const rowOff = y * side;
      for (let x = 0; x < side; x++) {
        let acc = 0.0;
        for (let k = 0; k < kLen; k++) {
          let xx = x + k - radius;
          if (xx < 0) xx = 0;
          else if (xx > maxC) xx = maxC;
          acc += field[rowOff + xx] * kernel[k];
        }
        tmp[rowOff + x] = acc;
      }
    }

    for (let y = 0; y < side; y++) {
      const rowOff = y * side;
      for (let x = 0; x < side; x++) {
        let acc = 0.0;
        for (let k = 0; k < kLen; k++) {
          let yy = y + k - radius;
          if (yy < 0) yy = 0;
          else if (yy > maxC) yy = maxC;
          acc += tmp[yy * side + x] * kernel[k];
        }
        out[rowOff + x] = acc;
      }
    }
  }

  function runSpatialSimulation(overrides, opts) {
    const params = mergeParams(overrides);
    const cfg = Object.assign(
      { l_start: 1.00, l_end: null, steps: 300, ramp_start: 60, seed: 42, record_grids: true },
      opts || {}
    );

    const side = params.grid_side;
    const M = side * side;
    const species = selectSpecies(params);
    const nSp = species.length;
    const rng = mulberry32(cfg.seed + nSp * 131);

    const { kernel, radius } = makeGaussianKernel1D(params.diffusion_sigma_m / params.cell_size_m);

    const tAir0 = params.t_air_base_c + params.t_air_slope_c * (cfg.l_start - 1.0);
    const fBare0 = params.solar_constant * cfg.l_start * (1.0 - params.bare_albedo);
    const tBare0 = tAir0 + fBare0 / params.h_eff;

    let occ = new Uint8Array(M);
    occ.fill(255);
    let nxtOcc = new Uint8Array(M);
    const temp = new Float64Array(M);
    temp.fill(tBare0);
    const tRad = new Float64Array(M);
    const tmpBuf = new Float64Array(M);
    const tDiff = new Float64Array(M);

    for (let idx = 0; idx < M; idx++) {
      if (rng() < 0.02) occ[idx] = Math.floor(rng() * nSp);
    }

    const nbDx = [-1, 0, 1, -1, 1, -1, 0, 1];
    const nbDy = [-1, -1, -1, 0, 0, 1, 1, 1];
    const counts = new Int32Array(nSp);
    const weights = new Float64Array(nSp);

    const rows = new Array(cfg.steps + 1);
    const occFrames = cfg.record_grids ? new Array(cfg.steps + 1) : null;
    const tempFrames = cfg.record_grids ? new Array(cfg.steps + 1) : null;

    const invH = 1.0 / params.h_eff;
    const rel = params.thermal_relaxation;
    const oneMinusRel = 1.0 - rel;
    const dispUnit = params.local_dispersal / 8.0;
    const seedPerSp = params.seed_rain / nSp;

    for (let step = 0; step <= cfg.steps; step++) {
      let lum;
      if (cfg.l_end === null || cfg.l_end === undefined || step <= cfg.ramp_start) {
        lum = cfg.l_start;
      } else {
        const frac = Math.min(1.0, (step - cfg.ramp_start) / Math.max(1, cfg.steps - cfg.ramp_start));
        lum = cfg.l_start + frac * (cfg.l_end - cfg.l_start);
      }

      const sL = params.solar_constant * lum;
      const tAir = params.t_air_base_c + params.t_air_slope_c * (lum - 1.0);
      const fBare = sL * (1.0 - params.bare_albedo);
      const tBareC = tAir + fBare * invH;

      let fBioSum = 0.0, fPlanetSum = 0.0, leSum = 0.0, wMetSum = 0.0;
      counts.fill(0);

      for (let idx = 0; idx < M; idx++) {
        const spId = occ[idx];
        const tLoc = temp[idx];
        let fAbs, le;
        if (spId === 255) {
          fAbs = fBare;
          le = 0.0;
        } else {
          const sp = species[spId];
          counts[spId]++;
          fAbs = sL * (1.0 - sp.albedo);
          const dtC = tLoc - sp.t_opt_c;
          const beta = Math.max(0.0, 1.0 - sp.k_temp * dtC * dtC);
          le = sp.lambda_et * beta * fAbs;
          fBioSum += fAbs;
          leSum += le;
          wMetSum += sp.r_max * beta * fAbs;
        }
        fPlanetSum += fAbs;
        tRad[idx] = tAir + (fAbs - le) * invH;
      }

      diffuse2DGaussian(tRad, tmpBuf, tDiff, side, kernel, radius);
      let sumT = 0.0;
      for (let idx = 0; idx < M; idx++) {
        const nt = oneMinusRel * temp[idx] + rel * tDiff[idx];
        temp[idx] = nt;
        sumT += nt;
      }
      const meanT = sumT / M;
      let varT = 0.0;
      for (let idx = 0; idx < M; idx++) {
        const d = temp[idx] - meanT;
        varT += d * d;
      }
      const sigmaT = Math.sqrt(Math.max(0.0, varT / M));

      let livingTotal = 0;
      for (let s = 0; s < nSp; s++) livingTotal += counts[s];
      let hSh = 0.0, rich = 0;
      if (livingTotal > 0) {
        for (let s = 0; s < nSp; s++) {
          if (counts[s] > 0) {
            rich++;
            const pI = counts[s] / livingTotal;
            hSh -= pI * Math.log(pI);
          }
        }
      }
      const nEff = livingTotal > 0 ? Math.exp(hSh) : 0.0;

      const alphas = new Array(nSp);
      for (let s = 0; s < nSp; s++) alphas[s] = counts[s] / M;

      rows[step] = {
        step: step,
        time: step * 2.0,
        luminosity: lum,
        t_surface_c: meanT,
        t_bare_c: tBareC,
        delta_t_c: meanT - tBareC,
        sigma_t_c: sigmaT,
        f_bio: fBioSum / M,
        f_planet: fPlanetSum / M,
        f_bare: fBare,
        le_flux: leSum / M,
        w_met: wMetSum / M,
        total_abundance: livingTotal / M,
        shannon_h: hSh,
        n_eff: nEff,
        richness: rich,
        alphas: alphas,
      };

      if (cfg.record_grids) {
        occFrames[step] = new Uint8Array(occ);
        const tf = new Float32Array(M);
        for (let idx = 0; idx < M; idx++) tf[idx] = temp[idx];
        tempFrames[step] = tf;
      }

      if (step === cfg.steps) break;

      nxtOcc.set(occ);
      for (let y = 0; y < side; y++) {
        const rowOff = y * side;
        for (let x = 0; x < side; x++) {
          const idx = rowOff + x;
          const spId = occ[idx];
          const tLoc = temp[idx];

          if (spId !== 255) {
            const sp = species[spId];
            const dtC = tLoc - sp.t_opt_c;
            const beta = Math.max(0.0, 1.0 - sp.k_temp * dtC * dtC);
            let same = 0;
            for (let k = 0; k < 8; k++) {
              const nx = x + nbDx[k], ny = y + nbDy[k];
              if (nx >= 0 && nx < side && ny >= 0 && ny < side && occ[ny * side + nx] === spId) same++;
            }
            const omb = 1.0 - beta;
            const pDie = params.mortality_base + params.mortality_jc * (same / 8.0) + params.mortality_stress * omb * omb;
            if (rng() < pDie) nxtOcc[idx] = 255;
          } else {
            weights.fill(0.0);
            for (let k = 0; k < 8; k++) {
              const nx = x + nbDx[k], ny = y + nbDy[k];
              if (nx >= 0 && nx < side && ny >= 0 && ny < side) {
                const nbSp = occ[ny * side + nx];
                if (nbSp !== 255) weights[nbSp] += dispUnit;
              }
            }
            let totalW = 0.0;
            for (let s = 0; s < nSp; s++) {
              const sp = species[s];
              const dtC = tLoc - sp.t_opt_c;
              const beta = Math.max(0.0, 1.0 - sp.k_temp * dtC * dtC);
              if (beta > 0.0) {
                const wEff = (weights[s] + seedPerSp) * sp.r_max * beta;
                weights[s] = wEff;
                totalW += wEff;
              } else {
                weights[s] = 0.0;
              }
            }
            if (totalW > 0.0 && rng() < 1.0 - Math.exp(-totalW)) {
              const pick = rng() * totalW;
              let acc = 0.0, chosen = nSp - 1;
              for (let s = 0; s < nSp; s++) {
                acc += weights[s];
                if (pick <= acc) { chosen = s; break; }
              }
              nxtOcc[idx] = chosen;
            }
          }
        }
      }
      const swap = occ; occ = nxtOcc; nxtOcc = swap;
    }

    return {
      params: params,
      species: species,
      rows: rows,
      occFrames: occFrames,
      tempFrames: tempFrames,
    };
  }

  return {
    DEFAULT_PARAMS: DEFAULT_PARAMS,
    mergeParams: mergeParams,
    buildSpeciesPool: buildSpeciesPool,
    selectSpecies: selectSpecies,
    runSpatialSimulation: runSpatialSimulation,
  };
});

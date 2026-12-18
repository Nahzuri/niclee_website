/*
 * Spatial Multi-Species Daisyworld v2 — Perturbation Engine (Figure 3)
 * Builds directly on daisyworld_et_spatial.js (56m x 56m grid, 1 m^2/cell,
 * metabolic ET + 2D Gaussian heat diffusion, w = 6.2C) with two explicit
 * perturbation modules:
 *   1. Host-Specific Pathogen (Plague):
 *      At step = plague_step, a specialist pathogen infects the currently most
 *      abundant species, spreading spatially to adjacent conspecific neighbors
 *      (testing Keesing et al. 2010 / Civitello et al. 2015 dilution + functional
 *      compensation across N = 2 vs N = 12).
 *   2. r-Selected Invasive Opportunist (Divergence Case):
 *      At step = invade_step, a fast-colonizing clonal opportunist (high growth,
 *      zero Janzen-Connell self-limitation, asymmetric shading/displacement of
 *      native neighbors, high short-term ET/cover, narrow thermal window) enters
 *      an established N = 12 community under warming—testing whether it spikes
 *      short-term cover/ET while collapsing H' and causing delayed thermal collapse
 *      (local extirpation of warm native species without unlimited regional rescue).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./daisyworld_et_spatial.js"));
  } else {
    root.DaisyworldPerturbationsV2 = factory(root.DaisyworldSpatialV2);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Base) {
  "use strict";

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a) >>> 0;
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296.0;
    };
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
    const kLen = kernel.length;
    const maxC = side - 1;
    for (let y = 0; y < side; y++) {
      const ro = y * side;
      for (let x = 0; x < side; x++) {
        let acc = 0.0;
        for (let k = 0; k < kLen; k++) {
          let xx = x + k - radius;
          if (xx < 0) xx = 0; else if (xx > maxC) xx = maxC;
          acc += field[ro + xx] * kernel[k];
        }
        tmp[ro + x] = acc;
      }
    }
    for (let y = 0; y < side; y++) {
      const ro = y * side;
      for (let x = 0; x < side; x++) {
        let acc = 0.0;
        for (let k = 0; k < kLen; k++) {
          let yy = y + k - radius;
          if (yy < 0) yy = 0; else if (yy > maxC) yy = maxC;
          acc += tmp[yy * side + x] * kernel[k];
        }
        out[ro + x] = acc;
      }
    }
  }

  /* =========================================================
     1. HOST-SPECIFIC PATHOGEN (PLAGUE) SIMULATION
     ========================================================= */
  function runPathogenSimulation(overrides, opts) {
    const params = Base.mergeParams(overrides);
    const cfg = Object.assign(
      {
        l_start: 0.94,
        l_end: null,
        steps: 300,
        ramp_start: 60,
        seed: 42,
        record_grids: true,
        plague_step: 80,          // t = 160 (established plateau)
        plague_end_step: 220,     // t = 440 (or persistent if >= steps)
        plague_seed_frac: 0.05,   // initial infected fraction of target host cells
        plague_spread: 0.72,      // neighbor-to-neighbor conspecific transmission probability
        plague_mortality: 0.65,   // per-step mortality of infected host cell
        plague_imm_suppress: 0.0, // host target seed rain suppressed while plague active
      },
      opts || {}
    );

    const side = params.grid_side;
    const M = side * side;
    const species = Base.selectSpecies(params);
    const nSp = species.length;
    const rng = mulberry32(cfg.seed + nSp * 131);

    const { kernel, radius } = makeGaussianKernel1D(params.diffusion_sigma_m / params.cell_size_m);
    const tAir0 = params.t_air_base_c + params.t_air_slope_c * (cfg.l_start - 1.0);
    const tBare0 = tAir0 + (params.solar_constant * cfg.l_start * (1.0 - params.bare_albedo)) / params.h_eff;

    let occ = new Uint8Array(M).fill(255);
    let nxtOcc = new Uint8Array(M);
    let inf = new Uint8Array(M);     // 0 = healthy, 1 = infected by specialist pathogen
    let nxtInf = new Uint8Array(M);

    const temp = new Float64Array(M).fill(tBare0);
    const tRad = new Float64Array(M);
    const tmpBuf = new Float64Array(M);
    const tDiff = new Float64Array(M);

    for (let i = 0; i < M; i++) if (rng() < 0.02) occ[i] = Math.floor(rng() * nSp);

    const nbDx = [-1, 0, 1, -1, 1, -1, 0, 1];
    const nbDy = [-1, -1, -1, 0, 0, 1, 1, 1];
    const counts = new Int32Array(nSp);
    const weights = new Float64Array(nSp);

    const rows = new Array(cfg.steps + 1);
    const occFrames = cfg.record_grids ? new Array(cfg.steps + 1) : null;
    const tempFrames = cfg.record_grids ? new Array(cfg.steps + 1) : null;
    const infFrames = cfg.record_grids ? new Array(cfg.steps + 1) : null;

    let targetSp = -1;
    let targetPoolIdx = -1;

    const invH = 1.0 / params.h_eff;
    const rel = params.thermal_relaxation;
    const oneMinusRel = 1.0 - rel;
    const dispUnit = params.local_dispersal / 8.0;
    const seedPerSp = params.seed_rain / nSp;

    for (let step = 0; step <= cfg.steps; step++) {
      const lum = (cfg.l_end === null || cfg.l_end === undefined || step <= cfg.ramp_start)
        ? cfg.l_start
        : cfg.l_start + (cfg.l_end - cfg.l_start) * Math.min(1.0, (step - cfg.ramp_start) / Math.max(1, cfg.steps - cfg.ramp_start));
      const sL = params.solar_constant * lum;
      const tAir = params.t_air_base_c + params.t_air_slope_c * (lum - 1.0);
      const fBare = sL * (1.0 - params.bare_albedo);
      const tBareC = tAir + fBare * invH;

      // Introduce specialist pathogen at plague_step targeting the currently most abundant species
      if (step === cfg.plague_step) {
        counts.fill(0);
        for (let i = 0; i < M; i++) if (occ[i] !== 255) counts[occ[i]]++;
        let bestS = 0;
        for (let s = 1; s < nSp; s++) if (counts[s] > counts[bestS]) bestS = s;
        targetSp = bestS;
        targetPoolIdx = species[targetSp].pool_idx;
        for (let i = 0; i < M; i++) {
          if (occ[i] === targetSp && rng() < cfg.plague_seed_frac) inf[i] = 1;
        }
      }
      if (step > cfg.plague_end_step) {
        inf.fill(0);
      }

      counts.fill(0);
      let fBioSum = 0.0, leSum = 0.0, wMetSum = 0.0, infCount = 0;

      for (let i = 0; i < M; i++) {
        const spId = occ[i];
        const tLoc = temp[i];
        let fAbs = fBare, le = 0.0;
        if (spId !== 255) {
          const sp = species[spId];
          counts[spId]++;
          fAbs = sL * (1.0 - sp.albedo);
          const dtC = tLoc - sp.t_opt_c;
          let beta = Math.max(0.0, 1.0 - sp.k_temp * dtC * dtC);
          if (inf[i]) {
            beta *= 0.25; // infected plants suffer acute stomatal/metabolic impairment
            infCount++;
          }
          le = sp.lambda_et * beta * fAbs;
          fBioSum += fAbs;
          leSum += le;
          wMetSum += sp.r_max * beta * fAbs;
        }
        tRad[i] = tAir + (fAbs - le) * invH;
      }

      diffuse2DGaussian(tRad, tmpBuf, tDiff, side, kernel, radius);
      let sumT = 0.0;
      for (let i = 0; i < M; i++) {
        const nt = oneMinusRel * temp[i] + rel * tDiff[i];
        temp[i] = nt;
        sumT += nt;
      }
      const meanT = sumT / M;
      let varT = 0.0;
      for (let i = 0; i < M; i++) { const d = temp[i] - meanT; varT += d * d; }
      const sigmaT = Math.sqrt(Math.max(0.0, varT / M));

      let livingTotal = 0;
      for (let s = 0; s < nSp; s++) livingTotal += counts[s];
      let hSh = 0.0;
      if (livingTotal > 0) {
        for (let s = 0; s < nSp; s++) {
          if (counts[s] > 0) { const pI = counts[s] / livingTotal; hSh -= pI * Math.log(pI); }
        }
      }

      rows[step] = {
        step,
        time: step * 2.0,
        luminosity: lum,
        t_surface_c: meanT,
        t_bare_c: tBareC,
        delta_t_c: meanT - tBareC,
        sigma_t_c: sigmaT,
        f_bio: fBioSum / M,
        le_flux: leSum / M,
        w_met: wMetSum / M,
        total_abundance: livingTotal / M,
        infected_frac: infCount / M,
        target_abundance: targetSp >= 0 ? counts[targetSp] / M : 0,
        shannon_h: hSh,
      };

      if (cfg.record_grids) {
        occFrames[step] = new Uint8Array(occ);
        const tf = new Float32Array(M);
        for (let i = 0; i < M; i++) tf[i] = temp[i];
        tempFrames[step] = tf;
        infFrames[step] = new Uint8Array(inf);
      }

      if (step === cfg.steps) break;

      const plagueActive = step >= cfg.plague_step && step <= cfg.plague_end_step;
      nxtOcc.set(occ);
      nxtInf.set(inf);

      for (let y = 0; y < side; y++) {
        const ro = y * side;
        for (let x = 0; x < side; x++) {
          const i = ro + x;
          const spId = occ[i];
          const tLoc = temp[i];

          if (spId !== 255) {
            const sp = species[spId];
            const dtC = tLoc - sp.t_opt_c;
            const beta = Math.max(0.0, 1.0 - sp.k_temp * dtC * dtC);
            let same = 0, infNb = 0;
            for (let k = 0; k < 8; k++) {
              const nx = x + nbDx[k], ny = y + nbDy[k];
              if (nx >= 0 && nx < side && ny >= 0 && ny < side) {
                const ni = ny * side + nx;
                if (occ[ni] === spId) {
                  same++;
                  if (inf[ni]) infNb++;
                }
              }
            }
            const omb = 1.0 - beta;
            let pDie = params.mortality_base + params.mortality_jc * (same / 8.0) + params.mortality_stress * omb * omb;
            if (inf[i]) pDie = Math.min(0.95, pDie + cfg.plague_mortality);

            if (rng() < pDie) {
              nxtOcc[i] = 255;
              nxtInf[i] = 0;
            } else if (plagueActive && spId === targetSp && !inf[i] && infNb > 0) {
              // Density-dependent conspecific contagion (dilution occurs naturally when non-host species separate hosts!)
              const pInf = 1.0 - Math.pow(1.0 - cfg.plague_spread, infNb);
              if (rng() < pInf) nxtInf[i] = 1;
            }
          } else {
            weights.fill(0.0);
            for (let k = 0; k < 8; k++) {
              const nx = x + nbDx[k], ny = y + nbDy[k];
              if (nx >= 0 && nx < side && ny >= 0 && ny < side) {
                const ni = ny * side + nx;
                const nbSp = occ[ni];
                if (nbSp !== 255 && !inf[ni]) weights[nbSp] += dispUnit;
              }
            }
            let totalW = 0.0;
            for (let s = 0; s < nSp; s++) {
              const sp = species[s];
              const dtC = tLoc - sp.t_opt_c;
              const beta = Math.max(0.0, 1.0 - sp.k_temp * dtC * dtC);
              if (beta > 0.0) {
                const sr = (plagueActive && s === targetSp) ? seedPerSp * cfg.plague_imm_suppress : seedPerSp;
                const wEff = (weights[s] + sr) * sp.r_max * beta;
                weights[s] = wEff;
                totalW += wEff;
              } else {
                weights[s] = 0.0;
              }
            }
            if (totalW > 0.0 && rng() < 1.0 - Math.exp(-totalW)) {
              const pick = rng() * totalW;
              let acc = 0.0, chosen = nSp - 1;
              for (let s = 0; s < nSp; s++) { acc += weights[s]; if (pick <= acc) { chosen = s; break; } }
              nxtOcc[i] = chosen;
              nxtInf[i] = 0;
            }
          }
        }
      }
      let sw = occ; occ = nxtOcc; nxtOcc = sw;
      sw = inf; inf = nxtInf; nxtInf = sw;
    }

    return {
      params,
      species,
      targetSp,
      targetPoolIdx,
      plagueStep: cfg.plague_step,
      plagueEndStep: cfg.plague_end_step,
      rows,
      occFrames,
      tempFrames,
      infFrames,
    };
  }

  /* =========================================================
     2. INVASIVE r-SELECTED OPPORTUNIST SIMULATION (DIVERGENCE CASE)
     ========================================================= */
  function runInvasiveSimulation(overrides, opts) {
    const params = Base.mergeParams(overrides);
    const cfg = Object.assign(
      {
        l_start: 0.86,
        l_end: 1.15,
        steps: 300,
        ramp_start: 95,           // t = 190: warming begins AFTER invader establishes & suppresses natives
        seed: 42,
        record_grids: true,
        include_invader: true,
        invade_step: 40,          // t = 80: r-selected opportunist enters established native stand
        inv_t_opt_c: 26.0,        // thrives in cool/mesic native microclimate, vulnerable above ~30.5C
        inv_half_width_c: 4.5,    // narrower upper heat tolerance than warm native guild
        inv_albedo: 0.16,         // dense dark foliage (high solar absorption!)
        inv_lambda_et: 0.68,      // high short-term ET cooling (looks "healthy" thermally!)
        inv_growth: 2.85,         // rapid r-selected colonization
        inv_overgrow: 0.16,       // asymmetric shading/smothering of adjacent native cells (kudzu-like)
        inv_mort_base: 0.025,     // clonal mat persists densely while inside niche (zero JC self-thinning!)
        inv_mort_stress: 0.75,    // rapid collapse outside narrow thermal niche
        native_extirpation_closed: true, // once invader drives a native species locally extinct, no magic external seedbank
      },
      opts || {}
    );

    const side = params.grid_side;
    const M = side * side;
    const nativeSp = Base.selectSpecies(params);
    const nNative = nativeSp.length;
    const invId = nNative; // ID = nNative for the invasive opportunist
    const species = nativeSp.slice();
    if (cfg.include_invader) {
      species.push({
        id: invId,
        pool_idx: 99,
        is_invader: true,
        t_opt_c: cfg.inv_t_opt_c,
        half_width_c: cfg.inv_half_width_c,
        k_temp: 1.0 / (cfg.inv_half_width_c * cfg.inv_half_width_c),
        albedo: cfg.inv_albedo,
        lambda_et: cfg.inv_lambda_et,
        r_max: cfg.inv_growth,
      });
    }
    const nSp = species.length;
    const rng = mulberry32(cfg.seed + nNative * 131);

    const { kernel, radius } = makeGaussianKernel1D(params.diffusion_sigma_m / params.cell_size_m);
    const tAir0 = params.t_air_base_c + params.t_air_slope_c * (cfg.l_start - 1.0);
    const tBare0 = tAir0 + (params.solar_constant * cfg.l_start * (1.0 - params.bare_albedo)) / params.h_eff;

    let occ = new Uint8Array(M).fill(255);
    let nxtOcc = new Uint8Array(M);
    const temp = new Float64Array(M).fill(tBare0);
    const tRad = new Float64Array(M);
    const tmpBuf = new Float64Array(M);
    const tDiff = new Float64Array(M);

    for (let i = 0; i < M; i++) if (rng() < 0.025) occ[i] = Math.floor(rng() * nNative);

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
    const seedPerNative = params.seed_rain / nNative;

    let invaded = false;
    // Track regional seedbank of native species (depleted only when invader drives local cover to zero in closed parcel)
    const aliveNative = new Uint8Array(nNative).fill(1);

    for (let step = 0; step <= cfg.steps; step++) {
      const lum = (cfg.l_end === null || cfg.l_end === undefined || step <= cfg.ramp_start)
        ? cfg.l_start
        : cfg.l_start + (cfg.l_end - cfg.l_start) * Math.min(1.0, (step - cfg.ramp_start) / Math.max(1, cfg.steps - cfg.ramp_start));
      const sL = params.solar_constant * lum;
      const tAir = params.t_air_base_c + params.t_air_slope_c * (lum - 1.0);
      const fBare = sL * (1.0 - params.bare_albedo);
      const tBareC = tAir + fBare * invH;

      // Introduce r-selected opportunist along 4 colonization foci at invade_step
      if (cfg.include_invader && !invaded && step === cfg.invade_step) {
        invaded = true;
        const foci = [[14, 14], [42, 14], [14, 42], [42, 42]];
        for (const [fx, fy] of foci) {
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (dx * dx + dy * dy <= 5) occ[(fy + dy) * side + (fx + dx)] = invId;
            }
          }
        }
      }

      counts.fill(0);
      let fBioSum = 0.0, leSum = 0.0, wMetSum = 0.0;

      for (let i = 0; i < M; i++) {
        const spId = occ[i];
        const tLoc = temp[i];
        let fAbs = fBare, le = 0.0;
        if (spId !== 255) {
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
        tRad[i] = tAir + (fAbs - le) * invH;
      }

      // If closed-parcel legacy is enabled, once the invader has dominated (step > invade_step + 40),
      // any native species completely extirpated (0 cells left) loses local seedbank rescue
      if (cfg.native_extirpation_closed && step > cfg.invade_step + 40) {
        // Only suppress native species whose cover dropped to 0 while invader holds > 75% of the plot
        const invShare = cfg.include_invader ? counts[invId] / M : 0;
        if (invShare > 0.70) {
          for (let s = 0; s < nNative; s++) {
            if (counts[s] === 0) aliveNative[s] = 0;
          }
        }
      }

      diffuse2DGaussian(tRad, tmpBuf, tDiff, side, kernel, radius);
      let sumT = 0.0;
      for (let i = 0; i < M; i++) {
        const nt = oneMinusRel * temp[i] + rel * tDiff[i];
        temp[i] = nt;
        sumT += nt;
      }
      const meanT = sumT / M;
      let varT = 0.0;
      for (let i = 0; i < M; i++) { const d = temp[i] - meanT; varT += d * d; }
      const sigmaT = Math.sqrt(Math.max(0.0, varT / M));

      let livingTotal = 0, nativeTotal = 0;
      for (let s = 0; s < nSp; s++) {
        livingTotal += counts[s];
        if (s < nNative) nativeTotal += counts[s];
      }
      const invTotal = cfg.include_invader ? counts[invId] : 0;
      let hSh = 0.0;
      if (livingTotal > 0) {
        for (let s = 0; s < nSp; s++) {
          if (counts[s] > 0) { const pI = counts[s] / livingTotal; hSh -= pI * Math.log(pI); }
        }
      }

      rows[step] = {
        step,
        time: step * 2.0,
        luminosity: lum,
        t_surface_c: meanT,
        t_bare_c: tBareC,
        delta_t_c: meanT - tBareC,
        sigma_t_c: sigmaT,
        f_bio: fBioSum / M,
        le_flux: leSum / M,
        w_met: wMetSum / M,
        total_abundance: livingTotal / M,
        native_abundance: nativeTotal / M,
        invader_abundance: invTotal / M,
        shannon_h: hSh,
      };

      if (cfg.record_grids) {
        occFrames[step] = new Uint8Array(occ);
        const tf = new Float32Array(M);
        for (let i = 0; i < M; i++) tf[i] = temp[i];
        tempFrames[step] = tf;
      }

      if (step === cfg.steps) break;

      nxtOcc.set(occ);
      for (let y = 0; y < side; y++) {
        const ro = y * side;
        for (let x = 0; x < side; x++) {
          const i = ro + x;
          const spId = occ[i];
          const tLoc = temp[i];

          if (spId !== 255) {
            const sp = species[spId];
            const dtC = tLoc - sp.t_opt_c;
            const beta = Math.max(0.0, 1.0 - sp.k_temp * dtC * dtC);
            const omb = 1.0 - beta;

            if (sp.is_invader) {
              // Clonal mat: zero conspecific JC penalty, high stress mortality outside narrow thermal niche
              const pDie = cfg.inv_mort_base + cfg.inv_mort_stress * omb * omb;
              if (rng() < pDie) nxtOcc[i] = 255;
            } else {
              let same = 0, invNb = 0;
              for (let k = 0; k < 8; k++) {
                const nx = x + nbDx[k], ny = y + nbDy[k];
                if (nx >= 0 && nx < side && ny >= 0 && ny < side) {
                  const nb = occ[ny * side + nx];
                  if (nb === spId) same++;
                  else if (invaded && nb === invId) invNb++;
                }
              }
              const pDie = params.mortality_base + params.mortality_jc * (same / 8.0) + params.mortality_stress * omb * omb;
              if (rng() < pDie) {
                nxtOcc[i] = 255;
              } else if (invaded && invNb > 0) {
                // Asymmetric shading / smothering by adjacent vigorous invader
                const invSp = species[invId];
                const dInv = tLoc - invSp.t_opt_c;
                const bInv = Math.max(0.0, 1.0 - invSp.k_temp * dInv * dInv);
                if (bInv > 0.15) {
                  const pOver = 1.0 - Math.pow(1.0 - cfg.inv_overgrow * bInv, invNb);
                  if (rng() < pOver) nxtOcc[i] = invId;
                }
              }
            }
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
              if (sp.is_invader && !invaded) { weights[s] = 0.0; continue; }
              const dtC = tLoc - sp.t_opt_c;
              const beta = Math.max(0.0, 1.0 - sp.k_temp * dtC * dtC);
              if (beta > 0.0) {
                const sr = sp.is_invader ? 0.0 : (aliveNative[s] ? seedPerNative : 0.0);
                const wEff = (weights[s] + sr) * sp.r_max * beta;
                weights[s] = wEff;
                totalW += wEff;
              } else {
                weights[s] = 0.0;
              }
            }
            if (totalW > 0.0 && rng() < 1.0 - Math.exp(-totalW)) {
              const pick = rng() * totalW;
              let acc = 0.0, chosen = nSp - 1;
              for (let s = 0; s < nSp; s++) { acc += weights[s]; if (pick <= acc) { chosen = s; break; } }
              nxtOcc[i] = chosen;
            }
          }
        }
      }
      const sw = occ; occ = nxtOcc; nxtOcc = sw;
    }

    return {
      params,
      species,
      invId: cfg.include_invader ? invId : -1,
      invadeStep: cfg.invade_step,
      rampStart: cfg.ramp_start,
      rows,
      occFrames,
      tempFrames,
    };
  }

  return {
    runPathogenSimulation,
    runInvasiveSimulation,
  };
});

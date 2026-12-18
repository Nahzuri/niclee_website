/*
 * Multi-Species Daisyworld — Browser JS ODE Port
 * Exact 1-to-1 numerical port of 01_WhatNatureWants/src/models/daisyworld.py
 * Endless Ecosystems, Paper 1: "What Does Nature Want?"
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.DaisyworldModel = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const SIGMA = 5.670374419e-8;
  const KELVIN_OFFSET = 273.15;

  const DEFAULT_PARAMS = Object.freeze({
    solar_constant: 917.0,
    bare_albedo: 0.50,
    insulation_q: 2.06e9,
    fertile_fraction: 1.0,

    n_species: 10,
    albedo_min: 0.20,
    albedo_max: 0.80,
    t_opt_c: 22.5,
    thermal_half_width: 17.5,
    native_growth_rate: 1.0,
    native_mortality: 0.30,
    self_limitation: 0.06,
    seed_floor: 1e-4,
    extirpation_thresh: 1e-5,

    include_r_selected: false,
    r_albedo: 0.28,
    r_growth_rate: 1.90,
    r_mortality: 0.42,
    r_self_limitation: 0.01,
    r_t_opt_c: 23.5,
    r_thermal_half_width: 13.0,
    r_interference: 0.35,
  });

  function mergeParams(overrides) {
    return Object.assign({}, DEFAULT_PARAMS, overrides || {});
  }

  function buildSpecies(params) {
    const species = [];
    const n = Math.max(2, Math.floor(params.n_species));
    const kNative = 1.0 / (params.thermal_half_width * params.thermal_half_width);
    const tOptK = params.t_opt_c + KELVIN_OFFSET;

    for (let i = 0; i < n; i++) {
      const frac = i / (n - 1);
      const albedo = params.albedo_min + frac * (params.albedo_max - params.albedo_min);
      species.push({
        id: i,
        is_r: false,
        albedo: albedo,
        r_max: params.native_growth_rate,
        gamma: params.native_mortality,
        eta: params.self_limitation,
        t_opt_k: tOptK,
        k_temp: kNative,
      });
    }

    if (params.include_r_selected) {
      species.push({
        id: n,
        is_r: true,
        albedo: params.r_albedo,
        r_max: params.r_growth_rate,
        gamma: params.r_mortality,
        eta: params.r_self_limitation,
        t_opt_k: params.r_t_opt_c + KELVIN_OFFSET,
        k_temp: 1.0 / (params.r_thermal_half_width * params.r_thermal_half_width),
      });
    }
    return species;
  }

  function computeDiagnostics(alphas, luminosity, params, species) {
    const n = alphas.length;
    let totalCover = 0.0;
    for (let i = 0; i < n; i++) totalCover += alphas[i];
    const x = Math.max(0.0, params.fertile_fraction - totalCover);

    let aP = x * params.bare_albedo;
    let rAlpha = 0.0;
    for (let i = 0; i < n; i++) {
      aP += alphas[i] * species[i].albedo;
      if (species[i].is_r) rAlpha = alphas[i];
    }

    const sL = params.solar_constant * luminosity;
    const fPlanet = sL * (1.0 - aP);
    const fBare = sL * (1.0 - params.bare_albedo);

    const tE4 = Math.max(1.0, fPlanet / SIGMA);
    const tE = Math.pow(tE4, 0.25);
    const tBare = Math.pow(Math.max(1.0, fBare / SIGMA), 0.25);

    const tG4 = Math.max(1.0, params.insulation_q * (aP - params.bare_albedo) + tE4);
    const tG = Math.pow(tG4, 0.25);

    let fBio = 0.0;
    let pMet = 0.0;
    let grossProd = 0.0;
    let sigmaHeat = x * (SIGMA * tG4 - sL * (1.0 - params.bare_albedo)) / tG;
    let nativeCover = 0.0;
    let rCover = 0.0;

    for (let i = 0; i < n; i++) {
      const aI = alphas[i];
      const sp = species[i];
      const tI4 = Math.max(1.0, params.insulation_q * (aP - sp.albedo) + tE4);
      const tI = Math.pow(tI4, 0.25);
      const dt = tI - sp.t_opt_k;
      const beta = Math.max(0.0, 1.0 - sp.k_temp * dt * dt);
      const absI = sL * (1.0 - sp.albedo);

      const xEff = sp.is_r ? x : Math.max(0.0, x - params.r_interference * rAlpha);
      const prodI = aI * xEff * sp.r_max * beta;

      fBio += aI * absI;
      grossProd += prodI;
      pMet += prodI * absI;
      sigmaHeat += aI * (SIGMA * tI4 - absI) / tI;

      if (sp.is_r) rCover += aI;
      else nativeCover += aI;
    }

    const livingThresh = Math.max(1e-3, 5.0 * params.seed_floor);
    let livingSum = 0.0;
    let richness = 0;
    for (let i = 0; i < n; i++) {
      if (alphas[i] > livingThresh) {
        livingSum += alphas[i];
        richness++;
      }
    }

    let hShannon = 0.0;
    let nEff = 0.0;
    if (livingSum > 0.0) {
      for (let i = 0; i < n; i++) {
        if (alphas[i] > livingThresh) {
          const pI = alphas[i] / livingSum;
          hShannon -= pI * Math.log(pI);
        }
      }
      nEff = Math.exp(hShannon);
    }

    return {
      luminosity: luminosity,
      t_surface_c: tE - KELVIN_OFFSET,
      t_bare_c: tBare - KELVIN_OFFSET,
      delta_t_c: tE - tBare,
      albedo_planet: aP,
      f_bio: fBio,
      f_planet: fPlanet,
      f_bare: fBare,
      p_met: pMet,
      gross_prod: grossProd,
      sigma_heat_mw: sigmaHeat * 1000.0,
      total_abundance: totalCover,
      native_abundance: nativeCover,
      r_abundance: rCover,
      bare_fraction: x,
      shannon_h: hShannon,
      n_eff: nEff,
      richness: richness,
      alphas: alphas.slice(),
    };
  }

  function derivatives(alphas, luminosity, params, species, rActive) {
    const n = alphas.length;
    let totalCover = 0.0;
    for (let i = 0; i < n; i++) totalCover += alphas[i];
    const x = Math.max(0.0, params.fertile_fraction - totalCover);

    let aP = x * params.bare_albedo;
    let rAlpha = 0.0;
    for (let i = 0; i < n; i++) {
      aP += alphas[i] * species[i].albedo;
      if (species[i].is_r) rAlpha = alphas[i];
    }

    const tE4 = Math.max(1.0, (params.solar_constant * luminosity * (1.0 - aP)) / SIGMA);
    const out = new Array(n);

    for (let i = 0; i < n; i++) {
      const sp = species[i];
      if (sp.is_r && !rActive) {
        out[i] = 0.0;
        continue;
      }
      const aI = alphas[i];
      const tI4 = Math.max(1.0, params.insulation_q * (aP - sp.albedo) + tE4);
      const tI = Math.pow(tI4, 0.25);
      const dt = tI - sp.t_opt_k;
      const beta = Math.max(0.0, 1.0 - sp.k_temp * dt * dt);

      const xEff = sp.is_r ? x : Math.max(0.0, x - params.r_interference * rAlpha);
      const mortality = sp.gamma + sp.eta * aI;
      out[i] = aI * (xEff * sp.r_max * beta - mortality);
    }
    return out;
  }

  function rk4Step(alphas, luminosity, dt, params, species, rActive, applySeedFloor, extirpationThresh) {
    const n = alphas.length;
    const k1 = derivatives(alphas, luminosity, params, species, rActive);
    const y2 = new Array(n);
    for (let i = 0; i < n; i++) y2[i] = Math.max(0.0, alphas[i] + 0.5 * dt * k1[i]);
    const k2 = derivatives(y2, luminosity, params, species, rActive);
    const y3 = new Array(n);
    for (let i = 0; i < n; i++) y3[i] = Math.max(0.0, alphas[i] + 0.5 * dt * k2[i]);
    const k3 = derivatives(y3, luminosity, params, species, rActive);
    const y4 = new Array(n);
    for (let i = 0; i < n; i++) y4[i] = Math.max(0.0, alphas[i] + dt * k3[i]);
    const k4 = derivatives(y4, luminosity, params, species, rActive);

    const nxt = new Array(n);
    let total = 0.0;
    for (let i = 0; i < n; i++) {
      let v = alphas[i] + (dt / 6.0) * (k1[i] + 2.0 * k2[i] + 2.0 * k3[i] + k4[i]);
      if (species[i].is_r && !rActive) {
        v = 0.0;
      } else if (applySeedFloor) {
        if (v < params.seed_floor) v = params.seed_floor;
      } else {
        if (v < extirpationThresh) v = 0.0;
      }
      nxt[i] = v;
      total += v;
    }

    if (total > params.fertile_fraction) {
      const scale = params.fertile_fraction / total;
      for (let i = 0; i < n; i++) nxt[i] *= scale;
    }
    return nxt;
  }

  function runLuminositySweep(overrides, opts) {
    const params = mergeParams(overrides);
    const cfg = Object.assign(
      { l_min: 0.55, l_max: 1.75, steps: 121, settle_time: 120.0, dt: 0.2, continuation: true },
      opts || {}
    );
    const species = buildSpecies(params);
    const nSp = species.length;
    let alphas = new Array(nSp).fill(0.02 / Math.max(1, params.n_species));
    if (params.include_r_selected) alphas[nSp - 1] = 0.01;

    const nSub = Math.round(cfg.settle_time / cfg.dt);
    const results = new Array(cfg.steps);

    for (let idx = 0; idx < cfg.steps; idx++) {
      const lum = cfg.l_min + (cfg.l_max - cfg.l_min) * idx / (cfg.steps - 1);
      if (!cfg.continuation) {
        alphas = new Array(nSp).fill(0.02 / Math.max(1, params.n_species));
        if (params.include_r_selected) alphas[nSp - 1] = 0.01;
      }
      for (let s = 0; s < nSub; s++) {
        alphas = rk4Step(alphas, lum, cfg.dt, params, species, true, true, 0.0);
      }
      results[idx] = computeDiagnostics(alphas, lum, params, species);
    }
    return { params: params, species: species, rows: results };
  }

  function runTimeEvolution(overrides, opts) {
    const params = mergeParams(overrides);
    const cfg = Object.assign(
      {
        l_start: 0.82,
        l_end: 1.45,
        t_max: 240.0,
        dt: 0.2,
        sample_every: 5,
        r_introduce_t: 40.0,
        r_initial_cover: 0.02,
        l_ramp_start: 95.0,
        allow_extirpation: true,
      },
      opts || {}
    );
    const species = buildSpecies(params);
    const nNative = params.n_species;
    const tBareInit =
      Math.pow((params.solar_constant * cfg.l_start * (1.0 - params.bare_albedo)) / SIGMA, 0.25) -
      KELVIN_OFFSET;

    let alphas;
    if (tBareInit > 38.0) {
      let wSum = 0.0;
      const w = new Array(nNative);
      for (let i = 0; i < nNative; i++) {
        w[i] = (i + 1) * (i + 1);
        wSum += w[i];
      }
      alphas = w.map(function (v) { return (0.60 * v) / wSum; });
    } else {
      alphas = new Array(nNative).fill(0.02 / nNative);
    }
    if (params.include_r_selected) alphas.push(0.0);

    const nSteps = Math.round(cfg.t_max / cfg.dt);
    const results = [];
    let rIntroduced = false;
    const extThresh = cfg.allow_extirpation ? params.extirpation_thresh : 0.0;

    for (let step = 0; step <= nSteps; step++) {
      const t = step * cfg.dt;
      let lum;
      if (cfg.l_end === null || cfg.l_end === undefined || t <= cfg.l_ramp_start) {
        lum = cfg.l_start;
      } else {
        const frac = Math.min(1.0, (t - cfg.l_ramp_start) / Math.max(1e-6, cfg.t_max - cfg.l_ramp_start));
        lum = cfg.l_start + frac * (cfg.l_end - cfg.l_start);
      }

      if (params.include_r_selected && !rIntroduced && t >= cfg.r_introduce_t) {
        rIntroduced = true;
        alphas[alphas.length - 1] = cfg.r_initial_cover;
        let total = 0.0;
        for (let i = 0; i < alphas.length; i++) total += alphas[i];
        if (total > params.fertile_fraction) {
          const scale = (params.fertile_fraction - cfg.r_initial_cover) / Math.max(1e-9, total - cfg.r_initial_cover);
          for (let i = 0; i < nNative; i++) alphas[i] *= scale;
        }
      }

      if (step % cfg.sample_every === 0) {
        const diag = computeDiagnostics(alphas, lum, params, species);
        diag.time = Math.round(t * 1000) / 1000;
        results.push(diag);
      }

      if (step < nSteps) {
        alphas = rk4Step(
          alphas,
          lum,
          cfg.dt,
          params,
          species,
          rIntroduced,
          !cfg.allow_extirpation,
          extThresh
        );
      }
    }
    return { params: params, species: species, rows: results };
  }

  return {
    DEFAULT_PARAMS: DEFAULT_PARAMS,
    mergeParams: mergeParams,
    buildSpecies: buildSpecies,
    computeDiagnostics: computeDiagnostics,
    runLuminositySweep: runLuminositySweep,
    runTimeEvolution: runTimeEvolution,
  };
});

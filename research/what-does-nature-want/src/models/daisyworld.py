"""
Multi-Species Daisyworld — Calibrated Reference ODE Model
Endless Ecosystems, Paper 1: "What Does Nature Want?"

Extends Watson & Lovelock (1983) from 2 species to N species across an albedo
spectrum on a well-mixed (non-spatial) domain, with:
  1. Mild conspecific self-limitation (eta = 0.06) enabling stable multi-species
     coexistence while strictly conserving global fertile space x = 1 - sum(a_i).
     Setting N=2, eta=0 recovers Watson & Lovelock (1983) identically.
  2. An optional r-selected fast-colonizing opportunist (higher intrinsic growth
     rate, minimal conspecific self-thinning, asymmetric shading/interference,
     fixed dark albedo, higher turnover / narrower thermal tolerance) to test
     whether opportunists maximize power transiently while collapsing biodiversity
     and long-term resilience.
  3. Two operating modes:
     - Luminosity Sweep: steady-state profiles across solar luminosity L in [0.55, 1.75]
     - Time Evolution: dynamic integration over t in [0, 240] at either fixed L or a
       warming forcing ramp (L: 0.82 -> 1.45), with timed r-selected introduction and
       realistic local extirpation below an Allee/discrete threshold (1e-5).
  4. Full thermodynamic & ecological telemetry:
     - Surface temperature T_s (deg C) vs. bare-ground radiative equilibrium T_bare (deg C)
     - Biologically absorbed solar flux F_bio (W/m^2)
     - Total planetary absorbed solar flux F_planet (W/m^2) vs. bare-ground F_bare (W/m^2)
     - Productive metabolic throughput / useful biological power P_met (W/m^2)
     - Radiative-convective entropy production sigma_heat (mW/m^2/K)
     - Total living abundance (0..1), native cover, and r-selected cover
     - Biodiversity: Shannon index H' (nats) and effective species count N_eff = exp(H')

Run directly to execute verification checks and export JSON/CSV artifacts to
01_WhatNatureWants/data/.
"""

from __future__ import annotations

import csv
import json
import math
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Dict, List, Optional

SIGMA = 5.670374419e-8  # Stefan-Boltzmann constant (W m^-2 K^-4)
KELVIN_OFFSET = 273.15


@dataclass(frozen=True)
class ModelParams:
    # Planetary radiation constants (Watson & Lovelock 1983)
    solar_constant: float = 917.0          # S (W m^-2)
    bare_albedo: float = 0.50              # A_g
    insulation_q: float = 2.06e9           # q (K^4)
    fertile_fraction: float = 1.0          # p

    # Native multi-species guild parameters
    n_species: int = 10                    # N native species across albedo spectrum
    albedo_min: float = 0.20               # Darkest native species albedo
    albedo_max: float = 0.80               # Brightest native species albedo
    t_opt_c: float = 22.5                  # Optimal growth temperature (deg C)
    thermal_half_width: float = 17.5       # Half-width of viable growth parabola (deg C)
    native_growth_rate: float = 1.0        # Intrinsic max growth rate
    native_mortality: float = 0.30         # Baseline mortality (W&L83 = 0.30)
    self_limitation: float = 0.06          # Mild conspecific crowding eta (0 => exact W&L83)
    seed_floor: float = 1e-4               # Dormant seedbank floor (used in equilibrium sweep)
    extirpation_thresh: float = 1e-5       # Local extinction threshold (used in closed time runs)

    # r-selected opportunist (monoculture) parameters
    include_r_selected: bool = False
    r_albedo: float = 0.28                 # Fixed dark-absorptive canopy albedo
    r_growth_rate: float = 1.90            # High intrinsic colonization rate
    r_mortality: float = 0.42              # Higher turnover / maintenance cost
    r_self_limitation: float = 0.01        # Clonal monoculture: minimal self-thinning
    r_t_opt_c: float = 23.5                # Slightly warm-biased optimum
    r_thermal_half_width: float = 13.0     # Narrower stress tolerance than diverse native guild
    r_interference: float = 0.35           # Asymmetric shading/smothering on native species


def build_species(params: ModelParams) -> List[Dict[str, float]]:
    """Construct list of native species (+ optional r-selected opportunist)."""
    species: List[Dict[str, float]] = []
    n = max(2, int(params.n_species))
    k_native = 1.0 / (params.thermal_half_width ** 2)
    t_opt_k = params.t_opt_c + KELVIN_OFFSET

    for i in range(n):
        frac = i / (n - 1)
        albedo = params.albedo_min + frac * (params.albedo_max - params.albedo_min)
        species.append({
            "id": i,
            "is_r": False,
            "albedo": albedo,
            "r_max": params.native_growth_rate,
            "gamma": params.native_mortality,
            "eta": params.self_limitation,
            "t_opt_k": t_opt_k,
            "k_temp": k_native,
        })

    if params.include_r_selected:
        species.append({
            "id": n,
            "is_r": True,
            "albedo": params.r_albedo,
            "r_max": params.r_growth_rate,
            "gamma": params.r_mortality,
            "eta": params.r_self_limitation,
            "t_opt_k": params.r_t_opt_c + KELVIN_OFFSET,
            "k_temp": 1.0 / (params.r_thermal_half_width ** 2),
        })
    return species


def compute_diagnostics(
    alphas: List[float],
    luminosity: float,
    params: ModelParams,
    species: List[Dict[str, float]],
) -> Dict[str, float]:
    """Compute radiative temperatures, energy fluxes, abundance, and biodiversity."""
    total_cover = sum(alphas)
    x = max(0.0, params.fertile_fraction - total_cover)

    a_p = x * params.bare_albedo
    r_alpha = 0.0
    for a_i, sp in zip(alphas, species):
        a_p += a_i * sp["albedo"]
        if sp["is_r"]:
            r_alpha = a_i

    s_l = params.solar_constant * luminosity
    f_planet = s_l * (1.0 - a_p)
    f_bare = s_l * (1.0 - params.bare_albedo)

    t_e4 = max(1.0, f_planet / SIGMA)
    t_e = t_e4 ** 0.25
    t_bare = max(1.0, f_bare / SIGMA) ** 0.25

    t_g4 = max(1.0, params.insulation_q * (a_p - params.bare_albedo) + t_e4)
    t_g = t_g4 ** 0.25

    f_bio = 0.0
    p_met = 0.0
    gross_prod = 0.0
    sigma_heat = x * (SIGMA * t_g4 - s_l * (1.0 - params.bare_albedo)) / t_g

    native_cover = 0.0
    r_cover = 0.0

    for a_i, sp in zip(alphas, species):
        t_i4 = max(1.0, params.insulation_q * (a_p - sp["albedo"]) + t_e4)
        t_i = t_i4 ** 0.25
        dt = t_i - sp["t_opt_k"]
        beta = max(0.0, 1.0 - sp["k_temp"] * dt * dt)
        abs_i = s_l * (1.0 - sp["albedo"])

        x_eff = x if sp["is_r"] else max(0.0, x - params.r_interference * r_alpha)
        prod_i = a_i * x_eff * sp["r_max"] * beta

        f_bio += a_i * abs_i
        gross_prod += prod_i
        p_met += prod_i * abs_i
        sigma_heat += a_i * (SIGMA * t_i4 - abs_i) / t_i

        if sp["is_r"]:
            r_cover += a_i
        else:
            native_cover += a_i

    living_thresh = max(1e-3, 5.0 * params.seed_floor)
    living = [a for a in alphas if a > living_thresh]
    living_sum = sum(living)
    if living_sum > 0.0:
        h_shannon = 0.0
        for a in living:
            p_i = a / living_sum
            h_shannon -= p_i * math.log(p_i)
        n_eff = math.exp(h_shannon)
        n_richness = len(living)
    else:
        h_shannon = 0.0
        n_eff = 0.0
        n_richness = 0

    return {
        "luminosity": round(luminosity, 5),
        "t_surface_c": round(t_e - KELVIN_OFFSET, 4),
        "t_bare_c": round(t_bare - KELVIN_OFFSET, 4),
        "delta_t_c": round(t_e - t_bare, 4),
        "albedo_planet": round(a_p, 5),
        "f_bio": round(f_bio, 4),
        "f_planet": round(f_planet, 4),
        "f_bare": round(f_bare, 4),
        "p_met": round(p_met, 4),
        "gross_prod": round(gross_prod, 5),
        "sigma_heat_mw": round(sigma_heat * 1000.0, 4),
        "total_abundance": round(total_cover, 5),
        "native_abundance": round(native_cover, 5),
        "r_abundance": round(r_cover, 5),
        "bare_fraction": round(x, 5),
        "shannon_h": round(h_shannon, 5),
        "n_eff": round(n_eff, 4),
        "richness": n_richness,
    }


def derivatives(
    alphas: List[float],
    luminosity: float,
    params: ModelParams,
    species: List[Dict[str, float]],
    r_active: bool = True,
) -> List[float]:
    """Compute d(alpha_i)/dt for all species."""
    total_cover = sum(alphas)
    x = max(0.0, params.fertile_fraction - total_cover)

    a_p = x * params.bare_albedo
    r_alpha = 0.0
    for a_i, sp in zip(alphas, species):
        a_p += a_i * sp["albedo"]
        if sp["is_r"]:
            r_alpha = a_i

    t_e4 = max(1.0, (params.solar_constant * luminosity * (1.0 - a_p)) / SIGMA)

    dadt: List[float] = []
    for a_i, sp in zip(alphas, species):
        if sp["is_r"] and not r_active:
            dadt.append(0.0)
            continue
        t_i4 = max(1.0, params.insulation_q * (a_p - sp["albedo"]) + t_e4)
        t_i = t_i4 ** 0.25
        dt = t_i - sp["t_opt_k"]
        beta = max(0.0, 1.0 - sp["k_temp"] * dt * dt)

        x_eff = x if sp["is_r"] else max(0.0, x - params.r_interference * r_alpha)
        mortality = sp["gamma"] + sp["eta"] * a_i
        dadt.append(a_i * (x_eff * sp["r_max"] * beta - mortality))
    return dadt


def rk4_step(
    alphas: List[float],
    luminosity: float,
    dt: float,
    params: ModelParams,
    species: List[Dict[str, float]],
    r_active: bool = True,
    apply_seed_floor: bool = True,
    extirpation_thresh: float = 0.0,
) -> List[float]:
    """Single 4th-order Runge-Kutta step with simplex conservation."""
    n = len(alphas)
    k1 = derivatives(alphas, luminosity, params, species, r_active)
    y2 = [max(0.0, alphas[i] + 0.5 * dt * k1[i]) for i in range(n)]
    k2 = derivatives(y2, luminosity, params, species, r_active)
    y3 = [max(0.0, alphas[i] + 0.5 * dt * k2[i]) for i in range(n)]
    k3 = derivatives(y3, luminosity, params, species, r_active)
    y4 = [max(0.0, alphas[i] + dt * k3[i]) for i in range(n)]
    k4 = derivatives(y4, luminosity, params, species, r_active)

    nxt = [
        alphas[i] + (dt / 6.0) * (k1[i] + 2.0 * k2[i] + 2.0 * k3[i] + k4[i])
        for i in range(n)
    ]

    for i, sp in enumerate(species):
        if sp["is_r"] and not r_active:
            nxt[i] = 0.0
        elif apply_seed_floor:
            if nxt[i] < params.seed_floor:
                nxt[i] = params.seed_floor
        else:
            if nxt[i] < extirpation_thresh:
                nxt[i] = 0.0

    total = sum(nxt)
    if total > params.fertile_fraction:
        scale = params.fertile_fraction / total
        nxt = [v * scale for v in nxt]
    return nxt


def run_luminosity_sweep(
    params: ModelParams,
    l_min: float = 0.55,
    l_max: float = 1.75,
    steps: int = 121,
    settle_time: float = 120.0,
    dt: float = 0.2,
    continuation: bool = True,
) -> List[Dict[str, float]]:
    """
    Sweep solar luminosity L from l_min to l_max and record steady-state diagnostics.
    Uses open seedbank (params.seed_floor) so dormant species can emerge as L enters
    their habitable window.
    """
    species = build_species(params)
    alphas = [0.02 / max(1, params.n_species) for _ in species]
    if params.include_r_selected:
        alphas[-1] = 0.01

    n_sub = int(round(settle_time / dt))
    results: List[Dict[str, float]] = []

    for idx in range(steps):
        lum = l_min + (l_max - l_min) * idx / (steps - 1)
        if not continuation:
            alphas = [0.02 / max(1, params.n_species) for _ in species]
            if params.include_r_selected:
                alphas[-1] = 0.01
        for _ in range(n_sub):
            alphas = rk4_step(
                alphas, lum, dt, params, species,
                r_active=True, apply_seed_floor=True,
            )
        diag = compute_diagnostics(alphas, lum, params, species)
        diag["alphas"] = [round(a, 5) for a in alphas]
        results.append(diag)

    return results


def run_time_evolution(
    params: ModelParams,
    l_start: float = 0.82,
    l_end: Optional[float] = 1.45,
    t_max: float = 240.0,
    dt: float = 0.2,
    sample_every: int = 5,
    r_introduce_t: float = 40.0,
    r_initial_cover: float = 0.02,
    l_ramp_start: float = 95.0,
    allow_extirpation: bool = True,
) -> List[Dict[str, float]]:
    """
    Integrate forward in time at fixed L (l_end=None) or under a warming solar forcing
    ramp from l_start to l_end beginning at l_ramp_start. When allow_extirpation=True,
    populations driven below params.extirpation_thresh are locally extirpated (no
    automatic resurrection), capturing land-use / invasion legacy effects.
    """
    species = build_species(params)
    n_native = params.n_species

    # For fixed high-L runs where bare ground exceeds 38C (hysteresis regime),
    # initialize from an established bright-biased canopy so invasion dynamics
    # can be explored across the full habitable luminosity range.
    t_bare_init = ((params.solar_constant * l_start * (1.0 - params.bare_albedo)) / SIGMA) ** 0.25 - KELVIN_OFFSET
    if t_bare_init > 38.0:
        weights = [(i + 1) ** 2 for i in range(n_native)]
        w_sum = sum(weights)
        alphas = [0.60 * w / w_sum for w in weights]
    else:
        alphas = [0.02 / n_native for _ in range(n_native)]

    if params.include_r_selected:
        alphas.append(0.0)

    n_steps = int(round(t_max / dt))
    results: List[Dict[str, float]] = []
    r_introduced = False
    ext_thresh = params.extirpation_thresh if allow_extirpation else 0.0

    for step in range(n_steps + 1):
        t = step * dt
        if l_end is None or t <= l_ramp_start:
            lum = l_start
        else:
            frac = min(1.0, (t - l_ramp_start) / max(1e-6, t_max - l_ramp_start))
            lum = l_start + frac * (l_end - l_start)

        if params.include_r_selected and (not r_introduced) and t >= r_introduce_t:
            r_introduced = True
            alphas[-1] = r_initial_cover
            total = sum(alphas)
            if total > params.fertile_fraction:
                scale = (params.fertile_fraction - r_initial_cover) / max(1e-9, total - r_initial_cover)
                for i in range(n_native):
                    alphas[i] *= scale

        if step % sample_every == 0:
            diag = compute_diagnostics(alphas, lum, params, species)
            diag["time"] = round(t, 3)
            diag["alphas"] = [round(a, 5) for a in alphas]
            results.append(diag)

        if step < n_steps:
            alphas = rk4_step(
                alphas,
                lum,
                dt,
                params,
                species,
                r_active=r_introduced,
                apply_seed_floor=(not allow_extirpation),
                extirpation_thresh=ext_thresh,
            )

    return results


def write_csv(path: Path, rows: List[Dict[str, float]], exclude_keys: Tuple[str, ...] = ("alphas",)) -> None:
    if not rows:
        return
    keys = [k for k in rows[0].keys() if k not in exclude_keys]
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=keys)
        writer.writeheader()
        for row in rows:
            writer.writerow({k: row[k] for k in keys})


def export_verified_artifacts() -> None:
    """Run calibrated experiments, run sanity assertions, and export JSON/CSV artifacts."""
    data_dir = Path(__file__).resolve().parents[2] / "data"
    data_dir.mkdir(parents=True, exist_ok=True)

    # 1. Verification check: Classic Watson & Lovelock (1983) N=2, eta=0
    p_wl = ModelParams(n_species=2, albedo_min=0.25, albedo_max=0.75, self_limitation=0.0)
    wl_sweep = run_luminosity_sweep(p_wl, l_min=0.55, l_max=1.75, steps=121)
    wl_viable = [r for r in wl_sweep if r["total_abundance"] > 0.05]
    assert 0.68 <= wl_viable[0]["luminosity"] <= 0.75, "W&L83 lower habitable bound mismatch"
    assert 1.50 <= wl_viable[-1]["luminosity"] <= 1.65, "W&L83 upper habitable bound mismatch"
    wl_mean_t = sum(r["t_surface_c"] for r in wl_viable) / len(wl_viable)
    assert 20.0 <= wl_mean_t <= 25.0, f"W&L83 mean T_s out of range: {wl_mean_t}"

    # 2. Multi-species sweeps for N = 2, 5, 10, 20 (native and + r-selected)
    sweep_summary: Dict[str, object] = {
        "default_params": asdict(ModelParams()),
        "wl83_check": {
            "l_min_viable": wl_viable[0]["luminosity"],
            "l_max_viable": wl_viable[-1]["luminosity"],
            "mean_t_surface_c": round(wl_mean_t, 2),
        },
        "sweeps": {},
    }

    sweep_n10_combined: List[Dict[str, float]] = []
    for n in [2, 5, 10, 20]:
        for r_inc in [False, True]:
            key = f"n{n}_{'invaded' if r_inc else 'native'}"
            p = ModelParams(n_species=n, include_r_selected=r_inc)
            rows = run_luminosity_sweep(p, l_min=0.55, l_max=1.75, steps=121)
            viable = [r for r in rows if r["total_abundance"] > 0.05]
            sweep_summary["sweeps"][key] = {
                "n_species": n,
                "include_r_selected": r_inc,
                "l_min_viable": viable[0]["luminosity"] if viable else None,
                "l_max_viable": viable[-1]["luminosity"] if viable else None,
                "mean_t_surface_c": round(sum(r["t_surface_c"] for r in viable) / len(viable), 2),
                "max_t_surface_c": round(max(r["t_surface_c"] for r in viable), 2),
                "mean_f_bio": round(sum(r["f_bio"] for r in viable) / len(viable), 2),
                "max_f_bio": round(max(r["f_bio"] for r in viable), 2),
                "mean_p_met": round(sum(r["p_met"] for r in viable) / len(viable), 2),
                "max_p_met": round(max(r["p_met"] for r in viable), 2),
                "mean_abundance": round(sum(r["total_abundance"] for r in viable) / len(viable), 3),
                "mean_shannon_h": round(sum(r["shannon_h"] for r in viable) / len(viable), 3),
                "mean_n_eff": round(sum(r["n_eff"] for r in viable) / len(viable), 2),
                "max_r_abundance": round(max(r["r_abundance"] for r in viable), 3),
            }
            if n == 10:
                for row in rows:
                    tagged = dict(row)
                    tagged["scenario"] = "r_selected" if r_inc else "native"
                    sweep_n10_combined.append(tagged)

    # 3. Time-evolution warming ramp (N=10, L: 0.82 -> 1.45, r-invader at t=40, ramp at t=95)
    p_nat = ModelParams(n_species=10, include_r_selected=False)
    p_inv = ModelParams(n_species=10, include_r_selected=True)
    ts_nat = run_time_evolution(p_nat, l_start=0.82, l_end=1.45, t_max=240.0, r_introduce_t=40.0, l_ramp_start=95.0)
    ts_inv = run_time_evolution(p_inv, l_start=0.82, l_end=1.45, t_max=240.0, r_introduce_t=40.0, l_ramp_start=95.0)

    time_combined: List[Dict[str, float]] = []
    for scenario, series in [("native", ts_nat), ("r_selected", ts_inv)]:
        for row in series:
            tagged = dict(row)
            tagged["scenario"] = scenario
            time_combined.append(tagged)

    # Integrated (cumulative mean) energy capture over full warming trajectory
    ramp_summary = {
        "l_start": 0.82,
        "l_end": 1.45,
        "r_introduce_t": 40.0,
        "l_ramp_start": 95.0,
        "t_max": 240.0,
        "native": {
            "mean_f_bio": round(sum(r["f_bio"] for r in ts_nat) / len(ts_nat), 2),
            "mean_p_met": round(sum(r["p_met"] for r in ts_nat) / len(ts_nat), 2),
            "peak_f_bio": round(max(r["f_bio"] for r in ts_nat), 2),
            "peak_p_met": round(max(r["p_met"] for r in ts_nat), 2),
            "end_t_surface_c": ts_nat[-1]["t_surface_c"],
            "end_abundance": ts_nat[-1]["total_abundance"],
            "end_shannon_h": ts_nat[-1]["shannon_h"],
        },
        "r_selected": {
            "mean_f_bio": round(sum(r["f_bio"] for r in ts_inv) / len(ts_inv), 2),
            "mean_p_met": round(sum(r["p_met"] for r in ts_inv) / len(ts_inv), 2),
            "peak_f_bio": round(max(r["f_bio"] for r in ts_inv), 2),
            "peak_p_met": round(max(r["p_met"] for r in ts_inv), 2),
            "min_shannon_h_post_invasion": round(min(r["shannon_h"] for r in ts_inv if r["time"] >= 45.0), 3),
            "end_t_surface_c": ts_inv[-1]["t_surface_c"],
            "end_abundance": ts_inv[-1]["total_abundance"],
            "end_shannon_h": ts_inv[-1]["shannon_h"],
        },
    }
    sweep_summary["warming_ramp_n10"] = ramp_summary

    # 4. Reference checkpoints for JS parity verification
    # Pick exact points from N=10 sweep and N=10 warming ramp
    n10_nat_sweep = [r for r in sweep_n10_combined if r["scenario"] == "native"]
    n10_inv_sweep = [r for r in sweep_n10_combined if r["scenario"] == "r_selected"]
    checkpoints = {
        "sweep_n10_native_L080": next(r for r in n10_nat_sweep if abs(r["luminosity"] - 0.80) < 1e-4),
        "sweep_n10_native_L110": next(r for r in n10_nat_sweep if abs(r["luminosity"] - 1.10) < 1e-4),
        "sweep_n10_invaded_L080": next(r for r in n10_inv_sweep if abs(r["luminosity"] - 0.80) < 1e-4),
        "sweep_n10_invaded_L110": next(r for r in n10_inv_sweep if abs(r["luminosity"] - 1.10) < 1e-4),
        "ramp_n10_invaded_t80": next(r for r in ts_inv if abs(r["time"] - 80.0) < 1e-4),
        "ramp_n10_invaded_t140": next(r for r in ts_inv if abs(r["time"] - 140.0) < 1e-4),
        "ramp_n10_invaded_t220": next(r for r in ts_inv if abs(r["time"] - 220.0) < 1e-4),
        "ramp_n10_native_t220": next(r for r in ts_nat if abs(r["time"] - 220.0) < 1e-4),
    }

    (data_dir / "daisyworld_sweep_summary.json").write_text(
        json.dumps(sweep_summary, indent=2), encoding="utf-8"
    )
    (data_dir / "daisyworld_reference_checks.json").write_text(
        json.dumps(checkpoints, indent=2), encoding="utf-8"
    )
    write_csv(data_dir / "daisyworld_sweep_n10.csv", sweep_n10_combined)
    write_csv(data_dir / "daisyworld_time_ramp_n10.csv", time_combined)

    print("Verification passed & artifacts written to:", data_dir)
    print("\n--- W&L83 Baseline Check ---")
    print(json.dumps(sweep_summary["wl83_check"], indent=2))
    print("\n--- Multi-Species Sweep Summary ---")
    for k, v in sweep_summary["sweeps"].items():
        print(
            f"  {k:12s}: L=[{v['l_min_viable']:.2f},{v['l_max_viable']:.2f}] "
            f"| mean T_s={v['mean_t_surface_c']:4.1f}C (max {v['max_t_surface_c']:4.1f}C) "
            f"| mean F_bio={v['mean_f_bio']:5.1f} (max {v['max_f_bio']:5.1f}) "
            f"| max P_met={v['max_p_met']:5.1f} | cov={v['mean_abundance']:.3f} "
            f"| mean H'={v['mean_shannon_h']:.2f} (N_eff={v['mean_n_eff']:.1f})"
        )
    print("\n--- Warming Ramp N=10 (L: 0.82 -> 1.45, r-invader at t=40, ramp at t=95) ---")
    print(json.dumps(ramp_summary, indent=2))


if __name__ == "__main__":
    export_verified_artifacts()

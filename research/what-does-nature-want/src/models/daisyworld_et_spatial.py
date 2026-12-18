"""
Spatial Multi-Species Daisyworld v2 — Evapotranspiration + 2D Local Heat Diffusion
Endless Ecosystems, Paper 1: "What Does Nature Want?"

Preserves v1 (daisyworld.py) untouched. Models a flat 56m x 56m landscape
(1 m^2 per cell, 3,136 cells) coupling:
  1. Terrestrial surface energy balance (Monteith & Unsworth; Luvall & Holbo 1989):
       F_abs(x,y) = S * L * (1 - A(x,y))
       W_met(x,y) = r_i * beta_i(T(x,y)) * F_abs(x,y)
       LE(x,y)    = lambda_ET_i * beta_i(T(x,y)) * F_abs(x,y)   [ET proportional to metabolic work]
       T_rad(x,y) = T_air(L) + (F_abs(x,y) - LE(x,y)) / h_eff
  2. Local 2D heat diffusion on the 1 m^2 grid via exact separable 2D Gaussian kernel
     convolution (Green's function of dT/dt = kappa * nabla^2 T, sigma_m = 1.5 m,
     Neumann reflective boundaries).
  3. Clear specialist metabolic profiles spanning a thermal-ET successional gradient
     (Species 1 = coolest climax / highest ET .. Species 12 = warmest pioneer).
     Subsets (N = 2, 5) draw from the same 12-species pool so reduced biodiversity
     leaves explicit unfilled niche gaps along the facilitation cascade.
  4. Local 8-neighbor dispersal + mild Janzen-Connell conspecific negative density
     dependence, producing emergent patch clustering, microclimate cooling halos,
     and biodiverse old-growth plateaus.

Run directly to verify and export JSON/CSV artifacts to 01_WhatNatureWants/data/.
"""

from __future__ import annotations

import csv
import json
import math
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple


def mulberry32(seed: int):
    a = seed & 0xFFFFFFFF

    def rng() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = ((a ^ (a >> 15)) * (1 | a)) & 0xFFFFFFFF
        t = (t + (((t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF)) ^ t
        t &= 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return rng


@dataclass(frozen=True)
class SpatialParams:
    # Spatial lattice (1 m x 1 m per cell => 56m x 56m = 0.31 ha plot)
    grid_side: int = 56
    cell_size_m: float = 1.0

    # Terrestrial surface energy balance (daytime growing-season mid-latitude)
    solar_constant: float = 680.0          # S (W m^-2) daytime solar irradiance
    bare_albedo: float = 0.30              # Bare dry soil albedo
    t_air_base_c: float = 16.5             # Ambient air temperature at L = 1.0 (deg C)
    t_air_slope_c: float = 15.0            # Ambient air response to solar forcing (deg C / unit L)
    h_eff: float = 21.0                    # Radiative + convective conductance (W m^-2 K^-1)
    diffusion_sigma_m: float = 1.5         # 2D Gaussian heat diffusion length (meters/step)
    thermal_relaxation: float = 0.55       # Per-step relaxation toward diffused equilibrium

    # Specialist metabolic niche profiles (12-niche thermal-ET gradient)
    n_species: int = 12
    pool_size: int = 12
    t_niche_cool_c: float = 22.0           # Coolest climax specialist optimum (deg C)
    t_niche_warm_c: float = 38.0           # Warmest pioneer specialist optimum (deg C)
    niche_half_width_c: float = 6.2        # Calibrated overlap half-width (0% N=12 collapse across 10 seeds)
    albedo_cool: float = 0.14              # Dark mature canopy (maximizes solar exergy capture)
    albedo_warm: float = 0.25              # Lighter sun-tolerant pioneer foliage
    et_cool: float = 0.82                  # Mature climax evaporative fraction (strong cooling)
    et_warm: float = 0.42                  # Pioneer evaporative fraction (initial facilitation)
    growth_cool: float = 1.50              # Climax local growth vigor inside its thermal niche
    growth_warm: float = 1.15              # Pioneer colonization vigor
    mortality_base: float = 0.035          # Natural canopy gap mortality per step
    mortality_jc: float = 0.14             # Local Janzen-Connell conspecific density dependence
    mortality_stress: float = 0.55         # Rapid mortality outside thermal niche (1 - beta)^2
    seed_rain: float = 0.016               # Regional background propagule pressure
    local_dispersal: float = 1.45          # 8-neighbor local spread weight


def build_species_pool(params: SpatialParams) -> List[Dict[str, float]]:
    """Build the canonical 12-species non-overlapping/specialist metabolic gradient."""
    pool_n = params.pool_size
    span = params.t_niche_warm_c - params.t_niche_cool_c
    w = params.niche_half_width_c
    k_temp = 1.0 / (w * w)
    pool: List[Dict[str, float]] = []

    for i in range(pool_n):
        frac = i / max(1, pool_n - 1)
        pool.append({
            "pool_idx": i,
            "t_opt_c": round(params.t_niche_cool_c + frac * span, 3),
            "half_width_c": w,
            "k_temp": k_temp,
            "albedo": round(params.albedo_cool + frac * (params.albedo_warm - params.albedo_cool), 4),
            "lambda_et": round(params.et_cool + frac * (params.et_warm - params.et_cool), 4),
            "r_max": round(params.growth_cool + frac * (params.growth_warm - params.growth_cool), 4),
        })
    return pool


def select_species(params: SpatialParams) -> List[Dict[str, float]]:
    """
    Select N species as a strictly nested functional subset from the 12-species pool:
      - N = 2:  Species 4 & 8 (pool indices 3, 7; T_opt = 26.4C, 32.2C)
      - N = 5:  Species 2, 4, 6, 8, 10 (pool indices 1, 3, 5, 7, 9; T_opt = 23.5C..35.1C)
      - N = 12: Species 1..12 (full 22.0C..38.0C gradient)
    """
    pool = build_species_pool(params)
    n = max(2, min(params.pool_size, int(params.n_species)))
    if n == params.pool_size:
        idxs = list(range(params.pool_size))
    elif n == 5:
        idxs = [1, 3, 5, 7, 9]
    elif n == 2:
        idxs = [3, 7]
    else:
        idxs = [round(i * (params.pool_size - 1) / (n - 1)) for i in range(n)]
    return [dict(pool[idx], id=k) for k, idx in enumerate(idxs)]


def make_gaussian_kernel_1d(sigma_cells: float) -> Tuple[List[float], int]:
    """Normalized 1D Gaussian kernel truncated at 3*sigma."""
    if sigma_cells <= 0.05:
        return [1.0], 0
    radius = max(1, int(math.ceil(3.0 * sigma_cells)))
    inv2s2 = 1.0 / (2.0 * sigma_cells * sigma_cells)
    weights = [math.exp(-(d * d) * inv2s2) for d in range(-radius, radius + 1)]
    total = sum(weights)
    return [w / total for w in weights], radius


def diffuse_2d_gaussian(
    field: List[float],
    side: int,
    kernel: List[float],
    radius: int,
) -> List[float]:
    """Separable 2D Gaussian heat diffusion with Neumann (reflective/clamped) boundaries."""
    if radius == 0:
        return list(field)
    m = side * side
    tmp = [0.0] * m
    out = [0.0] * m
    k_len = len(kernel)

    for y in range(side):
        row_off = y * side
        for x in range(side):
            acc = 0.0
            for k in range(k_len):
                xx = x + k - radius
                if xx < 0:
                    xx = 0
                elif xx >= side:
                    xx = side - 1
                acc += field[row_off + xx] * kernel[k]
            tmp[row_off + x] = acc

    for y in range(side):
        row_off = y * side
        for x in range(side):
            acc = 0.0
            for k in range(k_len):
                yy = y + k - radius
                if yy < 0:
                    yy = 0
                elif yy >= side:
                    yy = side - 1
                acc += tmp[yy * side + x] * kernel[k]
            out[row_off + x] = acc
    return out


def run_spatial_simulation(
    params: SpatialParams,
    l_start: float = 1.00,
    l_end: Optional[float] = None,
    steps: int = 300,
    ramp_start: int = 60,
    seed: int = 42,
    record_grids: bool = False,
) -> Dict[str, object]:
    """
    Run the 56m x 56m spatial ecosystem simulation with metabolic evapotranspiration
    and 2D Gaussian local heat diffusion.
    """
    side = params.grid_side
    m = side * side
    species = select_species(params)
    n_sp = len(species)
    rng = mulberry32(seed + n_sp * 131)

    sigma_cells = params.diffusion_sigma_m / params.cell_size_m
    kernel, radius = make_gaussian_kernel_1d(sigma_cells)

    t_air_0 = params.t_air_base_c + params.t_air_slope_c * (l_start - 1.0)
    f_bare_0 = params.solar_constant * l_start * (1.0 - params.bare_albedo)
    t_bare_0 = t_air_0 + f_bare_0 / params.h_eff

    occ = [255] * m
    temp = [t_bare_0] * m

    # Initial 2% pioneer seeding across the 56m x 56m plot
    for idx in range(m):
        if rng() < 0.02:
            occ[idx] = int(rng() * n_sp)

    nb_offsets = [(-1, -1), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1)]
    rows: List[Dict[str, float]] = []
    occ_frames: List[List[int]] = []
    temp_frames: List[List[float]] = []

    for step in range(steps + 1):
        if l_end is None or step <= ramp_start:
            lum = l_start
        else:
            frac = min(1.0, (step - ramp_start) / max(1, steps - ramp_start))
            lum = l_start + frac * (l_end - l_start)

        s_l = params.solar_constant * lum
        t_air = params.t_air_base_c + params.t_air_slope_c * (lum - 1.0)
        f_bare = s_l * (1.0 - params.bare_albedo)
        t_bare_c = t_air + f_bare / params.h_eff

        # 1. Local radiative + metabolic ET balance & 2D Gaussian heat diffusion
        t_rad = [0.0] * m
        f_bio_sum = 0.0
        f_planet_sum = 0.0
        le_sum = 0.0
        w_met_sum = 0.0
        counts = [0] * n_sp

        for idx in range(m):
            sp_id = occ[idx]
            t_loc = temp[idx]
            if sp_id == 255:
                f_abs = f_bare
                le = 0.0
            else:
                sp = species[sp_id]
                counts[sp_id] += 1
                f_abs = s_l * (1.0 - sp["albedo"])
                dt_c = t_loc - sp["t_opt_c"]
                beta = max(0.0, 1.0 - sp["k_temp"] * dt_c * dt_c)
                w_met = sp["r_max"] * beta * f_abs
                le = sp["lambda_et"] * beta * f_abs
                f_bio_sum += f_abs
                le_sum += le
                w_met_sum += w_met
            f_planet_sum += f_abs
            t_rad[idx] = t_air + (f_abs - le) / params.h_eff

        t_diff = diffuse_2d_gaussian(t_rad, side, kernel, radius)
        rel = params.thermal_relaxation
        for idx in range(m):
            temp[idx] = (1.0 - rel) * temp[idx] + rel * t_diff[idx]

        # 2. Aggregate diagnostics
        mean_t = sum(temp) / m
        var_t = sum((t - mean_t) ** 2 for t in temp) / m
        sigma_t = math.sqrt(max(0.0, var_t))

        living_total = sum(counts)
        total_abundance = living_total / m
        if living_total > 0:
            h_sh = 0.0
            rich = 0
            for c in counts:
                if c > 0:
                    rich += 1
                    p_i = c / living_total
                    h_sh -= p_i * math.log(p_i)
            n_eff = math.exp(h_sh)
        else:
            h_sh = 0.0
            n_eff = 0.0
            rich = 0

        rows.append({
            "step": step,
            "time": step * 2.0,
            "luminosity": round(lum, 4),
            "t_surface_c": round(mean_t, 3),
            "t_bare_c": round(t_bare_c, 3),
            "delta_t_c": round(mean_t - t_bare_c, 3),
            "sigma_t_c": round(sigma_t, 3),
            "f_bio": round(f_bio_sum / m, 2),
            "f_planet": round(f_planet_sum / m, 2),
            "f_bare": round(f_bare, 2),
            "le_flux": round(le_sum / m, 2),
            "w_met": round(w_met_sum / m, 2),
            "total_abundance": round(total_abundance, 4),
            "shannon_h": round(h_sh, 4),
            "n_eff": round(n_eff, 3),
            "richness": rich,
            "alphas": [round(c / m, 4) for c in counts],
        })

        if record_grids:
            occ_frames.append(list(occ))
            temp_frames.append([round(t, 2) for t in temp])

        if step == steps:
            break

        # 3. Spatial colonization, dispersal, and mortality
        nxt_occ = list(occ)
        for y in range(side):
            row_off = y * side
            for x in range(side):
                idx = row_off + x
                sp_id = occ[idx]
                t_loc = temp[idx]

                if sp_id != 255:
                    sp = species[sp_id]
                    dt_c = t_loc - sp["t_opt_c"]
                    beta = max(0.0, 1.0 - sp["k_temp"] * dt_c * dt_c)
                    same = 0
                    for dx, dy in nb_offsets:
                        nx = x + dx
                        ny = y + dy
                        if 0 <= nx < side and 0 <= ny < side and occ[ny * side + nx] == sp_id:
                            same += 1
                    p_die = (
                        params.mortality_base
                        + params.mortality_jc * (same / 8.0)
                        + params.mortality_stress * ((1.0 - beta) ** 2)
                    )
                    if rng() < p_die:
                        nxt_occ[idx] = 255
                else:
                    weights = [0.0] * n_sp
                    for dx, dy in nb_offsets:
                        nx = x + dx
                        ny = y + dy
                        if 0 <= nx < side and 0 <= ny < side:
                            nb_sp = occ[ny * side + nx]
                            if nb_sp != 255:
                                weights[nb_sp] += params.local_dispersal / 8.0

                    total_w = 0.0
                    for s_i in range(n_sp):
                        sp = species[s_i]
                        dt_c = t_loc - sp["t_opt_c"]
                        beta = max(0.0, 1.0 - sp["k_temp"] * dt_c * dt_c)
                        if beta > 0.0:
                            w_eff = (weights[s_i] + params.seed_rain / n_sp) * sp["r_max"] * beta
                            weights[s_i] = w_eff
                            total_w += w_eff
                        else:
                            weights[s_i] = 0.0

                    if total_w > 0.0 and rng() < (1.0 - math.exp(-total_w)):
                        pick = rng() * total_w
                        acc = 0.0
                        chosen = n_sp - 1
                        for s_i in range(n_sp):
                            acc += weights[s_i]
                            if pick <= acc:
                                chosen = s_i
                                break
                        nxt_occ[idx] = chosen

        occ = nxt_occ

    return {
        "params": asdict(params),
        "species": species,
        "rows": rows,
        "occ_frames": occ_frames if record_grids else None,
        "temp_frames": temp_frames if record_grids else None,
    }


def write_csv(path: Path, rows: List[Dict[str, float]]) -> None:
    keys = [k for k in rows[0].keys() if k != "alphas"]
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        for r in rows:
            w.writerow({k: r[k] for k in keys})


def export_verified_artifacts() -> None:
    data_dir = Path(__file__).resolve().parents[2] / "data"
    data_dir.mkdir(parents=True, exist_ok=True)

    summary = {"params": asdict(SpatialParams()), "species_pool": build_species_pool(SpatialParams()), "runs": {}}
    checks = {}

    for mode, ls, le in [("steady", 0.94, None), ("warming", 0.86, 1.14)]:
        for n in [2, 5, 12]:
            p = SpatialParams(n_species=n)
            res = run_spatial_simulation(p, l_start=ls, l_end=le, steps=300, ramp_start=60, seed=42)
            rows = res["rows"]
            v = rows[60:]
            key = f"{mode}_n{n}"
            summary["runs"][key] = {
                "mode": mode,
                "n_species": n,
                "mean_t_surface_c": round(sum(r["t_surface_c"] for r in v) / len(v), 2),
                "end_t_surface_c": rows[-1]["t_surface_c"],
                "end_delta_t_c": rows[-1]["delta_t_c"],
                "mean_sigma_t_c": round(sum(r["sigma_t_c"] for r in v) / len(v), 2),
                "mean_f_bio": round(sum(r["f_bio"] for r in v) / len(v), 2),
                "mean_le_flux": round(sum(r["le_flux"] for r in v) / len(v), 2),
                "mean_w_met": round(sum(r["w_met"] for r in v) / len(v), 2),
                "mean_abundance": round(sum(r["total_abundance"] for r in v) / len(v), 3),
                "end_abundance": rows[-1]["total_abundance"],
                "mean_shannon_h": round(sum(r["shannon_h"] for r in v) / len(v), 3),
            }
            if n in (2, 12):
                checks[f"{key}_s150"] = rows[150]
                checks[f"{key}_s300"] = rows[300]
            if n == 12:
                write_csv(data_dir / f"daisyworld_v2_{mode}_n12.csv", rows)

    # Sanity assertions: under warming, N=2 (Sp 4, 8) dies off while N=12 adapts to a new cool stable state
    assert summary["runs"]["warming_n2"]["end_abundance"] < 0.05
    assert summary["runs"]["warming_n12"]["end_abundance"] > 0.70
    assert summary["runs"]["warming_n12"]["end_t_surface_c"] < summary["runs"]["warming_n2"]["end_t_surface_c"] - 6.0

    (data_dir / "daisyworld_v2_spatial_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    (data_dir / "daisyworld_v2_spatial_checks.json").write_text(json.dumps(checks, indent=2), encoding="utf-8")
    print("v2 Spatial ET + 2D Heat Diffusion verification PASSED. Artifacts exported to:", data_dir)
    for k, v in summary["runs"].items():
        print(
            f"  {k:12s}: mean T_s={v['mean_t_surface_c']:4.1f}C (end {v['end_t_surface_c']:4.1f}C, dT={v['end_delta_t_c']:+5.1f}C) "
            f"| F_bio={v['mean_f_bio']:5.1f} | LE={v['mean_le_flux']:5.1f} | W_met={v['mean_w_met']:5.1f} "
            f"| cov={v['mean_abundance']:.3f} | H'={v['mean_shannon_h']:.2f}"
        )


if __name__ == "__main__":
    export_verified_artifacts()

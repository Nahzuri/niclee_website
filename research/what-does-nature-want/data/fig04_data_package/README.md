# Paper 1 — Figure 4 Complete Data Package
**Regional AlphaEarth Foundations 10 m Three-Vector Succession, 6-Class Segmentation & Full-Region 1 m Meta/WRI Individual Tree Crown Atlas (Central Virginia, 2017–2025)**

This self-contained data package archives the complete GIS rasters, vector layers, spreadsheets, Light/Dark imagery plates, and machine-readable JSON outputs backing **Figure 4**, **Figure 4b**, and **Figure 4c** of *What Does Nature Want?* (*Endless Ecosystems*, 2026).

---

## Study Footprint & Coordinate Reference System
- **Spatial extent:** Two contiguous UTM Zone 17N AlphaEarth Foundations tiles (`north_cville` + `south_cumb`), covering **`13,421.8 km²`** total footprint (**`13,287.4 km²`** valid non-water/non-core-urban land across EPA Level III Ecoregion 45 Piedmont, Charlottesville, Northern Piedmont, and Blue Ridge / Shenandoah NP).
- **UTM Bounding Box (`EPSG:32617`):** `xmin = 663,840 m`, `ymin = 4,096,000 m`, `xmax = 745,760 m`, `ymax = 4,259,840 m` (`81.92 × 163.84 km`, approx. `37.00°N–38.45°N`, `79.16°W–78.18°W`).
- **Temporal windows:** `2017–2025` AlphaEarth Foundations 64-D annual embeddings (`10 m` native) validated against `2013–2026` summer Landsat 8/9 C2 L2 surface temperature ($\Delta\text{LST}$ relative to mature Piedmont hardwood controls), NDVI, NDMI, and NBR, paired with the **Meta / WRI Global 1 m Canopy Height Model** (`alsgedi_global_v6_float`, `13.42 billion` 1 m pixels).
- **Light & Dark Color Scales:**
  - **Light Mode (White Page):** Crameri **`bam`** diverging white-centered palette (pink `−` ↔ pure `#FFFFFF` neutral ↔ green `+`) and pure `#FFFFFF` neutral background on all 6-class and 1 m crown maps.
  - **Dark Mode (Black Page):** Crameri **`vanimo`** diverging black-centered palette (luminous pink `−` ↔ `#0E0E0E` neutral ↔ vivid green `+`) and `#0E0E0E` neutral background on all 6-class and 1 m crown maps.

---

## Key Regional Findings (6-Class & 19.49 Million Tree Crown Census)

| Class ID | Forest Succession Regime | 10 m Segmented Area | Region Share | Watershed-Segmented 1 m Crowns | Crown Canopy Area | Mean Crown Diam | Mean Treetop Height | Internal $\sigma_H$ |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| `1` | **Clear-cut recovering** | `509.2 km²` | `3.83%` | `623,385` | `239.0 km²` | `19.7 m` | `11.49 m` | `2.35 m` |
| `2` | **Clear-cut not recovering** | `779.1 km²` | `5.86%` | `1,833,609` | `605.8 km²` | `18.8 m` | `13.84 m` | `2.26 m` |
| `3` | **Developing forest** (orthogonal V2) | `1,014.6 km²` | `7.64%` | `2,081,863` | `902.9 km²` | `21.2 m` | `12.75 m` | `2.41 m` |
| `4` | **Simplifying forest** (standing stress) | `148.1 km²` | `1.11%` | `267,976` | `140.8 km²` | `23.8 m` | `16.48 m` | `2.39 m` |
| `5` | **Mature stable** (equilibrium core) | `3,782.1 km²` | `28.46%` | `7,459,563` | `3,949.8 km²` | `23.9 m` | `17.14 m` | `2.30 m` |
| `6` | **Departure from mature** | `538.7 km²` | `4.05%` | `920,276` | `432.6 km²` | `22.4 m` | `15.49 m` | `2.50 m` |
| `0` | Neutral / non-forest / edge trees | `6,515.6 km²` | `49.04%` | `6,307,338` | `2,160.7 km²` | `18.9 m` | `12.65 m` | `2.14 m` |
| **Total** | **Central Virginia Footprint** | **`13,287.4 km²`** | **`100.0%`** | **`19,494,010`** | **`8,431.6 km²`** | — | — | — |

---

## Package Contents

### 1. `spreadsheets/`
- **`fig04_regional_alphaearth_analysis.xlsx`** — 8-tab native Excel workbook:
  1. `Summary_Overview` — Regional trajectory balance, Piedmont vs. Blue Ridge split, and 34-bin velocity score histogram.
  2. `Zone_and_Distance` — ESA WorldCover 2021 zone breakdown and Euclidean building-distance bands (`15–100 m` through `> 2000 m`).
  3. `Geospatial_PCA` — Standardized 20,000-pixel PCA (`PC1 = 30.2%`, `PC2 = 22.0%`) and Pearson $r$ / Cohen's $d$ across 7 geospatial covariates.
  4. `Showcase_Decadal_2013_2026` — 14-year annual Landsat `NDVI`, `NDMI`, `LST`, and $\Delta\text{LST}$ time series for the 4 Fig 4 showcase sites.
  5. `Top_Patches_Regional_Built` — Regional Top 5 `+/−` and `15–100 m` Built-Adjacent Collar Top 5 `+/−` patches.
  6. `Three_Vector_Succession` — 64-D geometry & LOO cross-validation for `V1` (Clear-Cut), `V2` (Developing `⊥`), and `V3` (Mature Stability), regional `km²` balances, and all 12 Landsat-validated showcase sites.
  7. `Six_Class_Segmentation` — Full mutually exclusive 6-category forest segmentation statistics (`km²`, `%`, Piedmont vs. Blue Ridge, elevation, slope, CHM, building distance, light/dark hex swatches).
  8. `Meta_1m_Crown_Census` — Exact `19,494,010`-crown watershed census (`13.42B` 1 m pixels), canopy area, mean crown diameter, treetop height, internal $\sigma_H$, and all 6 native 1 m showcase windows.
- **`csv/`** — 15 clean flat CSV tables mirroring every workbook tab (including `meta_1m_crown_height_histograms.csv` for 0–44 m treetop height curves across all 6 classes).

### 2. `gis_rasters/` (All Georeferenced GeoTIFFs, `EPSG:32617` North-Up)
- **Regional 80 m grids (`1024 × 2048 px`, aligned pixel-for-pixel):**
  - `central_va_ae_signed_velocity_80m.tif` (Float32 signed recovery velocity)
  - `central_va_ae_vanimo_rgb_80m.tif` (RGBA Crameri `vanimo`, black neutral)
  - `central_va_ae_bam_light_rgb_80m.tif` (RGBA Crameri `bam`, white neutral)
  - `central_va_6class_segmentation_80m.tif` (Float32 class codes `0–6`)
  - `central_va_6class_light_rgb_80m.tif` (RGBA 6-class light palette on white)
  - `central_va_dem_80m.tif` (Float32 USGS 3DEP DEM, meters)
  - `central_va_canopy_height_80m.tif` (Float32 LANDFIRE 2024 CHM, meters)
- **Regional 32 m & 64 m Meta 1 m Crown Mosaics (`5120 × 2560 px` / `2560 × 1280 px`):**
  - `central_va_meta_chm_32m.tif` (Float32 mean Meta/WRI 1 m canopy height, meters)
  - `central_va_crown_6class_32m.tif` (Float32 crown-majority 6-class segmentation `0–6`)
  - `central_va_crown_6class_light_rgb_64m.tif` (RGBA 6-class segmented canopy on pure white)
- **`showcase_10m_geotiffs/`** — 4 native **10 m** (`240 × 240 px`) Float32 velocity GeoTIFFs.
- **`canopy_1m_showcase_geotiffs/`** — 12 native **1.0 m** (`1024 × 1024 px = 1.05 km²`) GeoTIFFs (paired `_meta_chm_1m.tif` + `_crown_6class_1m.tif` for all 6 canonical forest regimes).

### 3. `vectors/` (`EPSG:4326` GeoJSON + SVG Overlay)
- `showcase_sites_4.geojson`, `three_vector_showcase_12.geojson`, `canopy_1m_showcase_6.geojson`
- `regional_top10_patches.geojson`, `built_adjacent_top10_patches.geojson`
- `ae_reference_sites.geojson`, `epa_ecoregion45_va.geojson`, `va_roads_rivers_svg_overlay.json`

### 4. `imagery/` (41 Light & Dark Print-Ready PNG Plates)
- Root: Fig 4 horizontal `bam` (white) & `vanimo` (black) regional plates + 16 showcase crops (`2017_rgb`, `2025_rgb`, `bam`, `vanimo`).
- `three_vectors/`: `v1_clearcut`, `v2_developing`, `v3_mature_stability` horizontal plates in both `bam` (white light) and `vanimo` (black dark).
- `six_class/`: `six_class_{light,dark}_horiz.png` (10 m) and `regional_crowns_6class_{light,dark}_horiz.png` (Meta 1 m crowns).
- `canopy_1m_showcases/`: 12 native 1 m (`1024 × 1024 px`) individual tree crown plates (`_light.png` and `_dark.png`).

### 5. `json/` (8 Complete Machine-Readable Archives)
- `fig04_regional_alphaearth.json`, `ae_reference_signatures.json`, `piedmont_ae_top_sites.json`, `built_adjacent_ae_top_sites.json`
- `ae_three_regime_signatures.json`, `ae_three_vectors_validated.json`, `ae_six_class_segmentation.json`, `ae_canopy_1m_summary.json`

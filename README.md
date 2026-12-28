# Milky Way 3D — Interactive Galactic & Planetary Map

**Live WebGL2 App:** https://n0d3xt-max.github.io/milky-way-3d/

An interactive, real-scale **1:1 parsec WebGL2 / Three.js 3D map of the Milky Way Galaxy**, bridging 100,000 light-years of galactic structure seamlessly down to individual planetary surfaces, moons, asteroid belts, and planetary ring systems using a 64-bit Galactocentric floating-origin architecture.

## Highlights

- **Real Astronomical Catalogs**
  - **109,401 HYG v4.1 catalog stars** in true Galactocentric 3D coordinates (`parsecs`) with spectral classification filters and multi-wavelength modes (*Optical, Near-IR, Hα / Radio, Gamma-Ray*).
  - **6,400+ confirmed NASA Exoplanet Archive worlds** with 3D procedural & textured planetary systems, Kopparapu circumstellar habitable zones, and Hill-stable exomoon systems.
  - **Volumetric 3D Nebulae, Black Holes & Pulsars** — ray-marched & curl-noise 3D deep-sky reconstructions (Crab Nebula M1, Orion M42, Pillars of Creation M16, Ring M57, Helix, Carina, Veil, Cassiopeia A, Sagittarius A* relativistic black hole lensing, and millisecond/crab pulsars).
- **Astrophysical Solar System & Exoplanetary Orreries**
  - **Multi-Scale 3D Asteroid Belts & Collisional Dust:** 170,000+ solar-illuminated craggy asteroid impostors, 6,000+ tumbling 3D polygonal rock boulders (`InstancedMesh`), anisotropic Mie-scattering 3D dust clouds, Kirkwood mean-motion resonance gaps, asteroid family bands, the **Hilda 3:2 dynamical triangle**, live **Jupiter L4/L5 Trojan tadpole swarms**, and the **Kuiper Belt / Scattered Disk** (plus observed ALMA/JWST debris disks around Fomalhaut, Vega, ε Eridani, τ Ceti, β Pictoris, HD 69830, and HR 8799).
  - **All Confirmed Ringed Worlds:** Physically distinct 3D ring sheets, 3D particle clouds, and real-time planet-cast night shadows for **Saturn** (crystalline water-ice D–E rings), **Jupiter** (3D Lorentz-puffed Donut Halo, Main & Gossamer silicate dust rings), **Uranus** (97.8°-tilted 13 dark carbon/tholin & blue water-ice μ rings), **Neptune** (tholin rings & 5 clumpy Adams Ring Arcs), **10199 Chariklo** (twin *Oiapoque* & *Chuí* rings), **Haumea**, **50000 Quaoar** (beyond-Roche *Q1R* & *Q2R* rings), and cold giant exoplanets.
  - **Live Astrophysics Controls (`PHYSICS` HUD):**
    - **`Zodiacal Light`**: Full $4\pi$ 3D spherical F-corona & oblate cometary/micrometeoroid particle cloud ($n(r) \propto r^{-1.3}$).
    - **`60.2° Ecliptic`**: Tilts the Solar System to the true North Ecliptic Pole ($l = 96.38^\circ, b = +29.81^\circ$) relative to the Milky Way disk and aligns transiting exoplanet systems edge-on to Earth's line of sight.
    - **`Strict Optical`**: Switches live from IR/scale-enhanced visualization to strict $1/r^2$ solar flux radiometry, tenuous dust optical depth $\tau$, and true physical rock angular scale.
- **Optional Wayland Live Desktop Wallpaper (`wallpaper/`)**
  - Native C++17 / Qt6 WebEngine + `LayerShellQt` live interactive wallpaper wrapper for Linux/Wayland desktops.

## Quick Start (Web App)

```bash
./run-web.sh
# Or on hybrid-GPU Linux laptops (forces discrete GPU):
./run-web-dgpu.sh
```

Then open **http://127.0.0.1:8765/** in a WebGL2-capable browser.

## Refreshing Astronomical Catalog Data (Optional)

Pre-packed catalog binaries/JSONs are included in `web/data/`. To re-fetch the latest HYG v4.1 and NASA Exoplanet Archive TAP tables:

```bash
python3 scripts/fetch_data.py
```

## Building the Wayland Wallpaper (Optional)

Requires `cmake`, `qt6-base`, `qt6-webengine`, and `layer-shell-qt`:

```bash
cmake -S wallpaper -B wallpaper/build
cmake --build wallpaper/build -j
./run-wallpaper.sh
```

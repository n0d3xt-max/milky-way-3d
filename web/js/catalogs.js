import * as THREE from "../vendor/three.module.min.js";
import { SUN_GAL, SOL_PLANETS } from "./constants.js";
import { layers, scene, state } from "./scene.js";
import { makeStarFieldMaterial, makeExoplanetMarkerMaterial } from "./shaders.js";
import { buildDSOLayer } from "./galaxy.js";
import { loadNebulaCatalog } from "./nebula/NebulaCatalog.js";
import { NebulaManager } from "./nebula/NebulaManager.js";

export function getStarRadiusScale(sys) {
  if (sys.host === "Sol") return 1.0;
  if (sys.stype === "White Dwarf") return 0.04;
  if (sys.stype === "Supergiant") return 3.2;
  if (sys.stype === "Red Giant") return 1.85;
  if (sys.stype === "Wolf-Rayet") return 1.9;
  if (sys.stype === "Blue Giant (O/B)") return 1.6;
  const teff = sys.teff || 5200;
  return teff < 3600 ? 0.25 : teff < 4800 ? 0.68 : teff > 7500 ? 1.6 : 1.0;
}

export function planetColorFromProps(p) {
  if (p.color && p.host === "Sol") return p.color;
  const r = p.rade || 1.5;
  const per = p.orbper || 30;
  if (r > 6.0) return per < 10 ? "#fb7185" : "#fdba74";
  if (r > 2.2) return "#67e8f9";
  if (per < 5) return "#fca5a5";
  return "#60a5fa";
}

export function buildPlanetarySystemsIndex() {
  const systems = [
    {
      host: "Sol",
      kind: "star",
      pos: SUN_GAL.clone(),
      color: "#fde68a",
      teff: 5778,
      planets: SOL_PLANETS.map((p) => ({ ...p, x: SUN_GAL.x, y: SUN_GAL.y, z: SUN_GAL.z })),
    },
  ];

  const byHost = new Map();
  for (const p of state.exoplanets) {
    const key = p.host || p.name;
    if (!byHost.has(key)) {
      byHost.set(key, {
        host: key,
        kind: "star",
        pos: new THREE.Vector3(p.x, p.y, p.z),
        color: p.color || "#93c5fd",
        teff: p.teff || 5200,
        planets: [],
      });
    }
    byHost.get(key).planets.push(p);
  }
  for (const sys of byHost.values()) {
    sys.planets.sort((a, b) => (a.orbper || 99999) - (b.orbper || 99999));
    systems.push(sys);
  }

  const CLASS_COLORS = {
    "Blue Giant (O/B)": "#60a5fa",
    "Red Giant": "#fb923c",
    "Supergiant": "#f87171",
    "White Dwarf": "#e0f2fe",
    "Wolf-Rayet": "#c084fc",
  };

  const planckColorFromTeff = (teff) => {
    const t = THREE.MathUtils.clamp(teff || 5500, 1800, 40000) / 100;
    let r, g, b;
    if (t <= 66) {
      r = 255;
      g = Math.min(255, Math.max(0, 99.4708025861 * Math.log(t) - 161.1195681661));
      b = t <= 19 ? 0 : Math.min(255, Math.max(0, 138.5177312231 * Math.log(t - 10) - 305.0447927307));
    } else {
      r = Math.min(255, Math.max(0, 329.698727446 * Math.pow(t - 60, -0.1332047592)));
      g = Math.min(255, Math.max(0, 288.1221695283 * Math.pow(t - 60, -0.0755148492)));
      b = 255;
    }
    return `#${new THREE.Color(r / 255, g / 255, b / 255).getHexString()}`;
  };

  // Also add all named/notable HYG stars without known exoplanets so every star renders in 3D when zoomed in
  for (const s of state.namedStars) {
    if (s.name === "Sol" || byHost.has(s.name)) continue;
    const teff = s.teff || (s.stype === "Blue Giant (O/B)" ? 18000 : s.stype === "Red Giant" ? 3600 : s.stype === "White Dwarf" ? 14000 : s.stype === "Wolf-Rayet" ? 32000 : 5500);
    const colHex = s.color || planckColorFromTeff(teff) || CLASS_COLORS[s.stype] || "#fde68a";
    systems.push({
      host: s.name,
      kind: "star",
      stype: s.stype,
      pos: new THREE.Vector3(s.x, s.y, s.z),
      color: colHex,
      teff,
      planets: [],
    });
  }

  // Add Black Holes, Pulsars/Magnetars & Star Clusters for 3D close-up rendering (Nebulae are owned by NebulaManager)
  for (const d of state.deepSky) {
    if (d.category !== "black_hole" && d.category !== "pulsar" && d.category !== "cluster") continue;
    systems.push({
      host: d.name,
      kind: d.category,
      subtype: d.subtype,
      pos: new THREE.Vector3(d.x, d.y, d.z),
      color: d.category === "black_hole" ? "#f97316" : d.category === "pulsar" ? "#34d399" : "#fde047",
      teff: 12000,
      planets: [],
    });
  }

  state.planetarySystems = systems;
}

async function fetchOrThrow(url) {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${url} (${resp.status} ${resp.statusText})`);
  }
  return resp;
}

export async function loadCatalogs() {
  const statsEl = document.getElementById("stats-line");
  try {
    const [starsResp, namedResp, exoResp, dsoResp, nebEntries] = await Promise.all([
      fetchOrThrow("./data/stars.bin"),
      fetchOrThrow("./data/stars_named.json"),
      fetchOrThrow("./data/exoplanets.json"),
      fetchOrThrow("./data/deep_sky.json"),
      loadNebulaCatalog("./data/nebulae.json").catch((err) => {
        console.warn("Nebula catalog load warning:", err);
        return [];
      }),
    ]);

    const [starsBuf, namedData, exoData, dsoData] = await Promise.all([
      starsResp.arrayBuffer(),
      namedResp.json(),
      exoResp.json(),
      dsoResp.json(),
    ]);

    state.namedStars = namedData;
    state.exoplanets = exoData;
    state.deepSky = dsoData;
    state.nebulaCatalog = nebEntries;

    const existingNames = new Set(state.deepSky.map((d) => d.name));
    for (const n of nebEntries) {
      if (!existingNames.has(n.name)) {
        state.deepSky.push({
          name: n.name,
          category: "nebula",
          subtype: n.type.toUpperCase() + (n.isHero ? " (Hero 3D Cloud)" : " (Procedural 3D)"),
          x: n.galPos.x,
          y: n.galPos.y,
          z: n.galPos.z,
          dist_pc: n.distancePc,
          note: n.note || "",
        });
      }
    }

    if (nebEntries.length > 0) {
      state.nebulaManager = new NebulaManager(scene);
      state.nebulaManager.setCatalog(nebEntries);
      window.dispatchEvent(new CustomEvent("nebula-catalog-ready", { detail: nebEntries }));
    }

    const stride = 20;
    const count = Math.floor(starsBuf.byteLength / stride);
    const dv = new DataView(starsBuf);
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const mags = new Float32Array(count);
    const classes = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const off = i * stride;
      positions[i * 3] = dv.getFloat32(off, true);
      positions[i * 3 + 1] = dv.getFloat32(off + 4, true);
      positions[i * 3 + 2] = dv.getFloat32(off + 8, true);
      colors[i * 3] = dv.getUint8(off + 12) / 255;
      colors[i * 3 + 1] = dv.getUint8(off + 13) / 255;
      colors[i * 3 + 2] = dv.getUint8(off + 14) / 255;
      mags[i] = dv.getUint8(off + 15) / 255;
      classes[i] = dv.getUint8(off + 16);
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    starGeo.setAttribute("aMag", new THREE.BufferAttribute(mags, 1));
    starGeo.setAttribute("aCls", new THREE.BufferAttribute(classes, 1));

    state.starMaterial = makeStarFieldMaterial(state.classMask);
    layers.stars.add(new THREE.Points(starGeo, state.starMaterial));
    state.catalogStars = { count, positions, colors, classes, mags };

    const exoPos = new Float32Array(state.exoplanets.length * 3);
    for (let i = 0; i < state.exoplanets.length; i++) {
      exoPos[i * 3] = state.exoplanets[i].x;
      exoPos[i * 3 + 1] = state.exoplanets[i].y;
      exoPos[i * 3 + 2] = state.exoplanets[i].z;
    }
    const exoGeo = new THREE.BufferGeometry();
    exoGeo.setAttribute("position", new THREE.BufferAttribute(exoPos, 3));
    layers.exoplanets.add(new THREE.Points(exoGeo, makeExoplanetMarkerMaterial()));

    buildDSOLayer(state.deepSky, "black_hole", 0xe879f9, 0);
    buildDSOLayer(state.deepSky, "pulsar", 0x34d399, 1);
    buildDSOLayer(state.deepSky, "nebula", 0xfb7185, 2);
    buildDSOLayer(state.deepSky, "cluster", 0xfde047, 3);

    buildPlanetarySystemsIndex();

    if (statsEl) {
      statsEl.textContent = `${count.toLocaleString()} stars · ${state.exoplanets.length.toLocaleString()} exoplanets · ${state.deepSky.length} exotic objects`;
    }
  } catch (err) {
    console.error("Failed to load galactic catalogs:", err);
    if (statsEl) {
      statsEl.textContent = "Catalog load failed — check console";
    }
  }
}

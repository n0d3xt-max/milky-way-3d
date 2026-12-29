import * as THREE from "../vendor/three.module.min.js";
import {
  AU_TO_PC,
  SUN_RADIUS_PC,
  PC_TO_LY,
  SUN_GAL,
  SGR_A_GAL,
  LANDMARKS,
} from "./constants.js";
import {
  bloomPass,
  canvas,
  camera,
  composer,
  controls,
  galToScene,
  isConstrainedGPU,
  layers,
  origin64,
  orreryGroup,
  renderer,
  setFloatingOrigin,
  state,
} from "./scene.js";
import { getStarRadiusScale } from "./catalogs.js";
import { getSystemOrreryQuaternion, syncOrreryVisuals, updateOrrery } from "./orrery.js";

const labelsLayer = document.getElementById("labels-layer");
const labelEls = LANDMARKS.map((lm) => {
  const el = document.createElement("div");
  el.className = `sky-label ${lm.cls}`;
  el.textContent = lm.text;
  labelsLayer.appendChild(el);
  return { ...lm, el };
});

const reticleEl = document.getElementById("reticle");
const inspector = document.getElementById("inspector");
const searchInput = document.getElementById("search-input");
const searchResults = document.getElementById("search-results");
let selectedObject = null;

const _labelVec = new THREE.Vector3();
const _pickProj = new THREE.Vector3();
const _pickWp = new THREE.Vector3();

export function updateLabelsAndReticle() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const isolated = (state.nebulaManager?.isolationFactor || 0) > 0.35;

  if (isolated) {
    labelsLayer.style.display = "none";
    reticleEl.classList.add("hidden");
    return;
  }

  if (layers.labels) {
    labelsLayer.style.display = "block";
    for (const item of labelEls) {
      galToScene(item.pos, _labelVec).project(camera);
      if (_labelVec.z > 1 || _labelVec.z < -1) {
        item.el.style.display = "none";
        continue;
      }
      const sx = (_labelVec.x * 0.5 + 0.5) * w;
      const sy = (-_labelVec.y * 0.5 + 0.5) * h;
      if (sx < -60 || sx > w + 60 || sy < -30 || sy > h + 30) {
        item.el.style.display = "none";
      } else {
        item.el.style.display = "block";
        item.el.style.left = `${sx}px`;
        item.el.style.top = `${sy}px`;
      }
    }
  } else {
    labelsLayer.style.display = "none";
  }

  if (state.selectedGalPos) {
    galToScene(state.selectedGalPos, _labelVec).project(camera);
    if (_labelVec.z > 1 || _labelVec.z < -1) {
      reticleEl.classList.add("hidden");
    } else {
      reticleEl.classList.remove("hidden");
      reticleEl.style.left = `${(_labelVec.x * 0.5 + 0.5) * w}px`;
      reticleEl.style.top = `${(-_labelVec.y * 0.5 + 0.5) * h}px`;
    }
  }
}

export function flyToGal(targetGalPos, camOffset, targetFov = 52) {
  const sceneTarget = galToScene(targetGalPos);
  state.flyAnim = {
    startCam: camera.position.clone(),
    endCam: sceneTarget.clone().add(camOffset),
    startTarget: controls.target.clone(),
    endTarget: sceneTarget.clone(),
    startFov: camera.fov,
    endFov: targetFov,
    t: 0,
  };
}

function getPortraitDistMult() {
  return Math.min(1.85, Math.max(1.0, 0.85 / Math.max(0.35, camera.aspect || 1)));
}

const presets = {
  galaxy: () => {
    state.preferredSystemHost = null;
    const pm = getPortraitDistMult();
    flyToGal(new THREE.Vector3(-1400, 0, 0), new THREE.Vector3(-9400, 11800, 16800).multiplyScalar(pm));
  },
  solar: () => {
    state.preferredSystemHost = "Sol";
    const solSys = state.planetarySystems.find((s) => s.host === "Sol") || { host: "Sol", kind: "star" };
    const off = new THREE.Vector3(-28 * AU_TO_PC, 22 * AU_TO_PC, 38 * AU_TO_PC).multiplyScalar(getPortraitDistMult());
    off.applyQuaternion(getSystemOrreryQuaternion(solSys));
    flyToGal(SUN_GAL, off);
  },
  center: () => {
    state.preferredSystemHost = "Sagittarius A*";
    flyToGal(SGR_A_GAL, new THREE.Vector3(-900, 600, 1200).multiplyScalar(getPortraitDistMult()));
  },
  kepler: () => {
    state.preferredSystemHost = null;
    flyToGal(new THREE.Vector3(-7650, 165, -720), new THREE.Vector3(-950, 480, 1100).multiplyScalar(getPortraitDistMult()));
  },
};

export function showInspector(type, item, isOrreryPlanet = false) {
  selectedObject = { type, item, isOrreryPlanet };
  closeMobileDrawers();
  const badge = document.getElementById("insp-type");
  const nameEl = document.getElementById("insp-name");
  const subEl = document.getElementById("insp-sub");
  const grid = document.getElementById("insp-details");

  const pos = new THREE.Vector3(item.x, item.y, item.z);
  state.selectedGalPos = pos;
  const distSunPc = pos.distanceTo(SUN_GAL);
  const distGalPc = pos.length();

  const rows = [];
  if (type === "moon") {
    badge.textContent = item.host === "Sol" ? "SOLAR SYSTEM SATELLITE" : "EXOMOON / SATELLITE";
    badge.className = "inspector-badge";
    nameEl.textContent = item.name;
    subEl.textContent = `Orbits: ${item.parentName || "—"} (${item.host || "—"})`;
    const distKm = item.a_km != null ? item.a_km : (item.orbitPc ? item.orbitPc / 3.240779289444365e-14 : null);
    rows.push(["Parent Planet", item.parentName || "—"]);
    rows.push(["Semi-Major Axis", distKm != null ? `${Math.round(distKm).toLocaleString()} km` : "—"]);
    rows.push(["Radius", item.rade != null ? `${item.rade} R⊕` : "—"]);
    rows.push(["Orbital Period", item.orbper != null ? `${Math.abs(item.orbper).toFixed(2)} d${item.orbper < 0 ? " (retro)" : ""}` : "—"]);
    rows.push(["Inclination", item.iDeg != null ? `${item.iDeg.toFixed(2)}°` : "—"]);
    rows.push(["Rotation", "Tidally Locked (1:1)"]);
  } else if (type === "exo") {
    badge.textContent = item.isAsteroid ? "SOLAR SYSTEM ASTEROID" : item.isDwarf ? "DWARF PLANET" : item.host === "Sol" ? "SOLAR SYSTEM PLANET" : "CONFIRMED EXOPLANET";
    badge.className = "inspector-badge";
    nameEl.textContent = item.name;
    subEl.textContent = `Host Star: ${item.host || "—"}`;
    const aAu = item.a_au || (item.orbper ? Math.pow(item.orbper / 365.25, 2 / 3) : null);
    rows.push(["Orbit (AU)", aAu != null ? `${aAu.toFixed(3)} AU` : "—"]);
    rows.push(["Dist (Sol)", `${distSunPc.toFixed(1)} pc (${(distSunPc * PC_TO_LY).toFixed(0)} ly)`]);
    rows.push(["Radius", item.rade != null ? `${item.rade} R⊕` : "—"]);
    rows.push(["Mass", item.masse != null ? `${item.masse} M⊕` : "—"]);
    rows.push(["Orbital Period", item.orbper != null ? `${item.orbper} d` : "—"]);
    if (item.ringSummary) rows.push(["Ring System", item.ringSummary]);
    if (item.ringComposition) rows.push(["Ring Makeup", item.ringComposition]);
    rows.push(["Method", item.method || "—"]);
    rows.push(["Discovered", item.year != null ? String(item.year) : "—"]);
    rows.push(["Host Temp", item.teff != null ? `${item.teff} K` : "—"]);
  } else if (type === "dso") {
    badge.textContent = item.subtype.toUpperCase();
    badge.className = "inspector-badge dso";
    nameEl.textContent = item.name;
    subEl.textContent = item.note;
    rows.push(["Dist (Sol)", `${distSunPc.toFixed(1)} pc (${(distSunPc * PC_TO_LY).toFixed(0)} ly)`]);
    rows.push(["Dist (Core)", `${distGalPc.toFixed(0)} pc`]);
    rows.push(["Category", item.category.replace("_", " ")]);
    rows.push(["Catalog", "Galactic DSO"]);
  } else {
    badge.textContent = (item.stype || "CATALOG STAR").toUpperCase();
    badge.className = "inspector-badge star";
    nameEl.textContent = item.name;
    subEl.textContent = item.hip ? `HIP ${item.hip}` : "HYG v4.1 Catalog";
    rows.push(["Dist (Sol)", `${distSunPc.toFixed(2)} pc (${(distSunPc * PC_TO_LY).toFixed(1)} ly)`]);
    rows.push(["Dist (Core)", `${distGalPc.toFixed(0)} pc`]);
    rows.push(["Spectral", item.spect || "—"]);
    rows.push(["Abs. Mag", item.absmag != null ? String(item.absmag) : "—"]);
  }

  grid.innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  inspector.classList.remove("hidden");
}

function getObjectViewDistance(type, item) {
  const pm = getPortraitDistMult();
  const hostKey = type === "exo" ? item.host : item.name;
  const sys = state.planetarySystems.find((s) => s.host === hostKey);
  if (sys && sys.planets.length > 0) {
    const maxAu = sys.planets.reduce((mx, p) => {
      const a = p.a_au || (p.orbper ? Math.pow(p.orbper / 365.25, 2 / 3) : 0.5);
      return Math.max(mx, a);
    }, 0.5);
    return { sys, dist: Math.max(1.8, maxAu * 1.65) * AU_TO_PC * 1.3 * pm };
  }
  if (sys) {
    const scale = sys.kind === "black_hole" ? 13.5 : sys.kind === "pulsar" ? 2.5 : sys.kind === "nebula" ? 20.0 : sys.kind === "cluster" ? 15.0 : getStarRadiusScale(sys) * 3.6;
    return { sys, dist: SUN_RADIUS_PC * scale * 1.12 * pm };
  }
  if (type === "dso") return { sys: null, dist: 320 * pm };
  return { sys: null, dist: SUN_RADIUS_PC * 3.6 * 1.12 * pm };
}

export function observeFromEarth(type, item, isOrreryPlanet = false) {
  const pm = getPortraitDistMult();
  if (type === "moon") {
    for (const pi of state.activePlanetItems) {
      const m = pi.moons?.find((mm) => mm.spec === item || mm.spec?.name === item.name);
      if (m) {
        const wp = new THREE.Vector3();
        m.mesh.getWorldPosition(wp);
        const galPos = wp.clone().add(origin64);
        const dir = galPos.clone().sub(SUN_GAL);
        if (dir.lengthSq() > 1e-24) {
          dir.normalize();
          const dist = Math.max(m.mRadius * 3.8 * pm, 1e-10);
          state.flyAnim = {
            startCam: camera.position.clone(),
            endCam: wp.clone().addScaledVector(dir, -dist),
            startTarget: controls.target.clone(),
            endTarget: wp.clone(),
            t: 0,
          };
          return;
        }
      }
    }
  }
  if (isOrreryPlanet) {
    const pItem = state.activePlanetItems.find((pi) => pi.planet === item || pi.planet.name === item.name);
    if (pItem) {
      orreryGroup.updateMatrixWorld(true);
      const wp = new THREE.Vector3();
      pItem.mesh.getWorldPosition(wp);
      const galPos = wp.clone().add(origin64);
      const dir = galPos.clone().sub(SUN_GAL);
      if (dir.lengthSq() > 1e-24) {
        dir.normalize();
        const dist = pItem.pRadius * (pItem.ringViewMult || 3.1) * pm;
        state.flyAnim = {
          startCam: camera.position.clone(),
          endCam: wp.clone().addScaledVector(dir, -dist),
          startTarget: controls.target.clone(),
          endTarget: wp.clone(),
          t: 0,
        };
        return;
      }
    }
  }
  const pos = new THREE.Vector3(item.x, item.y, item.z);
  const dir = pos.clone().sub(SUN_GAL);
  if (dir.lengthSq() < 1e-12) {
    flyToObject(type, item, isOrreryPlanet);
    return;
  }
  dir.normalize();
  const hostKey = type === "exo" ? item.host : item.name;
  state.preferredSystemHost = hostKey;
  if (type === "star" && !state.planetarySystems.some((s) => s.host === hostKey)) {
    state.planetarySystems.push({
      host: item.name,
      kind: "star",
      stype: item.stype,
      pos: pos.clone(),
      color: item.color || "#fde68a",
      teff: 5500,
      planets: [],
    });
  }
  const nebEntry = state.nebulaCatalog?.find((n) => n.name === item.name);
  if (nebEntry && state.nebulaManager) {
    const zoom = Number(document.getElementById("neb-zoom")?.value || 1.0);
    const pose = state.nebulaManager.getCameraPreset(nebEntry, "earth", zoom);
    const offset = pose.camGal.clone().sub(pose.targetGal);
    flyToGal(pose.targetGal, offset, pose.fov);
    return;
  }
  const { dist } = getObjectViewDistance(type, item);
  flyToGal(pos, dir.multiplyScalar(-dist));
}

export function flyToObject(type, item, isOrreryPlanet = false) {
  const pm = getPortraitDistMult();
  if (type === "moon") {
    for (const pi of state.activePlanetItems) {
      const m = pi.moons?.find((mm) => mm.spec === item || mm.spec?.name === item.name);
      if (m) {
        const wp = new THREE.Vector3();
        m.mesh.getWorldPosition(wp);
        const dist = Math.max(m.mRadius * 3.8 * pm, 1e-10);
        state.flyAnim = {
          startCam: camera.position.clone(),
          endCam: wp.clone().add(new THREE.Vector3(-dist * 0.65, dist * 0.35, dist * 0.85)),
          startTarget: controls.target.clone(),
          endTarget: wp.clone(),
          t: 0,
        };
        return;
      }
    }
  }
  if (isOrreryPlanet || (type === "exo" && state.activeSystem?.host === item.host)) {
    const prevCam = camera.position.clone();
    const prevTgt = controls.target.clone();
    if (type === "exo" && state.activeSystem?.host !== item.host && item.host) {
      state.preferredSystemHost = item.host;
      const sysPos = new THREE.Vector3(item.x, item.y, item.z);
      setFloatingOrigin(sysPos);
      prevCam.copy(camera.position);
      prevTgt.copy(controls.target);
      controls.target.set(0, 0, 0);
      updateOrrery(0);
    }
    const pItem = state.activePlanetItems.find((pi) => pi.planet === item || pi.planet.name === item.name);
    if (pItem) {
      orreryGroup.updateMatrixWorld(true);
      const wp = new THREE.Vector3();
      pItem.mesh.getWorldPosition(wp);
      camera.position.copy(prevCam);
      controls.target.copy(prevTgt);
      const dist = pItem.pRadius * (pItem.ringViewMult || 3.1) * pm;
      // Frame Uranus's 97.8 deg sideways rings slightly from front-oblique so the full vertical bullseye & shadow show
      const viewVec = pItem.planet.ringProfile === "uranus"
        ? new THREE.Vector3(-dist * 0.78, dist * 0.24, dist * 0.78)
        : new THREE.Vector3(-dist * 0.65, dist * 0.35, dist * 0.85);
      state.flyAnim = {
        startCam: prevCam,
        endCam: wp.clone().add(viewVec),
        startTarget: prevTgt,
        endTarget: wp.clone(),
        t: 0,
      };
      return;
    }
    camera.position.copy(prevCam);
    controls.target.copy(prevTgt);
  }
  const pos = new THREE.Vector3(item.x, item.y, item.z);
  const hostKey = type === "exo" ? item.host : item.name;
  state.preferredSystemHost = hostKey;
  let sys = state.planetarySystems.find((s) => s.host === hostKey);
  if (!sys && type === "star") {
    sys = {
      host: item.name,
      kind: "star",
      stype: item.stype,
      pos: pos.clone(),
      color: item.color || "#fde68a",
      teff: item.stype === "Blue Giant (O/B)" ? 18000 : item.stype === "Red Giant" ? 3600 : item.stype === "White Dwarf" ? 14000 : 5500,
      planets: [],
    };
    state.planetarySystems.push(sys);
  }
  const nebEntry = state.nebulaCatalog?.find((n) => n.name === item.name);
  if (nebEntry && state.nebulaManager) {
    const pose = state.nebulaManager.getCameraPreset(nebEntry, "side90");
    const offset = pose.camGal.clone().sub(pose.targetGal);
    flyToGal(pose.targetGal, offset, pose.fov);
    return;
  }
  let offset;
  if (sys && sys.planets.length > 0) {
    const maxAu = sys.planets.reduce((mx, p) => {
      const a = p.a_au || (p.orbper ? Math.pow(p.orbper / 365.25, 2 / 3) : 0.5);
      return Math.max(mx, a);
    }, 0.5);
    const viewPc = Math.max(1.8, maxAu * 1.65) * AU_TO_PC * pm;
    offset = new THREE.Vector3(-viewPc * 0.7, viewPc * 0.55, viewPc * 0.95);
    offset.applyQuaternion(getSystemOrreryQuaternion(sys));
  } else if (sys) {
    const scale = sys.kind === "black_hole" ? 13.5 : sys.kind === "pulsar" ? 2.5 : sys.kind === "nebula" ? 20.0 : sys.kind === "cluster" ? 15.0 : getStarRadiusScale(sys) * 3.6;
    const dist = SUN_RADIUS_PC * scale * pm;
    offset = sys.kind === "black_hole"
      ? new THREE.Vector3(-dist * 0.65, dist * 0.22, dist * 0.95)
      : new THREE.Vector3(-dist * 0.65, dist * 0.35, dist * 0.85);
  } else if (type === "dso") {
    offset = new THREE.Vector3(-180, 110, 240).multiplyScalar(pm);
  } else {
    const dist = SUN_RADIUS_PC * 3.6 * pm;
    offset = new THREE.Vector3(-dist * 0.65, dist * 0.35, dist * 0.85);
  }
  flyToGal(pos, offset);
}

export function pickObjectAt(clientX, clientY) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  let best = null;
  const pickRadius = window.matchMedia("(pointer: coarse)").matches ? 34 : 22;
  let bestDist2 = pickRadius * pickRadius;

  if (orreryGroup.visible) {
    for (const item of state.activePlanetItems) {
      if (item.moons) {
        for (const m of item.moons) {
          m.mesh.getWorldPosition(_pickWp).project(camera);
          if (_pickWp.z > 1 || _pickWp.z < -1) continue;
          const d2 = ((_pickWp.x * 0.5 + 0.5) * w - clientX) ** 2 + ((-_pickWp.y * 0.5 + 0.5) * h - clientY) ** 2;
          if (d2 < bestDist2) {
            bestDist2 = d2;
            best = { type: "moon", item: m.spec, isOrreryPlanet: true };
          }
        }
      }
      item.mesh.getWorldPosition(_pickWp).project(camera);
      if (_pickWp.z > 1 || _pickWp.z < -1) continue;
      const d2 = ((_pickWp.x * 0.5 + 0.5) * w - clientX) ** 2 + ((-_pickWp.y * 0.5 + 0.5) * h - clientY) ** 2;
      if (d2 < bestDist2) {
        bestDist2 = d2;
        best = { type: "exo", item: item.planet, isOrreryPlanet: true };
      }
    }
  }

  for (const d of state.deepSky) {
    _pickProj.set(d.x, d.y, d.z).sub(origin64).project(camera);
    if (_pickProj.z > 1 || _pickProj.z < -1) continue;
    const d2 = ((_pickProj.x * 0.5 + 0.5) * w - clientX) ** 2 + ((-_pickProj.y * 0.5 + 0.5) * h - clientY) ** 2;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      best = { type: "dso", item: d };
    }
  }

  for (const p of state.exoplanets) {
    _pickProj.set(p.x, p.y, p.z).sub(origin64).project(camera);
    if (_pickProj.z > 1 || _pickProj.z < -1) continue;
    const d2 = ((_pickProj.x * 0.5 + 0.5) * w - clientX) ** 2 + ((-_pickProj.y * 0.5 + 0.5) * h - clientY) ** 2;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      best = { type: "exo", item: p };
    }
  }

  for (const s of state.namedStars) {
    if (!state.classMask[s.cls ?? 0]) continue;
    _pickProj.set(s.x, s.y, s.z).sub(origin64).project(camera);
    if (_pickProj.z > 1 || _pickProj.z < -1) continue;
    const d2 = ((_pickProj.x * 0.5 + 0.5) * w - clientX) ** 2 + ((-_pickProj.y * 0.5 + 0.5) * h - clientY) ** 2;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      best = { type: "star", item: s };
    }
  }

  if (!best && state.catalogStars) {
    const CLASS_NAMES = [
      "Main Sequence",
      "Blue Giant (O/B)",
      "Red Giant",
      "Supergiant",
      "White Dwarf",
      "Wolf-Rayet",
    ];
    const { count, positions, colors, classes } = state.catalogStars;
    const ox = origin64.x, oy = origin64.y, oz = origin64.z;
    for (let i = 0; i < count; i++) {
      const cls = classes[i] | 0;
      if (!state.classMask[cls]) continue;
      const sx = positions[i * 3];
      const sy = positions[i * 3 + 1];
      const sz = positions[i * 3 + 2];
      _pickProj.set(sx - ox, sy - oy, sz - oz).project(camera);
      if (_pickProj.z > 1 || _pickProj.z < -1) continue;
      const d2 = ((_pickProj.x * 0.5 + 0.5) * w - clientX) ** 2 + ((-_pickProj.y * 0.5 + 0.5) * h - clientY) ** 2;
      if (d2 < bestDist2) {
        bestDist2 = d2;
        const r = Math.round(colors[i * 3] * 255).toString(16).padStart(2, "0");
        const g = Math.round(colors[i * 3 + 1] * 255).toString(16).padStart(2, "0");
        const b = Math.round(colors[i * 3 + 2] * 255).toString(16).padStart(2, "0");
        best = {
          type: "star",
          item: {
            name: `HYG-${i + 1}`,
            stype: CLASS_NAMES[cls] || "Catalog Star",
            cls,
            x: sx,
            y: sy,
            z: sz,
            color: `#${r}${g}${b}`,
          },
        };
      }
    }
  }

  return best;
}

function closeMobileDrawers() {
  document.getElementById("hud-controls-panel")?.classList.remove("mobile-open");
  document.getElementById("hud-filters-panel")?.classList.remove("mobile-open");
  const cBtn = document.getElementById("btn-mob-controls");
  const fBtn = document.getElementById("btn-mob-filters");
  if (cBtn) {
    cBtn.classList.remove("active");
    cBtn.setAttribute("aria-expanded", "false");
  }
  if (fBtn) {
    fBtn.classList.remove("active");
    fBtn.setAttribute("aria-expanded", "false");
  }
}

export function initUI() {
  const mobControlsBtn = document.getElementById("btn-mob-controls");
  const mobFiltersBtn = document.getElementById("btn-mob-filters");
  const controlsPanel = document.getElementById("hud-controls-panel");
  const filtersPanel = document.getElementById("hud-filters-panel");

  const closeOverlaySheets = () => {
    document.getElementById("inspector")?.classList.add("hidden");
    document.getElementById("nebula-lab")?.classList.add("hidden");
    document.getElementById("nebula-panel")?.classList.add("hidden");
    document.getElementById("astro-panel")?.classList.add("hidden");
  };

  mobControlsBtn?.addEventListener("click", () => {
    const opening = !controlsPanel?.classList.contains("mobile-open");
    closeMobileDrawers();
    if (opening && controlsPanel) {
      closeOverlaySheets();
      controlsPanel.classList.add("mobile-open");
      mobControlsBtn.classList.add("active");
      mobControlsBtn.setAttribute("aria-expanded", "true");
    }
  });

  mobFiltersBtn?.addEventListener("click", () => {
    const opening = !filtersPanel?.classList.contains("mobile-open");
    closeMobileDrawers();
    if (opening && filtersPanel) {
      closeOverlaySheets();
      filtersPanel.classList.add("mobile-open");
      mobFiltersBtn.classList.add("active");
      mobFiltersBtn.setAttribute("aria-expanded", "true");
    }
  });

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetPreset = btn.dataset.preset;
      document.querySelectorAll("[data-preset]").forEach((b) => {
        b.classList.toggle("active", b.dataset.preset === targetPreset);
      });
      closeMobileDrawers();
      const fn = presets[targetPreset];
      if (fn) fn();
    });
  });

  const syncMarkerLayerVisibility = () => {
    const exoBtn = document.querySelector('[data-layer="exoplanets"]');
    if (layers.exoplanets) {
      layers.exoplanets.visible = layers.markers && (exoBtn ? exoBtn.classList.contains("active") : true);
    }
    document.querySelectorAll("[data-dso]").forEach((btn) => {
      const cat = btn.dataset.dso;
      if (layers.dso[cat]) {
        layers.dso[cat].visible = layers.markers && btn.classList.contains("active");
      }
    });
  };
  syncMarkerLayerVisibility();

  document.querySelectorAll("[data-layer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.layer;
      btn.classList.toggle("active");
      const on = btn.classList.contains("active");
      if (key === "labels") layers.labels = on;
      else if (key === "markers") {
        layers.markers = on;
        syncMarkerLayerVisibility();
      } else if (key === "orbits") {
        layers.orbits = on;
        syncOrreryVisuals();
      } else if (key === "habitableZones") {
        layers.habitableZones = on;
        syncOrreryVisuals();
      } else if (key === "zodiacalDust") {
        layers.zodiacalDust = on;
        syncOrreryVisuals();
      } else if (key === "eclipticTilt") {
        layers.eclipticTilt = on;
        syncOrreryVisuals();
      } else if (key === "strictOptical") {
        layers.strictOptical = on;
        syncOrreryVisuals();
      } else if (key === "exoplanets") {
        syncMarkerLayerVisibility();
      } else if (layers[key]) {
        layers[key].visible = on;
      }
      if (key === "nebulaClouds" && state.nebulaManager) {
        state.nebulaManager.root.visible = on;
      }
    });
  });

  document.querySelectorAll("[data-cls]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = Number(btn.dataset.cls);
      btn.classList.toggle("active");
      state.classMask[cid] = btn.classList.contains("active") ? 1 : 0;
      if (state.starMaterial) state.starMaterial.uniforms.uClassMask.needsUpdate = true;
    });
  });

  document.querySelectorAll("[data-dso]").forEach((btn) => {
    btn.addEventListener("click", () => {
      btn.classList.toggle("active");
      syncMarkerLayerVisibility();
    });
  });

  document.getElementById("inspector-close").addEventListener("click", () => {
    inspector.classList.add("hidden");
    reticleEl.classList.add("hidden");
    state.selectedGalPos = null;
    selectedObject = null;
  });

  document.getElementById("insp-fly-to")?.addEventListener("click", () => {
    if (!selectedObject) return;
    flyToObject(selectedObject.type, selectedObject.item, selectedObject.isOrreryPlanet);
  });

  document.getElementById("insp-earth-view")?.addEventListener("click", () => {
    if (!selectedObject) return;
    observeFromEarth(selectedObject.type, selectedObject.item, selectedObject.isOrreryPlanet);
  });

  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim().toLowerCase();
    if (q.length < 2) {
      searchResults.classList.add("hidden");
      return;
    }

    const matches = [];
    const solSys = state.planetarySystems.find((s) => s.host === "Sol");
    if (solSys?.planets) {
      for (const sp of solSys.planets) {
        if (sp.name.toLowerCase().includes(q) || (sp.ringComposition && sp.ringComposition.toLowerCase().includes(q))) {
          const lbl = sp.hasRing ? "Ringed World" : sp.isDwarf ? "Dwarf Planet" : sp.isAsteroid ? "Asteroid" : "Solar Planet";
          matches.push({ type: "exo", tag: "exo", label: lbl, item: sp, isOrreryPlanet: true });
        }
      }
    }
    for (const d of state.deepSky) {
      if (d.name.toLowerCase().includes(q) || d.subtype.toLowerCase().includes(q)) {
        matches.push({ type: "dso", tag: d.category, label: d.subtype, item: d });
      }
    }
    for (const s of state.namedStars) {
      if (s.name.toLowerCase().includes(q)) {
        matches.push({ type: "star", tag: "star", label: s.stype || "Star", item: s });
        if (matches.length >= 16) break;
      }
    }
    for (const p of state.exoplanets) {
      if (p.name.toLowerCase().includes(q) || (p.host && p.host.toLowerCase().includes(q))) {
        matches.push({ type: "exo", tag: "exo", label: "Exoplanet", item: p });
        if (matches.length >= 26) break;
      }
    }

    if (matches.length === 0) {
      searchResults.classList.add("hidden");
      return;
    }

    searchResults.innerHTML = matches
      .slice(0, 15)
      .map(
        (m, idx) => `
        <div class="search-item" data-idx="${idx}">
          <span>${m.item.name}</span>
          <span class="tag ${m.tag}">${m.label}</span>
        </div>`
      )
      .join("");

    searchResults.querySelectorAll(".search-item").forEach((el) => {
      el.addEventListener("click", () => {
        const m = matches[Number(el.dataset.idx)];
        flyToObject(m.type, m.item, Boolean(m.isOrreryPlanet));
        showInspector(m.type, m.item, Boolean(m.isOrreryPlanet));
        searchResults.classList.add("hidden");
        searchInput.value = m.item.name;
        searchInput.blur();
      });
    });

    searchResults.classList.remove("hidden");
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-wrap")) searchResults.classList.add("hidden");
  });

  let pointerDownPos = { x: 0, y: 0 };
  let lastTouchTap = { time: 0, x: 0, y: 0 };
  canvas.addEventListener("pointerdown", (e) => {
    pointerDownPos = { x: e.clientX, y: e.clientY };
    if (window.innerWidth <= 860) {
      closeMobileDrawers();
    }
  });

  canvas.addEventListener("pointerup", (e) => {
    const dx = e.clientX - pointerDownPos.x;
    const dy = e.clientY - pointerDownPos.y;
    const moveLimit2 = e.pointerType === "touch" ? 144 : 25;
    if (dx * dx + dy * dy > moveLimit2) return;
    const best = pickObjectAt(e.clientX, e.clientY);
    if (!best) return;

    showInspector(best.type, best.item, Boolean(best.isOrreryPlanet));
    if (e.pointerType === "touch") {
      const now = performance.now();
      const tdx = e.clientX - lastTouchTap.x;
      const tdy = e.clientY - lastTouchTap.y;
      if (now - lastTouchTap.time < 360 && tdx * tdx + tdy * tdy < 36 * 36) {
        flyToObject(best.type, best.item, Boolean(best.isOrreryPlanet));
        lastTouchTap = { time: 0, x: 0, y: 0 };
      } else {
        lastTouchTap = { time: now, x: e.clientX, y: e.clientY };
      }
    }
  });

  canvas.addEventListener("dblclick", (e) => {
    const best = pickObjectAt(e.clientX, e.clientY);
    if (best) {
      showInspector(best.type, best.item, Boolean(best.isOrreryPlanet));
      flyToObject(best.type, best.item, Boolean(best.isOrreryPlanet));
    }
  });

  const handleViewportResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
    const bScale = isConstrainedGPU ? 0.5 : 1.0;
    bloomPass.resolution.set(Math.round(w * bScale), Math.round(h * bScale));
  };
  window.addEventListener("resize", handleViewportResize);
  window.visualViewport?.addEventListener("resize", handleViewportResize);

  initNebulaLab();
  initNebulaListPanel();
  initAstroLab();
}

function initNebulaLab() {
  const lab = document.getElementById("nebula-lab");
  const toggleBtn = document.getElementById("btn-nebula-lab");
  const closeBtn = document.getElementById("neb-lab-close");
  const selectEl = document.getElementById("neb-select");
  const earthBtn = document.getElementById("neb-cam-earth");
  const sideBtn = document.getElementById("neb-cam-side90");
  const flyBtn = document.getElementById("neb-cam-fly");
  const zoomSlider = document.getElementById("neb-zoom");
  const zoomVal = document.getElementById("neb-zoom-val");
  const dustSlider = document.getElementById("neb-dust-abs");
  const dustVal = document.getElementById("neb-dust-val");
  const bloomSlider = document.getElementById("neb-bloom-str");
  const bloomVal = document.getElementById("neb-bloom-val");
  const statsEl = document.getElementById("neb-stats");

  if (!lab || !toggleBtn || !selectEl) return;

  let activeMode = "earth";

  const getSelectedNebula = () => {
    const id = selectEl.value;
    return state.nebulaCatalog?.find((n) => n.id === id) || state.nebulaCatalog?.[0] || null;
  };

  const applyCameraPreset = (mode) => {
    activeMode = mode;
    earthBtn.classList.toggle("active", mode === "earth");
    sideBtn.classList.toggle("active", mode === "side90");
    flyBtn.classList.toggle("active", mode === "flythrough");
    const entry = getSelectedNebula();
    if (!entry || !state.nebulaManager) return;

    const zoom = Number(zoomSlider.value || 1.0);
    const pose = state.nebulaManager.getCameraPreset(entry, mode, zoom);
    const offset = pose.camGal.clone().sub(pose.targetGal);
    flyToGal(pose.targetGal, offset, pose.fov);

    const dsoItem = state.deepSky.find((d) => d.name === entry.name);
    if (dsoItem) showInspector("dso", dsoItem);
  };

  const populateSelect = (entries) => {
    selectEl.innerHTML = entries
      .map(
        (e) =>
          `<option value="${e.id}">${e.isHero ? "[HERO]" : "[PROC]"} ${e.name} — ${e.type}</option>`
      )
      .join("");
  };

  if (state.nebulaCatalog && state.nebulaCatalog.length > 0) {
    populateSelect(state.nebulaCatalog);
  }
  window.addEventListener("nebula-catalog-ready", (ev) => {
    populateSelect(ev.detail || []);
  });

  toggleBtn.addEventListener("click", () => {
    lab.classList.toggle("hidden");
    const open = !lab.classList.contains("hidden");
    toggleBtn.classList.toggle("active", open);
    if (open && window.innerWidth <= 860) closeMobileDrawers();
  });
  closeBtn?.addEventListener("click", () => {
    lab.classList.add("hidden");
    toggleBtn.classList.remove("active");
  });

  selectEl.addEventListener("change", () => applyCameraPreset(activeMode));
  earthBtn.addEventListener("click", () => applyCameraPreset("earth"));
  sideBtn.addEventListener("click", () => applyCameraPreset("side90"));
  flyBtn.addEventListener("click", () => applyCameraPreset("flythrough"));

  zoomSlider.addEventListener("input", () => {
    const z = Number(zoomSlider.value);
    zoomVal.textContent = `${z.toFixed(1)}×`;
    if (activeMode === "earth") {
      const entry = getSelectedNebula();
      if (entry && state.nebulaManager) {
        const pose = state.nebulaManager.getCameraPreset(entry, "earth", z);
        camera.position.copy(galToScene(pose.camGal));
        controls.target.copy(galToScene(pose.targetGal));
        camera.fov = pose.fov;
        camera.updateProjectionMatrix();
        controls.update();
      }
    }
  });

  dustSlider.addEventListener("input", () => {
    const v = Number(dustSlider.value);
    dustVal.textContent = `${v.toFixed(1)}×`;
    if (state.nebulaManager) state.nebulaManager.globalAbsorption = v;
  });

  bloomSlider.addEventListener("input", () => {
    const v = Number(bloomSlider.value);
    bloomVal.textContent = v.toFixed(2);
    bloomPass.strength = v;
  });

  let frames = 0;
  let lastT = performance.now();
  let fps = 60;
  function tickStats() {
    frames++;
    const now = performance.now();
    if (now - lastT >= 500) {
      fps = Math.round((frames * 1000) / (now - lastT));
      frames = 0;
      lastT = now;
      if (!lab.classList.contains("hidden") && state.nebulaManager) {
        const st = state.nebulaManager.stats;
        const ptsK = (st.activeParticles / 1000).toFixed(1);
        statsEl.textContent = `Far:${st.farCount} · Mid:${st.midCount} · Close:${st.closeCount} · ${ptsK}k pts · ${fps} FPS`;
      }
    }
    requestAnimationFrame(tickStats);
  }
  requestAnimationFrame(tickStats);
}

function initNebulaListPanel() {
  const panel = document.getElementById("nebula-panel");
  const toggleBtn = document.getElementById("btn-nebula-list");
  const closeBtn = document.getElementById("neb-panel-close");
  const titleEl = document.getElementById("neb-panel-title");
  const listEl = document.getElementById("neb-list");
  const selectEl = document.getElementById("neb-select");
  const filterBtns = Array.from(document.querySelectorAll("[data-neb-filter]"));

  if (!panel || !toggleBtn || !listEl) return;

  let activeFilter = "all";
  let selectedId = null;

  const renderList = () => {
    const all = state.nebulaCatalog || [];
    const filtered = all.filter((e) => {
      if (activeFilter === "hero") return e.isHero;
      if (activeFilter === "proc") return !e.isHero;
      return true;
    });

    if (titleEl) {
      titleEl.textContent = `NEBULAE CATALOG (${filtered.length}/${all.length})`;
    }

    listEl.innerHTML = filtered
      .map((e) => {
        const cA = `#${e.colors.primary.getHexString()}`;
        const cB = `#${e.colors.secondary.getHexString()}`;
        const badgeClass = e.isHero ? "hero" : "proc";
        const badgeText = e.isHero ? "HERO" : "PROC";
        const activeClass = e.id === selectedId ? "active" : "";
        const distStr = `${Math.round(e.distanceLy).toLocaleString()} ly`;
        const sizeStr = `${e.angularSizeArcmin}'`;
        return `
          <button class="neb-item ${activeClass}" data-neb-id="${e.id}" title="${e.note || e.name}">
            <span class="neb-item-swatch" style="background:linear-gradient(180deg, ${cA}, ${cB})"></span>
            <span class="neb-item-body">
              <span class="neb-item-top">
                <span class="neb-item-name">${e.name}</span>
                <span class="neb-item-badge ${badgeClass}">${badgeText}</span>
              </span>
              <span class="neb-item-meta">${e.type} · ${e.morphologyPrior} · ${distStr} · ${sizeStr}</span>
            </span>
          </button>
        `;
      })
      .join("");
  };

  const selectNebula = (id) => {
    const entry = (state.nebulaCatalog || []).find((n) => n.id === id);
    if (!entry) return;
    selectedId = id;
    renderList();

    if (selectEl) selectEl.value = id;
    if (state.nebulaManager) {
      const pose = state.nebulaManager.getCameraPreset(entry, "earth", 1.0);
      const offset = pose.camGal.clone().sub(pose.targetGal);
      flyToGal(pose.targetGal, offset, pose.fov);
    }

    const dsoItem = state.deepSky.find((d) => d.name === entry.name);
    if (dsoItem) showInspector("dso", dsoItem);
  };

  toggleBtn.addEventListener("click", () => {
    panel.classList.toggle("hidden");
    const open = !panel.classList.contains("hidden");
    toggleBtn.classList.toggle("active", open);
    if (open && window.innerWidth <= 860) closeMobileDrawers();
  });

  closeBtn?.addEventListener("click", () => {
    panel.classList.add("hidden");
    toggleBtn.classList.remove("active");
  });

  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      activeFilter = btn.dataset.nebFilter || "all";
      filterBtns.forEach((b) => b.classList.toggle("active", b === btn));
      renderList();
    });
  });

  listEl.addEventListener("click", (ev) => {
    const item = ev.target.closest("[data-neb-id]");
    if (!item) return;
    selectNebula(item.dataset.nebId);
  });

  selectEl?.addEventListener("change", () => {
    selectedId = selectEl.value;
    renderList();
  });

  if (state.nebulaCatalog && state.nebulaCatalog.length > 0) {
    renderList();
  }
  window.addEventListener("nebula-catalog-ready", () => {
    renderList();
  });
}

function initAstroLab() {
  const bandBtns = Array.from(document.querySelectorAll("[data-band]"));
  bandBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const band = Number(btn.dataset.band || 0);
      bandBtns.forEach((b) => b.classList.toggle("active", b === btn));
      if (state.starMaterial?.uniforms?.uWavelength) {
        state.starMaterial.uniforms.uWavelength.value = band;
      }
      if (state.galacticArmsMaterial?.uniforms?.uWavelength) {
        state.galacticArmsMaterial.uniforms.uWavelength.value = band;
      }
      if (state.galacticCloudMaterials) {
        const { glowMat, dustMat, fbMat } = state.galacticCloudMaterials;
        if (glowMat) glowMat.uniforms.uWavelength.value = band;
        if (dustMat) dustMat.uniforms.uWavelength.value = band;
        if (fbMat) {
          fbMat.uniforms.uWavelength.value = band;
          fbMat.uniforms.uBaseAlpha.value = band === 3 ? 0.085 : 0.012;
        }
      }
    });
  });

  const panel = document.getElementById("astro-panel");
  const toggleBtn = document.getElementById("btn-astro-lab");
  const closeBtn = document.getElementById("astro-panel-close");
  const hrCanvas = document.getElementById("hr-canvas");
  const rotCanvas = document.getElementById("rot-canvas");
  if (!panel || !toggleBtn || !hrCanvas || !rotCanvas) return;

  const drawHRDiagram = () => {
    const ctx = hrCanvas.getContext("2d");
    const w = hrCanvas.width;
    const h = hrCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Axes
    ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    ctx.lineWidth = 1;
    ctx.strokeRect(28, 10, w - 38, h - 30);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "9px ui-monospace, monospace";
    ctx.fillText("O   B   A   F   G   K   M", 38, h - 7);
    ctx.fillText("Lum", 4, 18);

    const cs = state.catalogStars;
    if (!cs) return;
    const step = Math.max(1, Math.floor(cs.count / 9000));
    for (let i = 0; i < cs.count; i += step) {
      const r = cs.colors[i * 3];
      const g = cs.colors[i * 3 + 1];
      const b = cs.colors[i * 3 + 2];
      const cls = cs.classes[i];
      const mag = cs.mags ? cs.mags[i] : 0.5;
      // Approximate color index (blue -> red) from RGB
      const bv = Math.max(-0.3, Math.min(1.8, (r - b) * 1.15 + 0.55));
      let x = 32 + ((bv + 0.3) / 2.1) * (w - 46);
      let y = 16 + (1.0 - mag) * (h - 42);
      if (cls === 4) y = h - 34 - mag * 14; // White dwarf track
      else if (cls === 3) y = 16 + mag * 20; // Supergiants
      else if (cls === 2) y = 32 + (1.0 - mag) * 45; // Red giants

      ctx.fillStyle = `rgba(${(r * 255) | 0}, ${(g * 255) | 0}, ${(b * 255) | 0}, 0.55)`;
      ctx.fillRect(x, y, 1.5, 1.5);
    }
  };

  const drawRotationCurve = () => {
    const ctx = rotCanvas.getContext("2d");
    const w = rotCanvas.width;
    const h = rotCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    ctx.strokeRect(32, 10, w - 42, h - 30);

    const toX = (rKpc) => 32 + (rKpc / 25.0) * (w - 42);
    const toY = (vKms) => h - 20 - (vKms / 280.0) * (h - 30);

    // Keplerian baryonic-only curve (dashed)
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = "#f97316";
    ctx.beginPath();
    for (let r = 0.5; r <= 25; r += 0.5) {
      const vBar = 215 * Math.sqrt(r / (r + 1.8)) * Math.exp(-Math.max(0, r - 4.0) * 0.045);
      const x = toX(r), y = toY(vBar);
      if (r === 0.5) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    // Observed flat rotation curve (Baryons + NFW Dark Matter Halo)
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let r = 0.5; r <= 25; r += 0.5) {
      const vObs = 228 * (1.0 - Math.exp(-r / 1.4)) + 6 * Math.sin(r * 0.6);
      const x = toX(r), y = toY(vObs);
      if (r === 0.5) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Sol marker at 8.18 kpc, 228 km/s
    const sx = toX(8.178), sy = toY(228);
    ctx.fillStyle = "#fbbf24";
    ctx.beginPath();
    ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#94a3b8";
    ctx.font = "9px ui-monospace, monospace";
    ctx.fillText("0    5    10   15   20   25 kpc", 34, h - 6);
    ctx.fillStyle = "#38bdf8";
    ctx.fillText("Observed (DM Halo)", 150, 22);
    ctx.fillStyle = "#f97316";
    ctx.fillText("Baryonic Only", 150, 34);
    ctx.fillStyle = "#fbbf24";
    ctx.fillText("Sol (228 km/s)", sx + 6, sy + 3);
  };

  toggleBtn.addEventListener("click", () => {
    panel.classList.toggle("hidden");
    const open = !panel.classList.contains("hidden");
    toggleBtn.classList.toggle("active", open);
    if (open) {
      if (window.innerWidth <= 860) closeMobileDrawers();
      drawHRDiagram();
      drawRotationCurve();
    }
  });

  closeBtn?.addEventListener("click", () => {
    panel.classList.add("hidden");
    toggleBtn.classList.remove("active");
  });
}

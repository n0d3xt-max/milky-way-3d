import * as THREE from "../vendor/three.module.min.js";
import {
  AU_TO_PC,
  KM_TO_PC,
  SUN_RADIUS_PC,
  EARTH_RADIUS_PC,
  SUN_GAL,
  ECLIPTIC_TILT_RAD,
  J2000_MS,
  mulberry32,
} from "./constants.js";
import {
  camera,
  controls,
  isConstrainedGPU,
  layers,
  origin64,
  orreryGroup,
  renderer,
  scene,
  sceneToGal,
  setFloatingOrigin,
  state,
} from "./scene.js";
import { getCachedTexture, makeNebulaTexture } from "./textures.js";
import {
  makeStarSurfaceMaterial,
  makeStarCoronaShellMaterial,
  makeFlareLoopMaterial,
  makeRealEarthMaterial,
  makeTexturedPlanetMaterial,
  makePlanetShaderMaterial,
  makeMoonShaderMaterial,
  makeAsteroidShaderMaterial,
  makeBeltInstancedRockMaterial,
  makeBeltRockImpostorMaterial,
  makeBeltVolumetricDustMaterial,
  makeBeltDustVeilMaterial,
  makePlanetaryRingMaterial,
  makePlanetaryRingParticleMaterial,
} from "./shaders.js";
import { getStarRadiusScale, planetColorFromProps } from "./catalogs.js";

const labelsLayer = document.getElementById("labels-layer");

// Scratch vectors to avoid per-frame allocations in updateOrrery
const _camGal = new THREE.Vector3();
const _tgtGal = new THREE.Vector3();
const _zeroOrigin = new THREE.Vector3(0, 0, 0);
const _closestPlanetGalPos = new THREE.Vector3();
const _localPlanetPos = new THREE.Vector3();
const _worldPos = new THREE.Vector3();
const _upY = new THREE.Vector3(0, 1, 0);

// True Galactic vector of the Solar System's North Ecliptic Pole (l = 96.38 deg, b = +29.81 deg -> 60.19 deg tilt from NGP)
const _SOL_NEP_LON = THREE.MathUtils.degToRad(96.38);
const _SOL_NEP_LAT = Math.PI * 0.5 - ECLIPTIC_TILT_RAD;
const _SOL_NEP_VEC = new THREE.Vector3(
  Math.cos(_SOL_NEP_LAT) * Math.cos(_SOL_NEP_LON),
  Math.sin(_SOL_NEP_LAT),
  -Math.cos(_SOL_NEP_LAT) * Math.sin(_SOL_NEP_LON)
).normalize();

export function getSystemOrreryQuaternion(sys, out = new THREE.Quaternion()) {
  if (!layers.eclipticTilt || !sys || (sys.kind && sys.kind !== "star")) {
    return out.identity();
  }
  if (sys.host === "Sol") {
    return out.setFromUnitVectors(_upY, _SOL_NEP_VEC);
  }
  const hRand = mulberry32(hashStr(`plane_${sys.host || "star"}`));
  const isTransiting = sys.planets?.some((p) => /transit/i.test(p.method || ""));
  if (isTransiting) {
    // Transiting exoplanet systems must lie nearly edge-on (~89-90 deg) to Earth's line of sight!
    const los = new THREE.Vector3().subVectors(sys.pos, SUN_GAL);
    if (los.lengthSq() > 1e-12) {
      los.normalize();
      const ref = Math.abs(los.y) < 0.9 ? _upY : new THREE.Vector3(1, 0, 0);
      const u = new THREE.Vector3().crossVectors(los, ref).normalize();
      const v = new THREE.Vector3().crossVectors(los, u).normalize();
      const pa = hRand() * Math.PI * 2;
      const normal = new THREE.Vector3()
        .addScaledVector(u, Math.cos(pa))
        .addScaledVector(v, Math.sin(pa))
        .addScaledVector(los, (hRand() - 0.5) * 0.03)
        .normalize();
      return out.setFromUnitVectors(_upY, normal);
    }
  }
  // Isotropic 3D galactic orbital pole orientation for non-transiting systems
  const z = hRand() * 2.0 - 1.0;
  const phi = hRand() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1.0 - z * z));
  const pole = new THREE.Vector3(r * Math.cos(phi), z, r * Math.sin(phi)).normalize();
  return out.setFromUnitVectors(_upY, pole);
}

function disposeObjectTree(root) {
  root.traverse((obj) => {
    if (obj.isInstancedMesh && typeof obj.dispose === "function") obj.dispose();
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) m.dispose();
      } else {
        obj.material.dispose();
      }
    }
  });
}

/**
 * Syncs visibility of orbital trajectories and circumstellar habitable zones
 * inside the active orrery group with the global `layers` toggle flags.
 */
export function syncOrreryVisuals() {
  const realismVal = layers.strictOptical ? 1.0 : 0.0;
  if (state.activeSystem) {
    getSystemOrreryQuaternion(state.activeSystem, orreryGroup.quaternion);
    orreryGroup.updateMatrixWorld(true);
  }
  orreryGroup.traverse((obj) => {
    if (obj.userData?.isOrbit) obj.visible = layers.orbits;
    if (obj.userData?.isHabitableZone) obj.visible = layers.habitableZones;
    if (obj.userData?.isZodiacal) obj.visible = layers.zodiacalDust;
    const mat = obj.material;
    if (mat && mat.uniforms?.uRealismMode) {
      mat.uniforms.uRealismMode.value = realismVal;
    }
  });
}

function addOrbitLine(parent, points, color, opacity) {
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity })
  );
  line.userData.isOrbit = true;
  line.visible = layers.orbits;
  parent.add(line);
  return line;
}

export function clearOrrery() {
  for (const item of state.activePlanetItems) {
    if (item.labelEl) item.labelEl.remove();
    if (item.moons) {
      for (const m of item.moons) {
        if (m.labelEl) m.labelEl.remove();
      }
    }
  }
  state.activePlanetItems = [];
  while (orreryGroup.children.length > 0) {
    const ch = orreryGroup.children[0];
    orreryGroup.remove(ch);
    disposeObjectTree(ch);
  }
  if (state.activeBhCubeRT) {
    state.activeBhCubeRT.dispose();
    state.activeBhCubeRT = null;
  }
  state.activeSystem = null;
  state.activeStarShaderMat = null;
  state.activeCoronaShaderMat = null;
  state.activeFlareMaterials = [];
  orreryGroup.visible = false;
}

const NEBULA_IMAGES = {
  "Orion Nebula (M42)": "./textures/nebulae/orion.jpg",
  "Crab Nebula (M1)": "./textures/nebulae/crab.jpg",
  "Carina Nebula (NGC 3372)": "./textures/nebulae/carina.jpg",
  "Eagle Nebula (M16)": "./textures/nebulae/eagle.jpg",
  "Lagoon Nebula (M8)": "./textures/nebulae/lagoon.jpg",
  "Ring Nebula (M57)": "./textures/nebulae/ring.jpg",
  "Helix Nebula (NGC 7293)": "./textures/nebulae/helix.jpg",
  "Veil Nebula (NGC 6960)": "./textures/nebulae/veil.jpg",
  "Cassiopeia A": "./textures/nebulae/casa.jpg",
  "Rosette Nebula (NGC 2237)": "./textures/nebulae/rosette.jpg",
};

function makeNebulaParticleMaterial(blendingMode, sizeScale, baseAlpha) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: blendingMode,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uSizeScale: { value: sizeScale },
      uBaseAlpha: { value: baseAlpha },
    },
    vertexShader: `
      attribute float aSize;
      attribute float aSeed;
      attribute float aAlpha;
      attribute vec3 color;
      varying vec3 vColor;
      varying float vSeed;
      varying float vAlpha;
      uniform float uPixelRatio;
      uniform float uSizeScale;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vColor = color;
        vSeed = aSeed;
        vAlpha = aAlpha;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1e-9, -mv.z);
        gl_PointSize = clamp(aSize * uSizeScale * uPixelRatio * (2.2e-6 / dist), 1.5, 42.0);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vSeed;
      varying float vAlpha;
      uniform float uBaseAlpha;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec2 uv = gl_PointCoord - vec2(0.5);
        float d = length(uv);
        if (d > 0.5) discard;
        float radial = pow(1.0 - d * 2.0, 1.65);
        gl_FragColor = vec4(vColor, radial * vAlpha * uBaseAlpha);
      }
    `,
  });
}

function buildNebulaSystem(sys) {
  const nebR = SUN_RADIUS_PC * 9.5;
  const isPlanetary = (sys.subtype || "").includes("Planetary");

  let seed = 1;
  for (let i = 0; i < sys.host.length; i++) seed = ((seed * 31 + sys.host.charCodeAt(i)) % 9973) + 1;
  const nRand = mulberry32(seed);

  const nebGroup = new THREE.Group();
  nebGroup.name = "nebulaPhotoCloud";
  // Orient +Z toward Earth (SUN_GAL) so "Observe from Earth" views the real NASA orientation, with 3D depth on orbit
  const toEarth = new THREE.Vector3().subVectors(SUN_GAL, sys.pos);
  if (toEarth.lengthSq() > 1e-6) {
    nebGroup.lookAt(toEarth);
  }
  orreryGroup.add(nebGroup);

  const imgPath = NEBULA_IMAGES[sys.host] || "./textures/nebulae/orion.jpg";
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    if (state.activeSystem !== sys) return;
    const maxDim = 260;
    const scale = Math.min(maxDim / img.width, maxDim / img.height);
    const w = Math.max(32, Math.round(img.width * scale));
    const h = Math.max(32, Math.round(img.height * scale));

    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    // Precompute smoothed neighborhood brightness to detect dark dust pillars inside bright cavities
    const lumaGrid = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      lumaGrid[i] = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
    }

    const glowPos = [], glowCol = [], glowSize = [], glowSeed = [], glowAlpha = [];
    const dustPos = [], dustCol = [], dustSize = [], dustSeed = [], dustAlpha = [];

    const aspect = w / h;
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const idx = py * w + px;
        const r = data[idx * 4] / 255;
        const g = data[idx * 4 + 1] / 255;
        const b = data[idx * 4 + 2] / 255;
        const lum = lumaGrid[idx];

        const nx = (px / w - 0.5) * 2.0 * (aspect >= 1 ? 1.0 : aspect);
        const ny = (0.5 - py / h) * 2.0 * (aspect >= 1 ? 1.0 / aspect : 1.0);
        const edgeDist = Math.hypot(px / w - 0.5, py / h - 0.5) * 2.0;
        const edgeFade = Math.max(0, 1.0 - Math.pow(Math.max(0, edgeDist - 0.65) / 0.35, 1.6));
        if (edgeFade <= 0.01) continue;

        // Check local neighborhood brightness (step 6px) to detect dark dust silhouettes
        let avgLum = 0;
        let samples = 0;
        for (const [dx, dy] of [[-6, 0], [6, 0], [0, -6], [0, 6]]) {
          const sx = Math.max(0, Math.min(w - 1, px + dx));
          const sy = Math.max(0, Math.min(h - 1, py + dy));
          avgLum += lumaGrid[sy * w + sx];
          samples++;
        }
        avgLum /= samples;

        const jx = (nRand() - 0.5) * (2.0 / w);
        const jy = (nRand() - 0.5) * (2.0 / h);
        const x = (nx + jx) * nebR;
        const y = (ny + jy) * nebR;

        // Dark dust silhouette (e.g., Pillars of Creation) placed in foreground +Z relief
        if (avgLum - lum > 0.075 && lum < 0.38) {
          const z = (0.14 + (nRand() - 0.5) * 0.22) * nebR;
          dustPos.push(x, y, z);
          dustCol.push(r * 0.45 + 0.02, g * 0.40 + 0.015, b * 0.35 + 0.01);
          dustSize.push(0.9 + nRand() * 0.7);
          dustSeed.push(nRand());
          dustAlpha.push(Math.min(1, (avgLum - lum) * 3.5) * edgeFade);
          continue;
        }

        if (lum < 0.055) continue;

        // 3D volumetric depth spread: bright core/filaments span Z layers for real 3D parallax
        const z = ((lum - 0.35) * 0.45 + (nRand() - 0.5) * 0.55) * nebR;
        glowPos.push(x, y, z);
        glowCol.push(r, g, b);
        glowSize.push(0.85 + lum * 0.95 + nRand() * 0.4);
        glowSeed.push(nRand());
        glowAlpha.push(Math.min(1, lum * 1.15) * edgeFade);
      }
    }

    if (glowPos.length > 0) {
      const gGeo = new THREE.BufferGeometry();
      gGeo.setAttribute("position", new THREE.Float32BufferAttribute(glowPos, 3));
      gGeo.setAttribute("color", new THREE.Float32BufferAttribute(glowCol, 3));
      gGeo.setAttribute("aSize", new THREE.Float32BufferAttribute(glowSize, 1));
      gGeo.setAttribute("aSeed", new THREE.Float32BufferAttribute(glowSeed, 1));
      gGeo.setAttribute("aAlpha", new THREE.Float32BufferAttribute(glowAlpha, 1));
      const gPts = new THREE.Points(gGeo, makeNebulaParticleMaterial(THREE.AdditiveBlending, 1.0, 0.25));
      gPts.renderOrder = 8;
      nebGroup.add(gPts);
    }

    if (dustPos.length > 0) {
      const dGeo = new THREE.BufferGeometry();
      dGeo.setAttribute("position", new THREE.Float32BufferAttribute(dustPos, 3));
      dGeo.setAttribute("color", new THREE.Float32BufferAttribute(dustCol, 3));
      dGeo.setAttribute("aSize", new THREE.Float32BufferAttribute(dustSize, 1));
      dGeo.setAttribute("aSeed", new THREE.Float32BufferAttribute(dustSeed, 1));
      dGeo.setAttribute("aAlpha", new THREE.Float32BufferAttribute(dustAlpha, 1));
      const dPts = new THREE.Points(dGeo, makeNebulaParticleMaterial(THREE.NormalBlending, 1.0, 0.68));
      dPts.renderOrder = 9;
      nebGroup.add(dPts);
    }
  };
  img.src = imgPath;

  const starCount = isPlanetary ? 1 : 280;
  const sPos = new Float32Array(starCount * 3);
  const sCol = new Float32Array(starCount * 3);
  const sMag = new Float32Array(starCount);
  for (let i = 0; i < starCount; i++) {
    if (isPlanetary) {
      sPos[0] = 0; sPos[1] = 0; sPos[2] = 0;
      sCol[0] = 0.85; sCol[1] = 0.96; sCol[2] = 1.0;
      sMag[0] = 1.0;
    } else {
      const rr = Math.pow(nRand(), 0.7) * nebR * 0.78;
      const th = nRand() * Math.PI * 2;
      const ph = Math.acos(2 * nRand() - 1);
      sPos[i * 3] = rr * Math.sin(ph) * Math.cos(th);
      sPos[i * 3 + 1] = rr * Math.cos(ph) * 0.85;
      sPos[i * 3 + 2] = rr * Math.sin(ph) * Math.sin(th);
      const isBlue = nRand() > 0.42;
      sCol[i * 3] = isBlue ? 0.78 : 1.0;
      sCol[i * 3 + 1] = isBlue ? 0.90 : 0.86;
      sCol[i * 3 + 2] = isBlue ? 1.0 : 0.62;
      sMag[i] = 0.25 + Math.pow(nRand(), 2.2) * 0.75;
    }
  }
  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3));
  sGeo.setAttribute("color", new THREE.BufferAttribute(sCol, 3));
  sGeo.setAttribute("aMag", new THREE.BufferAttribute(sMag, 1));
  const sMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) } },
    vertexShader: `
      attribute float aMag;
      attribute vec3 color;
      varying vec3 vColor;
      varying float vMag;
      uniform float uPixelRatio;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vColor = color;
        vMag = aMag;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp((1.8 + aMag * 5.2) * uPixelRatio, 1.5, 9.0);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vMag;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float core = exp(-d * 9.5);
        gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.7), core * (0.6 + 0.4 * vMag));
      }
    `,
  });
  const clusterPts = new THREE.Points(sGeo, sMat);
  clusterPts.renderOrder = 14;
  orreryGroup.add(clusterPts);
}

function buildClusterSystem(sys) {
  const clusterR = SUN_RADIUS_PC * 10.5;
  const isGlobular = (sys.subtype || "").includes("Globular");
  const isDouble = sys.host.includes("Double Cluster");

  let seed = 1;
  for (let i = 0; i < sys.host.length; i++) seed = ((seed * 31 + sys.host.charCodeAt(i)) % 9973) + 1;
  const cRand = mulberry32(seed);

  const count = isGlobular ? 2600 : 480;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const mag = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    // King-like radial profile: dense core for globulars, looser for open clusters
    const u = cRand();
    const rr = isGlobular
      ? Math.pow(u, 1.85) * clusterR
      : Math.pow(u, 0.85) * clusterR * 0.9;
    const th = cRand() * Math.PI * 2;
    const ph = Math.acos(2 * cRand() - 1);

    let ox = 0;
    if (isDouble) {
      ox = (i % 2 === 0 ? -1 : 1) * clusterR * 0.34;
    }

    pos[i * 3] = ox + rr * Math.sin(ph) * Math.cos(th);
    pos[i * 3 + 1] = rr * Math.cos(ph);
    pos[i * 3 + 2] = rr * Math.sin(ph) * Math.sin(th);

    if (isGlobular) {
      const warm = cRand();
      col[i * 3] = 1.0;
      col[i * 3 + 1] = 0.78 + warm * 0.18;
      col[i * 3 + 2] = 0.48 + warm * 0.42;
    } else {
      const blue = cRand() > 0.28;
      col[i * 3] = blue ? 0.68 : 1.0;
      col[i * 3 + 1] = blue ? 0.86 : 0.84;
      col[i * 3 + 2] = blue ? 1.0 : 0.58;
    }
    mag[i] = 0.22 + Math.pow(cRand(), 2.1) * 0.78;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("aMag", new THREE.BufferAttribute(mag, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) } },
    vertexShader: `
      attribute float aMag;
      attribute vec3 color;
      varying vec3 vColor;
      varying float vMag;
      uniform float uPixelRatio;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vColor = color;
        vMag = aMag;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp((1.6 + aMag * 6.2) * uPixelRatio, 1.4, 11.0);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vMag;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float core = exp(-d * 8.5);
        gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.7), core * (0.55 + 0.45 * vMag));
      }
    `,
  });

  const pts = new THREE.Points(geo, mat);
  pts.renderOrder = 12;
  orreryGroup.add(pts);
}

function getBlackHoleMassSolar(host = "") {
  if (host.includes("Gaia BH3")) return 33.0;
  if (host.includes("Cygnus X-1")) return 21.2;
  if (host.includes("GRS 1915")) return 12.4;
  if (host.includes("Gaia BH1")) return 9.6;
  if (host.includes("V404")) return 9.0;
  if (host.includes("A0620")) return 6.6;
  if (host.includes("GRO J1655")) return 6.3;
  if (host.includes("SS 433")) return 10.0;
  return 20.0;
}

function buildRealStarsLensingTexture(bhGalPos) {
  const N = 256;
  const data = new Float32Array(N * 2 * 4);
  const cs = state.catalogStars;
  if (cs && cs.count > 0) {
    // Pick top N brightest/closest-apparent-flux stars from the real catalog around bhGalPos
    const top = [];
    const stride = Math.max(1, Math.floor(cs.count / 24000));
    const bx = bhGalPos.x, by = bhGalPos.y, bz = bhGalPos.z;
    for (let i = 0; i < cs.count; i += stride) {
      const dx = cs.positions[i * 3 + 0] - bx;
      const dy = cs.positions[i * 3 + 1] - by;
      const dz = cs.positions[i * 3 + 2] - bz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const mag = cs.mags ? cs.mags[i] : 0.4;
      const score = (0.25 + mag * 1.4) / (1.0 + d * 0.004);
      if (top.length < N) {
        top.push({ score, dx: dx / d, dy: dy / d, dz: dz / d, mag, r: cs.colors[i * 3], g: cs.colors[i * 3 + 1], b: cs.colors[i * 3 + 2] });
        if (top.length === N) top.sort((a, b) => a.score - b.score);
      } else if (score > top[0].score) {
        top[0] = { score, dx: dx / d, dy: dy / d, dz: dz / d, mag, r: cs.colors[i * 3], g: cs.colors[i * 3 + 1], b: cs.colors[i * 3 + 2] };
        top.sort((a, b) => a.score - b.score);
      }
    }
    for (let i = 0; i < top.length; i++) {
      const s = top[i];
      const row0 = i * 4;
      const row1 = (N + i) * 4;
      data[row0 + 0] = s.dx;
      data[row0 + 1] = s.dy;
      data[row0 + 2] = s.dz;
      data[row0 + 3] = s.mag;
      data[row1 + 0] = s.r;
      data[row1 + 1] = s.g;
      data[row1 + 2] = s.b;
      data[row1 + 3] = 1.0;
    }
  }
  const tex = new THREE.DataTexture(data, N, 2, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

function buildBlackHoleSystem(sys) {
  const host = sys?.host || "";
  const isDormant = host.startsWith("Gaia BH");
  const isSMBH = host.includes("Sagittarius A*");
  const massSolar = isSMBH ? 4.3e6 : getBlackHoleMassSolar(host);
  // Visual Schwarzschild scale proportional to M / 20 M_sun (capped for SMBH vs stellar BHs)
  const bhR = isSMBH
    ? SUN_RADIUS_PC * 1.6
    : SUN_RADIUS_PC * (0.45 + 0.045 * massSolar);

  const realStarsTex = buildRealStarsLensingTexture(sys?.pos || new THREE.Vector3(0, 0, 0));

  // Capture the real 3D background (stars, arms, nebulae) into a 1024px cubemap, hiding grid/DSO icons
  const cubeRT = new THREE.WebGLCubeRenderTarget(1024, {
    type: THREE.HalfFloatType,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const cubeCam = new THREE.CubeCamera(0.05, 250000, cubeRT);
  cubeCam.position.copy(orreryGroup.position);
  const prevVis = orreryGroup.visible;
  const prevGridVis = layers.grid.visible;
  const prevDsoVis = {
    bh: layers.dso.black_hole.visible,
    p: layers.dso.pulsar.visible,
    n: layers.dso.nebula.visible,
    c: layers.dso.cluster.visible,
  };
  orreryGroup.visible = false;
  layers.grid.visible = false;
  layers.dso.black_hole.visible = false;
  layers.dso.pulsar.visible = false;
  layers.dso.nebula.visible = false;
  layers.dso.cluster.visible = false;
  cubeCam.update(renderer, scene);
  orreryGroup.visible = prevVis;
  layers.grid.visible = prevGridVis;
  layers.dso.black_hole.visible = prevDsoVis.bh;
  layers.dso.pulsar.visible = prevDsoVis.p;
  layers.dso.nebula.visible = prevDsoVis.n;
  layers.dso.cluster.visible = prevDsoVis.c;
  state.activeBhCubeRT = cubeRT;

  const bhMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector3(0, 0, 0) },
      uScale: { value: bhR },
      uHasDisk: { value: isDormant ? 0.0 : 1.0 },
      uSpin: { value: isSMBH ? 0.7 : 0.45 },
      uRealStarsTex: { value: realStarsTex },
      uSkyCubemap: { value: cubeRT.texture },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uCenter;
      uniform float uScale;
      uniform float uHasDisk;
      uniform float uSpin;
      uniform sampler2D uRealStarsTex;
      uniform samplerCube uSkyCubemap;
      varying vec3 vWorldPos;
      #include <logdepthbuf_pars_fragment>

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float hash31(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm2(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise2(p);
          p = p * 2.07 + vec2(1.7, 9.2);
          a *= 0.5;
        }
        return v;
      }

      // True 3D cubemap refraction + Liouville-conserved real star pinpoints
      vec3 sampleLensedSky(vec3 dir, float defl) {
        float swirl = uSpin * 0.03 * smoothstep(0.45, 2.4, defl) * sin(uTime * 0.35);
        float ca = cos(swirl), sa = sin(swirl);
        vec3 d = normalize(vec3(ca * dir.x - sa * dir.z, dir.y, sa * dir.x + ca * dir.z));

        // Sample the real 3D Milky Way, nebulae & stars captured in the 1024px cubemap
        vec3 sky = textureCube(uSkyCubemap, d).rgb * 0.62;

        // Crisp pinpoint overlay of top 256 real catalog stars (Liouville-conserved)
        for (int i = 0; i < 256; i++) {
          float u = (float(i) + 0.5) / 256.0;
          vec4 posMag = texture2D(uRealStarsTex, vec2(u, 0.25));
          if (posMag.w <= 0.0) continue;
          float cosA = dot(d, posMag.xyz);
          if (cosA > 0.9996) {
            float angDist = 1.0 - cosA;
            float core = exp(-angDist * (240000.0 + (1.0 - posMag.w) * 140000.0));
            float halo = exp(-angDist * 45000.0) * 0.18;
            vec3 sCol = texture2D(uRealStarsTex, vec2(u, 0.75)).rgb;
            vec3 starRgb = mix(sCol, vec3(1.0), core * 0.60);
            sky += starRgb * (core + halo) * (0.55 + posMag.w * 1.15);
          }
        }
        return sky / (1.0 + sky * 0.45);
      }

      vec3 sampleAccretionVolume(vec3 hit, vec3 rayDir, out float extinction) {
        extinction = 0.0;
        if (uHasDisk < 0.5) return vec3(0.0);
        float r = length(hit.xz);
        if (r < 2.35 || r > 11.4) return vec3(0.0);

        float halfH = 0.08 + 0.04 * (r - 2.35);
        float pathLen = min(1.8, (2.0 * halfH) / max(0.20, abs(rayDir.y)));

        float u = clamp((r - 2.35) / (11.4 - 2.35), 0.0, 1.0);
        float radial = smoothstep(0.0, 0.08, u) * pow(max(1e-4, 1.0 - u), 1.45);
        float dCrest = (r - 2.65) / 0.38;
        float innerCrest = 0.95 * exp(-(dCrest * dCrest));

        // Smooth Keplerian sheared gas & dust filaments
        float theta = atan(hit.z, hit.x);
        float angSpeed = 1.55 / pow(r, 1.2);
        float spiral = theta - uTime * angSpeed + log(r) * 3.8;
        vec2 sc = vec2(cos(spiral), sin(spiral)) * r;

        float n1 = fbm2(sc * 0.52);
        float n2 = fbm2(sc * 1.35 + vec2(n1 * 2.4));
        float n3 = fbm2(sc * 3.60 - vec2(n2 * 1.8));
        float clouds = smoothstep(0.28, 0.76, n1 * 0.48 + n2 * 0.34 + n3 * 0.18);
        // Break up outer disk boundary into wispy clouds instead of a hard circle
        float edgeBreak = smoothstep(1.0, 0.55, u + (n1 - 0.5) * 0.32);
        float density = (radial * edgeBreak * 1.35 + innerCrest) * (0.14 + 1.35 * clouds);

        // Strong dark absorbing dust clouds carving silhouettes across the disk
        float dustMask = smoothstep(0.16, 0.85, u) * smoothstep(0.42, 0.72, n2 * 0.60 + n3 * 0.40);
        extinction = density * 0.35 + dustMask * 1.55;
        density *= (1.0 - 0.82 * dustMask);

        vec3 vel = vec3(-hit.z / r, 0.0, hit.x / r);
        float beta = 0.36 * sqrt(2.35 / r);
        float doppler = clamp(1.0 / (1.0 - beta * dot(vel, -rayDir)), 0.45, 2.05);
        float gravRed = sqrt(max(0.08, 1.0 - 1.0 / max(1.08, r)));
        float beam = pow(doppler * gravRed, 1.85);

        float lum = density * beam;
        vec3 coolCol = vec3(0.72, 0.24, 0.05);
        vec3 warmCol = vec3(1.0, 0.70, 0.28);
        vec3 hotCol = vec3(1.0, 0.96, 0.88);
        vec3 col = mix(coolCol, warmCol, clamp(lum * 0.85, 0.0, 1.0));
        col = mix(col, hotCol, smoothstep(0.65, 1.65, lum)) * lum * 1.25;
        return col;
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 ro = (cameraPosition - uCenter) / uScale;
        float roLen = length(ro);
        if (roLen > 120.0) discard;
        vec3 rd = normalize(vWorldPos - cameraPosition);

        float b = dot(ro, rd);
        float c = roLen * roLen - 11.8 * 11.8;
        if (c > 0.0) {
          float disc = b * b - c;
          if (disc < 0.0) discard;
          float tEnter = -b - sqrt(disc);
          if (tEnter > 0.0) ro += rd * tEnter;
        }

        vec3 p = ro;
        vec3 v = rd;
        vec3 L = cross(p, v);
        float h2 = dot(L, L);

        vec3 accum = vec3(0.0);
        float trans = 1.0;
        float minR = 1e6;

        for (int i = 0; i < 96; i++) {
          float r = length(p);
          minR = min(minR, r);
          if (r <= 1.04) {
            trans = 0.0;
            break;
          }
          if (r > 12.2 && dot(p, v) > 0.0) break;

          float ds = clamp(0.095 * (r - 0.82), 0.022, 0.50);
          float r2 = r * r;
          float r5 = min(r2 * r2 * r, 1e18);
          vec3 acc = p * (-1.5 * h2 / max(r5, 1e-4));

          vec3 pNext = p + v * ds + acc * (0.5 * ds * ds);
          float rNext = length(pNext);
          float r2Next = rNext * rNext;
          float r5Next = min(r2Next * r2Next * rNext, 1e18);
          vec3 accNext = pNext * (-1.5 * h2 / max(r5Next, 1e-4));
          vec3 vNext = normalize(v + (acc + accNext) * (0.5 * ds));

          if (uHasDisk > 0.5 && ((p.y > 0.0 && pNext.y <= 0.0) || (p.y < 0.0 && pNext.y >= 0.0))) {
            float frac = abs(p.y) / (abs(p.y) + abs(pNext.y) + 1e-6);
            vec3 hit = mix(p, pNext, frac);
            float ext = 0.0;
            vec3 diskCol = sampleAccretionVolume(hit, v, ext);
            if (ext > 0.001 || dot(diskCol, vec3(1.0)) > 0.001) {
              accum += trans * diskCol;
              trans *= exp(-ext);
              if (trans < 0.02) break;
            }
          }

          p = pNext;
          v = vNext;
        }

        float defl = acos(clamp(dot(rd, v), -1.0, 1.0));
        // Photon sphere ring (r = 1.5 r_s)
        if (trans > 0.01 && minR < 1.88 && minR > 1.04) {
          float dRing = (minR - 1.50) / 0.075;
          float graze = exp(-(dRing * dRing));
          vec3 ringCol = uHasDisk > 0.5 ? vec3(1.0, 0.86, 0.58) : vec3(0.75, 0.88, 1.0);
          accum += trans * ringCol * graze * (uHasDisk > 0.5 ? 1.25 : 0.95);
        }

        // Seamless cubemap refraction inside lensing sphere + pure black shadow
        float lensMask = smoothstep(0.02, 0.55, defl);
        if (trans > 0.01 && lensMask > 0.005) {
          vec3 lensedSky = sampleLensedSky(v, defl);
          accum += trans * lensedSky * lensMask;
        }

        float shadowMask = 1.0 - trans;
        float diskAlpha = max(accum.r, max(accum.g, accum.b));
        float alpha = clamp(max(shadowMask, max(lensMask * 0.85, diskAlpha)), 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(accum, alpha);
      }
    `,
  });
  state.activeFlareMaterials.push(bhMat);
  const bhMesh = new THREE.Mesh(new THREE.SphereGeometry(bhR * 12.0, 48, 32), bhMat);
  bhMesh.name = "blackHoleRaytracer";
  bhMesh.frustumCulled = false;
  bhMesh.renderOrder = 10;
  orreryGroup.add(bhMesh);

  // Relativistic Doppler-beamed synchrotron jets for active microquasars (not Sgr A*)
  const hasJets = /SS 433|GRS 1915|Cygnus X-1|V404/i.test(host);
  if (hasJets) {
    const isPrecessing = host.includes("SS 433");
    const jetLen = bhR * (isPrecessing ? 32.0 : 22.0);
    const jetMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 } },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        void main() {
          #include <logdepthbuf_fragment>
          // Soft volumetric edge falloff so cone edges never look like hard geometry
          float edge = pow(max(0.0, abs(dot(normalize(vNormalW), normalize(vViewDir)))), 2.4);
          float axial = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
          float wisp = 0.65 + 0.35 * sin(vUv.y * 24.0 - uTime * 7.0 + sin(vUv.x * 12.566) * 1.6);
          float knots = 0.55 + 0.45 * sin(vUv.y * 42.0 - uTime * 11.0);
          float alpha = edge * axial * wisp * knots * 0.32;
          vec3 col = mix(vec3(0.28, 0.56, 1.0), vec3(0.76, 0.52, 1.0), vUv.y);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    state.activeFlareMaterials.push(jetMat);
    const jetGroup = new THREE.Group();
    jetGroup.name = "blackHoleJets";
    if (isPrecessing) jetGroup.rotation.z = 0.35; // 20 deg precession cone
    for (const dir of [1, -1]) {
      // Narrow at base (bottom), wider outward (top)
      const jGeo = new THREE.CylinderGeometry(bhR * 2.2, bhR * 0.22, jetLen, 24, 1, true);
      jGeo.translate(0, bhR * 2.2 + jetLen * 0.5, 0);
      if (dir < 0) jGeo.rotateX(Math.PI);
      const jMesh = new THREE.Mesh(jGeo, jetMat);
      jMesh.frustumCulled = false;
      jetGroup.add(jMesh);
    }
    orreryGroup.add(jetGroup);
  }

  // Orbiting companion star for detached binary black holes (Gaia BH1, Gaia BH3)
  if (isDormant) {
    const compA = (host.includes("Gaia BH3") ? 16.0 : 1.4) * AU_TO_PC;
    const segs = 96;
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * compA, 0, Math.sin(a) * compA));
    }
    addOrbitLine(orreryGroup, pts, 0x38bdf8, 0.30);
    const compR = SUN_RADIUS_PC * (host.includes("Gaia BH3") ? 2.4 : 0.95);
    const compMat = makeStarSurfaceMaterial(host.includes("Gaia BH3") ? "#fdba74" : "#fde68a");
    state.activeStarShaderMat = compMat;
    const compStar = new THREE.Mesh(new THREE.SphereGeometry(compR, 48, 36), compMat);
    compStar.position.set(compA, 0, 0);
    orreryGroup.add(compStar);
  }
}

function buildPulsarSystem() {
  const nsR = SUN_RADIUS_PC * 0.35;
  const nsMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vPos;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vPos = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vPos;
      varying vec3 vViewDir;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float ndotv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 1e-4, 1.0);
        float poles = pow(abs(vPos.y), 3.0);
        float pulse = 0.85 + 0.15 * sin(uTime * 8.0);
        vec3 base = mix(vec3(0.18, 0.55, 1.0), vec3(0.85, 0.96, 1.0), pow(ndotv, 0.6));
        vec3 col = base * 1.15 + vec3(0.7, 0.95, 1.0) * poles * pulse * 1.1;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  state.activeFlareMaterials.push(nsMat);

  const pulsarGroup = new THREE.Group();
  pulsarGroup.name = "pulsarBeams";
  pulsarGroup.rotation.z = 0.42;

  pulsarGroup.add(new THREE.Mesh(new THREE.SphereGeometry(nsR, 48, 36), nsMat));
  state.activeCoronaShaderMat = makeStarCoronaShellMaterial("#38bdf8");
  pulsarGroup.add(new THREE.Mesh(new THREE.SphereGeometry(nsR * 2.1, 48, 36), state.activeCoronaShaderMat));

  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      #include <logdepthbuf_pars_fragment>

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        #include <logdepthbuf_fragment>
        float distFromPole = 1.0 - vUv.y;
        float axialFade = pow(clamp(vUv.y, 0.0, 1.0), 2.4) * smoothstep(1.0, 0.90, vUv.y);
        float edgeFade = pow(clamp(abs(dot(normalize(vNormal), normalize(vViewDir))), 1e-4, 1.0), 2.6);
        float turb = noise2(vec2(vUv.x * 10.0, distFromPole * 18.0 - uTime * 5.0));
        float shock = 0.55 + 0.45 * sin(distFromPole * 32.0 - uTime * 9.0 + turb * 2.5);
        float alpha = axialFade * edgeFade * (0.45 + 0.75 * turb * shock) * 0.68;
        vec3 col = mix(vec3(0.42, 0.28, 0.98), vec3(0.55, 0.92, 1.0), pow(vUv.y, 1.8) * 0.8 + turb * 0.2) * 1.4;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  state.activeFlareMaterials.push(beamMat);

  for (const dir of [1, -1]) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(nsR * 1.8, nsR * 16.0, 36, 1, true), beamMat);
    cone.position.y = dir * nsR * 8.5;
    cone.rotation.x = dir > 0 ? Math.PI : 0;
    pulsarGroup.add(cone);

    const innerCone = new THREE.Mesh(new THREE.ConeGeometry(nsR * 0.55, nsR * 14.0, 28, 1, true), beamMat);
    innerCone.position.y = dir * nsR * 7.5;
    innerCone.rotation.x = dir > 0 ? Math.PI : 0;
    pulsarGroup.add(innerCone);
  }

  const fieldMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float endFade = pow(max(1e-4, sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265)), 1.2);
        float pulse = 0.55 + 0.45 * sin(vUv.x * 20.0 - uTime * 4.5);
        gl_FragColor = vec4(vec3(0.38, 0.72, 1.0), endFade * pulse * 0.14);
      }
    `,
  });
  state.activeFlareMaterials.push(fieldMat);

  for (let i = 0; i < 10; i++) {
    const phi = (i / 10) * Math.PI * 2;
    const pts = [];
    const rEq = 2.6 + (i % 2) * 1.1;
    for (let k = 2; k <= 30; k++) {
      const theta = (k / 32) * Math.PI;
      const r = Math.max(0.85, rEq * Math.sin(theta) * Math.sin(theta));
      pts.push(new THREE.Vector3(
        r * Math.sin(theta) * Math.cos(phi),
        r * Math.cos(theta),
        r * Math.sin(theta) * Math.sin(phi)
      ));
    }
    const fGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.007, 6, false);
    const fMesh = new THREE.Mesh(fGeo, fieldMat);
    fMesh.scale.setScalar(nsR);
    pulsarGroup.add(fMesh);
  }

  const windMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r < 0.25 || r > 1.0) discard;
        float ang = atan(p.y, p.x);
        float ring = smoothstep(0.25, 0.52, r) * smoothstep(1.0, 0.52, r);
        float ripples = 0.6 + 0.4 * sin(r * 22.0 - uTime * 3.0 + sin(ang * 3.0));
        float tiltFade = smoothstep(0.05, 0.35, abs(dot(normalize(vNormal), normalize(vViewDir))));
        gl_FragColor = vec4(vec3(0.32, 0.65, 1.0), ring * ripples * tiltFade * 0.28);
      }
    `,
  });
  state.activeFlareMaterials.push(windMat);
  const windMesh = new THREE.Mesh(new THREE.PlaneGeometry(nsR * 10.0, nsR * 10.0), windMat);
  windMesh.rotation.x = Math.PI * 0.5;
  pulsarGroup.add(windMesh);

  orreryGroup.add(pulsarGroup);
}

export function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const KNOWN_EXOMOONS = {
  "Kepler-1625 b": [{ name: "Kepler-1625 b I (cand.)", a_km: 3000000, rade: 3.9, orbper: 22.0, iDeg: 4.0, color: "#67e8f9", teff: 320 }],
  "Kepler-1708 b": [{ name: "Kepler-1708 b I (cand.)", a_km: 740000, rade: 2.6, orbper: 4.6, iDeg: 2.0, color: "#93c5fd", teff: 280 }],
};

function makeAsteroidGeometry(radius, seed, isBilobed = false) {
  const geo = new THREE.IcosahedronGeometry(radius, 3);
  const pos = geo.attributes.position;
  const rand = mulberry32(seed);
  // Pre-generate 5 random crater centers on unit sphere
  const craters = [];
  for (let c = 0; c < 5; c++) {
    const th = rand() * Math.PI * 2;
    const z = rand() * 2 - 1;
    const s = Math.sqrt(Math.max(0, 1 - z * z));
    craters.push({
      x: s * Math.cos(th),
      y: z,
      z: s * Math.sin(th),
      r: 0.25 + rand() * 0.25,
      depth: 0.10 + rand() * 0.12,
    });
  }
  const ax = 1.32 + rand() * 0.35;
  const ay = 0.72 + rand() * 0.22;
  const az = 0.78 + rand() * 0.22;
  const ph1 = rand() * 10.0;
  const ph2 = rand() * 10.0;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const len = Math.hypot(vx, vy, vz) || 1.0;
    const nx = vx / len;
    const ny = vy / len;
    const nz = vz / len;

    // Multi-frequency rocky lumps
    let disp = 1.0
      + 0.16 * Math.sin(nx * 3.7 + ph1) * Math.cos(ny * 3.1 + ph2)
      + 0.09 * Math.sin(nz * 6.3 - ph2) * Math.cos(nx * 5.4 + ph1)
      + 0.05 * Math.sin((nx + ny + nz) * 11.2 + ph1);

    if (isBilobed) {
      // Contact-binary / dog-bone waist pinch along X
      disp *= 0.76 + 0.34 * Math.min(1.0, Math.abs(nx) * 1.35);
    }

    // Impact crater bowls
    for (let c = 0; c < craters.length; c++) {
      const cr = craters[c];
      const d = Math.hypot(nx - cr.x, ny - cr.y, nz - cr.z);
      if (d < cr.r) {
        const t = d / cr.r;
        disp -= cr.depth * (1.0 - t * t);
      }
    }

    pos.setXYZ(i, nx * radius * ax * disp, ny * radius * ay * disp, nz * radius * az * disp);
  }
  geo.computeVertexNormals();
  return geo;
}

let _beltRockTemplates = null;
function getBeltRockTemplateGeometries() {
  if (_beltRockTemplates) return _beltRockTemplates;
  _beltRockTemplates = [];
  for (let archetype = 0; archetype < 6; archetype++) {
    const geo = new THREE.IcosahedronGeometry(1.0, 2);
    const pos = geo.attributes.position;
    const rand = mulberry32(4103 + archetype * 977);

    const craters = [];
    const craterCount = archetype === 4 ? 7 : 5;
    for (let c = 0; c < craterCount; c++) {
      const th = rand() * Math.PI * 2;
      const z = rand() * 2 - 1;
      const s = Math.sqrt(Math.max(0, 1 - z * z));
      craters.push({
        x: s * Math.cos(th),
        y: z,
        z: s * Math.sin(th),
        r: (c === 0 && archetype === 4) ? 0.62 : (0.24 + rand() * 0.28),
        depth: (c === 0 && archetype === 4) ? 0.26 : (0.11 + rand() * 0.14),
      });
    }

    // Random fracture cleavage planes for angular collisional shard archetype
    const planes = [];
    for (let p = 0; p < 4; p++) {
      const th = rand() * Math.PI * 2;
      const z = rand() * 2 - 1;
      const s = Math.sqrt(Math.max(0, 1 - z * z));
      planes.push({
        nx: s * Math.cos(th),
        ny: z,
        nz: s * Math.sin(th),
        cut: 0.62 + rand() * 0.22,
      });
    }

    const ph1 = rand() * 12.0;
    const ph2 = rand() * 12.0;
    const ph3 = rand() * 12.0;

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const len = Math.hypot(vx, vy, vz) || 1.0;
      const nx = vx / len;
      const ny = vy / len;
      const nz = vz / len;

      let disp = 1.0
        + 0.18 * Math.sin(nx * 3.5 + ph1) * Math.cos(ny * 3.2 + ph2)
        + 0.11 * Math.sin(nz * 6.1 - ph2) * Math.cos(nx * 5.3 + ph3)
        + 0.06 * Math.sin((nx - ny + nz) * 10.4 + ph1);

      if (archetype === 0) {
        // Elongated craggy S-type monolith (Eros-like)
        disp *= 0.88 + 0.22 * Math.abs(nx);
      } else if (archetype === 1) {
        // Contact-binary bilobed dog-bone (Itokawa / Kleopatra-like)
        disp *= 0.64 + 0.52 * Math.min(1.0, Math.abs(nx) * 1.45);
      } else if (archetype === 2) {
        // Angular shattered collisional fragment with flat cleavage faces
        for (let p = 0; p < planes.length; p++) {
          const pl = planes[p];
          const dDot = nx * pl.nx + ny * pl.ny + nz * pl.nz;
          if (dDot > 0.15) {
            disp = Math.min(disp, pl.cut / Math.max(0.42, dDot));
          }
        }
      } else if (archetype === 3) {
        // Rubble-pile spinning-top diamond ridge (Bennu / Ryugu-like)
        const eqRidge = Math.pow(Math.max(0.0, 1.0 - Math.abs(ny)), 2.4);
        disp = disp * 0.86 + 0.26 * eqRidge;
      } else if (archetype === 5) {
        // Lumpy asymmetric boulder with dorsal spine ridge
        disp += 0.14 * Math.pow(Math.max(0.0, 1.0 - Math.abs(nz)), 3.0);
      }

      for (let c = 0; c < craters.length; c++) {
        const cr = craters[c];
        const d = Math.hypot(nx - cr.x, ny - cr.y, nz - cr.z);
        if (d < cr.r) {
          const t = d / cr.r;
          const rim = t > 0.76 ? 0.035 * Math.sin(((t - 0.76) / 0.24) * Math.PI) : 0.0;
          disp -= cr.depth * (1.0 - t * t) - rim;
        }
      }

      pos.setXYZ(i, nx * disp, ny * disp, nz * disp);
    }
    geo.computeVertexNormals();
    _beltRockTemplates.push(geo);
  }
  return _beltRockTemplates;
}

function makeFlaredDustVeilGeometry(innerAu, outerAu, flareSlope = 0.045, radialSegs = 28, thetaSegs = 144) {
  const sliceOffsets = [-1.85, -0.78, 0.0, 0.78, 1.85];
  const sliceWeights = [0.22, 0.56, 1.0, 0.56, 0.22];
  const sliceCount = sliceOffsets.length;
  const vertsPerSlice = (radialSegs + 1) * (thetaSegs + 1);
  const totalVerts = sliceCount * vertsPerSlice;
  const trisPerSlice = radialSegs * thetaSegs * 2;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const layerWeights = new Float32Array(totalVerts);
  const indices = new Uint32Array(sliceCount * trisPerSlice * 3);

  const inPc = innerAu * AU_TO_PC;
  const outPc = outerAu * AU_TO_PC;
  let vIdx = 0;
  let iIdx = 0;

  for (let s = 0; s < sliceCount; s++) {
    const baseVert = vIdx;
    const yFactor = sliceOffsets[s] * flareSlope;
    const w = sliceWeights[s];

    for (let r = 0; r <= radialSegs; r++) {
      const rf = r / radialSegs;
      const rPc = inPc + (outPc - inPc) * rf;
      const yPc = rPc * yFactor;
      for (let t = 0; t <= thetaSegs; t++) {
        const th = (t / thetaSegs) * Math.PI * 2;
        positions[vIdx * 3] = Math.cos(th) * rPc;
        positions[vIdx * 3 + 1] = yPc;
        positions[vIdx * 3 + 2] = -Math.sin(th) * rPc;
        normals[vIdx * 3] = 0;
        normals[vIdx * 3 + 1] = 1;
        normals[vIdx * 3 + 2] = 0;
        layerWeights[vIdx] = w;
        vIdx++;
      }
    }

    const rowStride = thetaSegs + 1;
    for (let r = 0; r < radialSegs; r++) {
      for (let t = 0; t < thetaSegs; t++) {
        const a = baseVert + r * rowStride + t;
        const b = a + rowStride;
        const c = a + 1;
        const d = b + 1;
        indices[iIdx++] = a;
        indices[iIdx++] = b;
        indices[iIdx++] = c;
        indices[iIdx++] = c;
        indices[iIdx++] = b;
        indices[iIdx++] = d;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("aLayerWeight", new THREE.BufferAttribute(layerWeights, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

function writeKepler3D(aAu, ecc, incRad, argPeri, ascNode, meanAnom, outPos, off3) {
  let E = meanAnom + ecc * Math.sin(meanAnom);
  for (let it = 0; it < 3; it++) {
    const f = E - ecc * Math.sin(E) - meanAnom;
    E -= f / (1.0 - ecc * Math.cos(E));
  }
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const sqrtOneMinusE2 = Math.sqrt(Math.max(0.0, 1.0 - ecc * ecc));
  const denom = Math.max(1e-6, 1.0 - ecc * cosE);
  const rPc = aAu * AU_TO_PC * denom;
  const cosNu = (cosE - ecc) / denom;
  const sinNu = (sqrtOneMinusE2 * sinE) / denom;

  const cosW = Math.cos(argPeri);
  const sinW = Math.sin(argPeri);
  // cos(argPeri + nu), sin(argPeri + nu)
  const cosU = cosW * cosNu - sinW * sinNu;
  const sinU = sinW * cosNu + cosW * sinNu;

  const xu = rPc * cosU;
  const zuFlat = -rPc * sinU;
  const yu = zuFlat * Math.sin(incRad);
  const zuInc = zuFlat * Math.cos(incRad);

  const cO = Math.cos(ascNode);
  const sO = Math.sin(ascNode);
  outPos[off3] = xu * cO + zuInc * sO;
  outPos[off3 + 1] = yu;
  outPos[off3 + 2] = -xu * sO + zuInc * cO;
}

const KNOWN_EXO_BELT_SYSTEMS = {
  Fomalhaut: [
    { innerAu: 8.0, outerAu: 13.5, eccMean: 0.08, incDeg: 5.5, style: "warm", rocks: 18000, meshes: 650, dust: 3800 },
    { innerAu: 133.0, outerAu: 158.0, eccMean: 0.12, forcedEcc: 0.11, forcedPeri: 0.65, incDeg: 3.8, style: "cold", rocks: 42000, meshes: 1250, dust: 8500 },
  ],
  Vega: [
    { innerAu: 11.0, outerAu: 17.5, eccMean: 0.09, incDeg: 6.5, style: "warm", rocks: 20000, meshes: 700, dust: 4200 },
    { innerAu: 76.0, outerAu: 132.0, eccMean: 0.14, incDeg: 8.5, style: "cold", rocks: 36000, meshes: 1050, dust: 7500 },
  ],
  "eps Eri": [
    { innerAu: 2.55, outerAu: 3.55, eccMean: 0.10, incDeg: 7.0, style: "warm", rocks: 22000, meshes: 800, dust: 4600 },
    { innerAu: 18.0, outerAu: 23.0, eccMean: 0.09, incDeg: 6.0, style: "mixed", rocks: 18000, meshes: 600, dust: 3600 },
    { innerAu: 36.0, outerAu: 68.0, eccMean: 0.13, incDeg: 9.0, style: "cold", rocks: 28000, meshes: 850, dust: 6000 },
  ],
  "tau Cet": [
    { innerAu: 6.5, outerAu: 52.0, eccMean: 0.15, incDeg: 10.5, style: "cold", rocks: 48000, meshes: 1450, dust: 9800 },
  ],
  "bet Pic": [
    { innerAu: 14.5, outerAu: 82.0, eccMean: 0.14, incDeg: 5.5, style: "mixed", rocks: 48000, meshes: 1500, dust: 10200 },
  ],
  "HD 69830": [
    { innerAu: 0.90, outerAu: 1.32, eccMean: 0.11, incDeg: 7.5, style: "warm", rocks: 42000, meshes: 1500, dust: 9200 },
    { innerAu: 3.4, outerAu: 5.8, eccMean: 0.12, incDeg: 8.5, style: "cold", rocks: 20000, meshes: 650, dust: 4200 },
  ],
  "HR 8799": [
    { innerAu: 6.0, outerAu: 10.2, eccMean: 0.10, incDeg: 6.5, style: "warm", rocks: 22000, meshes: 750, dust: 4500 },
    { innerAu: 92.0, outerAu: 152.0, eccMean: 0.14, incDeg: 9.5, style: "cold", rocks: 38000, meshes: 1100, dust: 8000 },
  ],
};

const _instMat = new THREE.Matrix4();
const _instQuat = new THREE.Quaternion();
const _instEuler = new THREE.Euler();
const _instPos = new THREE.Vector3();
const _instScale = new THREE.Vector3();
const _tmpVec3 = [0, 0, 0];

function pickBeltTaxonColor(style, zoneFrac, rand, outRgbSpec) {
  const shade = 0.80 + rand() * 0.36;
  const u = rand();
  if (style === "warm") {
    // Inner stony S-type -> mixed M-type metallic -> outer C-type carbonaceous gradient
    const cProb = Math.max(0.05, Math.min(0.84, (zoneFrac - 0.15) * 1.05));
    if (u < 0.08) {
      // M-type nickel-iron metallic
      outRgbSpec[0] = 0.54 * shade;
      outRgbSpec[1] = 0.55 * shade;
      outRgbSpec[2] = 0.58 * shade;
      outRgbSpec[3] = 0.62;
    } else if (u < 0.08 + (1.0 - cProb) * 0.22) {
      // V-type pale basaltic vestoid
      outRgbSpec[0] = 0.63 * shade;
      outRgbSpec[1] = 0.59 * shade;
      outRgbSpec[2] = 0.53 * shade;
      outRgbSpec[3] = 0.10;
    } else if (rand() < cProb) {
      // C-type dark carbonaceous chondrite
      outRgbSpec[0] = (0.21 + rand() * 0.08) * shade;
      outRgbSpec[1] = (0.195 + rand() * 0.07) * shade;
      outRgbSpec[2] = (0.18 + rand() * 0.065) * shade;
      outRgbSpec[3] = 0.04;
    } else {
      // S-type stony olivine-pyroxene silicate
      outRgbSpec[0] = (0.50 + rand() * 0.11) * shade;
      outRgbSpec[1] = (0.44 + rand() * 0.09) * shade;
      outRgbSpec[2] = (0.37 + rand() * 0.08) * shade;
      outRgbSpec[3] = 0.08;
    }
  } else if (style === "trojan") {
    // D-type & P-type organic-rich reddish-umber & dark charcoal
    if (u < 0.58) {
      outRgbSpec[0] = (0.32 + rand() * 0.09) * shade;
      outRgbSpec[1] = (0.23 + rand() * 0.07) * shade;
      outRgbSpec[2] = (0.19 + rand() * 0.06) * shade;
      outRgbSpec[3] = 0.05;
    } else {
      outRgbSpec[0] = (0.23 + rand() * 0.07) * shade;
      outRgbSpec[1] = (0.21 + rand() * 0.06) * shade;
      outRgbSpec[2] = (0.195 + rand() * 0.06) * shade;
      outRgbSpec[3] = 0.04;
    }
  } else if (style === "cold") {
    // Kuiper / TNO: irradiated reddish-brown tholins, weathered slate-charcoal, and dirty frosted water/methane ice
    if (u < 0.44) {
      // Tholin-coated cubewano / plutino
      outRgbSpec[0] = (0.44 + rand() * 0.11) * shade;
      outRgbSpec[1] = (0.31 + rand() * 0.08) * shade;
      outRgbSpec[2] = (0.25 + rand() * 0.07) * shade;
      outRgbSpec[3] = 0.08;
    } else if (u < 0.84) {
      // Dark icy-carbonaceous slate
      outRgbSpec[0] = (0.33 + rand() * 0.10) * shade;
      outRgbSpec[1] = (0.32 + rand() * 0.09) * shade;
      outRgbSpec[2] = (0.31 + rand() * 0.09) * shade;
      outRgbSpec[3] = 0.11;
    } else {
      // Frosted volatile-rich TNO
      outRgbSpec[0] = (0.55 + rand() * 0.09) * shade;
      outRgbSpec[1] = (0.57 + rand() * 0.09) * shade;
      outRgbSpec[2] = (0.60 + rand() * 0.09) * shade;
      outRgbSpec[3] = 0.28;
    }
  } else {
    // Mixed silicate-icy planetesimal belt
    if (u < 0.45) {
      outRgbSpec[0] = (0.46 + rand() * 0.10) * shade;
      outRgbSpec[1] = (0.40 + rand() * 0.09) * shade;
      outRgbSpec[2] = (0.34 + rand() * 0.08) * shade;
      outRgbSpec[3] = 0.09;
    } else {
      outRgbSpec[0] = (0.30 + rand() * 0.10) * shade;
      outRgbSpec[1] = (0.29 + rand() * 0.09) * shade;
      outRgbSpec[2] = (0.28 + rand() * 0.09) * shade;
      outRgbSpec[3] = 0.10;
    }
  }
}

function buildSystemAsteroidBelts(sys, lumSolar) {
  const beltGroup = new THREE.Group();
  beltGroup.name = "asteroidBelts";
  const rand = mulberry32(hashStr(`belts_${sys.host}`) ^ 0x9e3779b9);
  const gauss = () => {
    const u1 = Math.max(1e-6, rand());
    const u2 = rand();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(6.2831853 * u2);
  };

  const dDaysJ2000 = (Date.now() - J2000_MS) / 86400000.0;
  const beltGpuScale = isConstrainedGPU ? 0.36 : 1.0;
  const rgbSpec = [0.5, 0.45, 0.4, 0.08];
  const refFluxAu = Math.sqrt(Math.max(0.001, lumSolar));
  const refFluxPc = refFluxAu * AU_TO_PC;
  const realismVal = layers.strictOptical ? 1.0 : 0.0;
  let zodiacalOuterAu = 0;

  // Collect particles into 3 buffers:
  // 1) Solid depth-writing craggy boulders (cutout impostors)
  // 2) Ultra-dense multi-size stones, shards & fine gravel (alpha-conserving impostors)
  // 3) 3D instanced polygonal tumbling rock meshes (grouped into 6 archetypes)
  // 4) 3D anisotropic orbital-sheared volumetric dust clouds
  const boulderPos = [];
  const boulderCol = [];
  const boulderMeta = [];

  const gravelPos = [];
  const gravelCol = [];
  const gravelMeta = [];

  const dustPos = [];
  const dustCol = [];
  const dustMeta = [];

  const meshBuckets = [[], [], [], [], [], []];

  const pushAsteroidParticle = (x, y, z, refDistPc, style, zoneFrac) => {
    pickBeltTaxonColor(style, zoneFrac, rand, rgbSpec);
    const tierU = rand();
    const seed = rand();
    if (tierU < 0.125) {
      // Larger solid depth-writing boulders & major planetesimals (wide size power-law: 2.5 .. 13.8 px base)
      const isGiant = tierU < 0.024;
      const basePx = isGiant
        ? 6.4 + 7.4 * Math.pow(rand(), 2.0)
        : 2.5 + 3.8 * Math.pow(rand(), 1.65);
      boulderPos.push(x, y, z);
      boulderCol.push(rgbSpec[0], rgbSpec[1], rgbSpec[2]);
      boulderMeta.push(basePx, refDistPc, seed, rgbSpec[3]);
    } else {
      // Small-to-medium stones, collisional shards & dense fine gravel (0.40 .. 3.25 px base)
      const isMedStone = tierU < 0.31;
      const basePx = isMedStone
        ? 1.38 + 1.85 * Math.pow(rand(), 1.55)
        : 0.40 + 0.96 * Math.pow(rand(), 1.30);
      gravelPos.push(x, y, z);
      gravelCol.push(rgbSpec[0], rgbSpec[1], rgbSpec[2]);
      gravelMeta.push(basePx, refDistPc, seed, rgbSpec[3]);
    }
  };

  const pushMeshBoulder = (x, y, z, beltScalePc, style, zoneFrac) => {
    pickBeltTaxonColor(style, zoneFrac, rand, rgbSpec);
    const bucketIdx = Math.floor(rand() * 6);
    const u = rand();
    let sizeWeight;
    if (u < 0.62) sizeWeight = 0.12 + 0.20 * rand();
    else if (u < 0.88) sizeWeight = 0.32 + 0.36 * Math.pow(rand(), 1.35);
    else if (u < 0.975) sizeWeight = 0.68 + 0.42 * Math.pow(rand(), 1.55);
    else sizeWeight = 1.10 + 0.48 * Math.pow(rand(), 1.8);

    const spinDir = rand() > 0.5 ? 1.0 : -1.0;
    const spinSpeed = (0.05 + Math.pow(rand(), 1.4) * 0.26) * spinDir;
    meshBuckets[bucketIdx].push({
      x, y, z,
      rx: rand() * Math.PI * 2,
      ry: rand() * Math.PI * 2,
      rz: rand() * Math.PI * 2,
      sx: 1.05 + rand() * 0.48,
      sy: 0.68 + rand() * 0.34,
      sz: 0.74 + rand() * 0.38,
      r: rgbSpec[0],
      g: rgbSpec[1],
      b: rgbSpec[2],
      sizeWeight,
      beltScalePc,
      spinSpeed,
      seed: rand() * 100.0,
    });
  };

  const pushDustPuff = (x, y, z, radiusAu, alpha, style, zoneFrac) => {
    let dr, dg, db;
    if (style === "warm") {
      // Warm silicate ochre-tan transitioning outward to carbonaceous taupe-umber
      const t = Math.max(0, Math.min(1, zoneFrac));
      dr = 0.54 * (1 - t) + 0.34 * t + (rand() - 0.5) * 0.05;
      dg = 0.44 * (1 - t) + 0.30 * t + (rand() - 0.5) * 0.04;
      db = 0.34 * (1 - t) + 0.27 * t + (rand() - 0.5) * 0.04;
    } else if (style === "trojan") {
      dr = 0.38 + (rand() - 0.5) * 0.05;
      dg = 0.30 + (rand() - 0.5) * 0.04;
      db = 0.26 + (rand() - 0.5) * 0.04;
    } else if (style === "cold") {
      // Dusty tholin-taupe & frosty slate haze (never star-blue)
      const icy = rand() * 0.35;
      dr = 0.38 + icy * 0.22;
      dg = 0.34 + icy * 0.24;
      db = 0.33 + icy * 0.28;
    } else {
      dr = 0.45 + (rand() - 0.5) * 0.06;
      dg = 0.39 + (rand() - 0.5) * 0.05;
      db = 0.34 + (rand() - 0.5) * 0.05;
    }
    dustPos.push(x, y, z);
    dustCol.push(dr, dg, db);
    dustMeta.push(
      radiusAu * AU_TO_PC,
      alpha,
      rand(),
      1.75 + rand() * 1.15
    );
  };

  if (sys.host === "Sol") {
    // Live planetary longitudes for resonant Trojan swarms, Hilda triangle & Plutinos
    const jupLon = (34.40 * Math.PI) / 180 + dDaysJ2000 * ((Math.PI * 2) / 4332.59);
    const jupInc = (1.30 * Math.PI) / 180;
    const jupPeri = (14.75 * Math.PI) / 180;
    const nepLon = (304.88 * Math.PI) / 180 + dDaysJ2000 * ((Math.PI * 2) / 60182.0);

    // 1. MAIN ASTEROID BELT: Hungarias, Zones I/II/III (Kirkwood gaps + families), Cybeles & Hilda 3:2 Triangle
    const kirkwoodGaps = [
      [2.065, 0.026, 0.85], // 4:1
      [2.502, 0.034, 0.94], // 3:1
      [2.825, 0.030, 0.90], // 5:2
      [2.958, 0.022, 0.72], // 7:3
      [3.278, 0.042, 0.92], // 2:1
    ];
    // Collisional asteroid families: [aCenter, aSigma, incMeanDeg, eccMean]
    const families = [
      [2.24, 0.055, 5.2, 0.14],  // Flora
      [2.36, 0.050, 6.8, 0.10],  // Vesta
      [2.64, 0.060, 11.8, 0.15], // Eunomia
      [2.77, 0.055, 9.2, 0.12],  // Gefion / Ceres zone
      [2.87, 0.038, 2.2, 0.05],  // Koronis
      [3.01, 0.045, 10.0, 0.08], // Eos
      [3.14, 0.055, 1.6, 0.13],  // Themis
    ];

    const sampleMainBeltPos = (forDust = false) => {
      const reg = rand();
      let aAu, ecc, incRad, ascNode, argPeri, meanAnom, style = "warm";

      if (!forDust && reg < 0.035) {
        // Hungaria inner high-inclination group (1.78 - 2.00 AU)
        aAu = 1.80 + rand() * 0.20;
        ecc = 0.04 + Math.abs(gauss()) * 0.05;
        incRad = ((17.0 + gauss() * 5.0) * Math.PI) / 180;
        ascNode = rand() * Math.PI * 2;
        argPeri = rand() * Math.PI * 2;
        meanAnom = rand() * Math.PI * 2;
      } else if (!forDust && reg > 0.915) {
        if (reg < 0.952) {
          // Cybele outer belt group (3.35 - 3.68 AU)
          aAu = 3.36 + rand() * 0.32;
          ecc = 0.06 + Math.abs(gauss()) * 0.08;
          incRad = (Math.abs(gauss()) * 8.5 * Math.PI) / 180;
          ascNode = rand() * Math.PI * 2;
          argPeri = rand() * Math.PI * 2;
          meanAnom = rand() * Math.PI * 2;
          style = "trojan";
        } else {
          // Hilda 3:2 Dynamical Triangle: aphelia locked to L4, L5, L3 relative to live Jupiter!
          const lobe = Math.floor(rand() * 3);
          const aphelionLon = jupLon + Math.PI / 3 + lobe * ((Math.PI * 2) / 3) + gauss() * 0.22;
          const periLon = aphelionLon + Math.PI;
          aAu = 3.95 + gauss() * 0.075;
          ecc = 0.15 + rand() * 0.11;
          incRad = (Math.abs(gauss()) * 7.8 * Math.PI) / 180;
          ascNode = rand() * Math.PI * 2;
          argPeri = periLon - ascNode;
          meanAnom = rand() * Math.PI * 2;
          style = "trojan";
        }
      } else {
        // Core Main Belt (2.06 - 3.28 AU) with family clustering & Kirkwood resonance rejection
        const useFamily = rand() < (forDust ? 0.62 : 0.42);
        for (let attempt = 0; attempt < 10; attempt++) {
          if (useFamily) {
            const fam = families[Math.floor(rand() * families.length)];
            aAu = fam[0] + gauss() * fam[1];
          } else {
            // Smooth bell-weighted radial draw peaking around 2.68 AU
            const u = (rand() + rand() * 0.65) / 1.65;
            aAu = 2.04 + u * 1.28;
          }
          let survive = 1.0;
          for (let g = 0; g < kirkwoodGaps.length; g++) {
            const kg = kirkwoodGaps[g];
            const dx = (aAu - kg[0]) / kg[1];
            if (Math.abs(dx) < 2.2) {
              survive *= 1.0 - kg[2] * Math.exp(-dx * dx);
            }
          }
          if (aAu > 1.98 && aAu < 3.34 && rand() < survive) break;
        }

        // Combine proper eccentricity with Jupiter's secular forced eccentricity (~0.038 toward jupPeri)
        const eProp = Math.min(0.32, Math.abs(gauss()) * (forDust ? 0.07 : 0.11) + 0.02);
        const pAng = rand() * Math.PI * 2;
        const ex = eProp * Math.cos(pAng) + 0.038 * Math.cos(jupPeri);
        const ey = eProp * Math.sin(pAng) + 0.038 * Math.sin(jupPeri);
        ecc = Math.min(0.34, Math.hypot(ex, ey));
        const periLon = Math.atan2(ey, ex);

        const incSigma = forDust ? 4.8 : (rand() < 0.16 ? 15.5 : 7.4);
        incRad = (Math.abs(gauss()) * incSigma * Math.PI) / 180 * (rand() < 0.5 ? 1 : -1);
        ascNode = rand() * Math.PI * 2;
        argPeri = periLon - ascNode;

        // Subtle azimuthal collisional streaming clumps
        meanAnom = rand() * Math.PI * 2;
        if (rand() < 0.18) {
          meanAnom += 0.32 * Math.sin(aAu * 7.5 + meanAnom * 2.0);
        }
      }

      writeKepler3D(aAu, ecc, incRad, argPeri, ascNode, meanAnom, _tmpVec3, 0);
      const zoneFrac = Math.max(0, Math.min(1, (aAu - 2.05) / 1.35));
      return { aAu, style, zoneFrac };
    };

    const mainBeltRefPc = 5.4 * AU_TO_PC;
    const mainBeltMeshScalePc = 0.020 * AU_TO_PC;
    const mbRocks = Math.round(72000 * beltGpuScale);
    const mbMeshes = Math.round(3400 * beltGpuScale);
    const mbDust = Math.round(15000 * beltGpuScale);
    for (let i = 0; i < mbRocks; i++) {
      const s = sampleMainBeltPos(false);
      pushAsteroidParticle(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], mainBeltRefPc, s.style, s.zoneFrac);
    }
    for (let i = 0; i < mbMeshes; i++) {
      const s = sampleMainBeltPos(false);
      pushMeshBoulder(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], mainBeltMeshScalePc, s.style, s.zoneFrac);
    }
    for (let i = 0; i < mbDust; i++) {
      const s = sampleMainBeltPos(true);
      const puffRadAu = 0.11 + rand() * 0.22;
      const puffAlpha = 0.026 + rand() * 0.036;
      pushDustPuff(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], puffRadAu, puffAlpha, "warm", s.zoneFrac);
    }

    // Multi-slice flared gossamer dust veil for Main Asteroid Belt (Kirkwood gaps & IRAS dust bands)
    const mainVeilMat = makeBeltDustVeilMaterial({
      innerAu: 1.86,
      outerAu: 3.70,
      beltKind: 0,
      auToPc: AU_TO_PC,
      refFluxPc,
      realismMode: realismVal,
      starColor: sys.color,
      innerColor: "#9c7e5e",
      outerColor: "#4f4a45",
      opacity: 0.145,
    });
    state.activeFlareMaterials.push(mainVeilMat);
    const mainVeilMesh = new THREE.Mesh(makeFlaredDustVeilGeometry(1.86, 3.70, 0.048, 32, 160), mainVeilMat);
    mainVeilMesh.frustumCulled = false;
    mainVeilMesh.renderOrder = 3;
    beltGroup.add(mainVeilMesh);
    zodiacalOuterAu = 2.18;

    // 2. JUPITER L4 ("Greek") & L5 ("Trojan") ASYMMETRIC TADPOLE SWARMS (live Jupiter orbital frame!)
    const sampleTrojanPos = (forDust = false) => {
      // L4 has ~1.55x more Trojans than L5 in the real Solar System
      const isL4 = rand() < 0.608;
      const sign = isL4 ? 1.0 : -1.0;
      const u = gauss();
      // Asymmetric tadpole libration: steeper toward Jupiter, elongated banana tail toward L3
      let dLon = u > 0 ? u * 0.34 : u * 0.18;
      dLon = Math.max(-0.46, Math.min(0.88, dLon));
      const meanLon = jupLon + sign * (Math.PI / 3 + dLon);

      const radialLib = gauss() * (forDust ? 0.13 : 0.17) + dLon * 0.06;
      const aAu = 5.204 + radialLib;
      const ecc = Math.min(0.19, Math.abs(gauss()) * 0.062 + 0.015);
      const periLon = meanLon + (rand() - 0.5) * 1.4;

      // Broad Trojan inclination distribution centered around Jupiter's 1.3 deg orbital plane
      const localInc = (gauss() * (forDust ? 7.5 : 11.8) * Math.PI) / 180;
      const ascNode = (rand() - 0.5) * 0.9;
      const incRad = jupInc + localInc;
      const argPeri = periLon - ascNode;
      const meanAnom = meanLon - periLon;

      writeKepler3D(aAu, ecc, incRad, argPeri, ascNode, meanAnom, _tmpVec3, 0);
    };

    const trojanRefPc = 7.8 * AU_TO_PC;
    const trojanMeshScalePc = 0.032 * AU_TO_PC;
    const trRocks = Math.round(16000 * beltGpuScale);
    const trMeshes = Math.round(750 * beltGpuScale);
    const trDust = Math.round(3600 * beltGpuScale);
    for (let i = 0; i < trRocks; i++) {
      sampleTrojanPos(false);
      pushAsteroidParticle(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], trojanRefPc, "trojan", 0.8);
    }
    for (let i = 0; i < trMeshes; i++) {
      sampleTrojanPos(false);
      pushMeshBoulder(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], trojanMeshScalePc, "trojan", 0.8);
    }
    for (let i = 0; i < trDust; i++) {
      sampleTrojanPos(true);
      pushDustPuff(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], 0.24 + rand() * 0.34, 0.018 + rand() * 0.024, "trojan", 0.8);
    }

    // 3. KUIPER BELT (Plutinos, Cold Classical Core, Hot Classical, 47.8 AU Kuiper Cliff) & SCATTERED DISK
    const sampleKuiperPos = (forDust = false) => {
      const pop = rand();
      let aAu, ecc, incDeg;
      let ascNode = rand() * Math.PI * 2;
      let argPeri = rand() * Math.PI * 2;
      let meanAnom = rand() * Math.PI * 2;

      if (pop < 0.34) {
        // Cold Classical Kuiper Kernel (42.2 - 47.4 AU, razor-thin inclination, cut off at 47.8 AU Kuiper Cliff)
        aAu = Math.min(47.7, Math.max(41.6, 44.6 + gauss() * 1.45));
        ecc = Math.min(0.12, Math.abs(gauss()) * 0.045 + 0.01);
        incDeg = gauss() * (forDust ? 2.2 : 2.9);
      } else if (pop < 0.54) {
        // 3:2 Resonant Plutinos (~39.4 AU) protected from Neptune close encounters
        aAu = 39.42 + gauss() * 0.42;
        ecc = 0.14 + rand() * 0.14;
        incDeg = gauss() * (forDust ? 7.0 : 10.5);
        // Plutinos come to perihelion ~90 deg away from Neptune
        const safePeri = nepLon + (rand() < 0.5 ? 1 : -1) * (Math.PI * 0.5) + gauss() * 0.45;
        argPeri = safePeri - ascNode;
      } else if (pop < 0.80) {
        // Hot Classical Belt (30.4 - 47.6 AU)
        aAu = 30.5 + Math.pow(rand(), 0.78) * 17.1;
        ecc = Math.min(0.24, Math.abs(gauss()) * 0.09 + 0.02);
        incDeg = gauss() * (forDust ? 8.0 : 12.8);
      } else {
        // Scattered Disk (perihelia q ~ 31-39 AU, semi-major axes 48 - 84 AU, eccentric outer halo)
        const qAu = 31.0 + rand() * 9.5;
        aAu = 48.0 + Math.pow(rand(), 1.35) * 36.0;
        ecc = Math.min(0.52, Math.max(0.08, 1.0 - qAu / aAu));
        incDeg = gauss() * (forDust ? 10.5 : 16.5);
      }

      writeKepler3D(aAu, ecc, (incDeg * Math.PI) / 180, argPeri, ascNode, meanAnom, _tmpVec3, 0);
      const zoneFrac = Math.max(0, Math.min(1, (aAu - 30.0) / 45.0));
      return zoneFrac;
    };

    const kuiperRefPc = 40.0 * AU_TO_PC;
    const kuiperMeshScalePc = 0.22 * AU_TO_PC;
    const kbRocks = Math.round(84000 * beltGpuScale);
    const kbMeshes = Math.round(2100 * beltGpuScale);
    const kbDust = Math.round(15500 * beltGpuScale);
    for (let i = 0; i < kbRocks; i++) {
      const zf = sampleKuiperPos(false);
      pushAsteroidParticle(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], kuiperRefPc, "cold", zf);
    }
    for (let i = 0; i < kbMeshes; i++) {
      const zf = sampleKuiperPos(false);
      pushMeshBoulder(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], kuiperMeshScalePc, "cold", zf);
    }
    for (let i = 0; i < kbDust; i++) {
      const zf = sampleKuiperPos(true);
      const puffRadAu = 1.75 + rand() * 3.15;
      const puffAlpha = 0.026 + rand() * 0.036;
      pushDustPuff(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], puffRadAu, puffAlpha, "cold", zf);
    }

    const kuiperVeilMat = makeBeltDustVeilMaterial({
      innerAu: 29.6,
      outerAu: 82.0,
      beltKind: 1,
      auToPc: AU_TO_PC,
      refFluxPc,
      realismMode: realismVal,
      starColor: sys.color,
      innerColor: "#756053",
      outerColor: "#4d535c",
      opacity: 0.155,
    });
    state.activeFlareMaterials.push(kuiperVeilMat);
    const kuiperVeilMesh = new THREE.Mesh(makeFlaredDustVeilGeometry(29.6, 82.0, 0.062, 34, 160), kuiperVeilMat);
    kuiperVeilMesh.frustumCulled = false;
    kuiperVeilMesh.renderOrder = 3;
    beltGroup.add(kuiperVeilMesh);
  } else {
    // Famous observed debris-disk stars + dynamically stable asteroid/planetesimal belts in exoplanet systems
    let beltSpecs = KNOWN_EXO_BELT_SYSTEMS[sys.host] ? [...KNOWN_EXO_BELT_SYSTEMS[sys.host]] : null;

    if (!beltSpecs && sys.planets && sys.planets.length > 0) {
      beltSpecs = [];
      const planetRadiiAu = sys.planets
        .map((p, idx) => p.a_au || (p.orbper && p.orbper > 0 ? Math.pow(p.orbper / 365.25, 2 / 3) : 0.15 + idx * 0.25))
        .filter((a) => Number.isFinite(a) && a > 0)
        .sort((a, b) => a - b);

      if (planetRadiiAu.length > 0) {
        const snowAu = 2.65 * Math.sqrt(Math.max(0.002, lumSolar));
        // Check if snow-line zone is dynamically clear of planetary resonance sweeping (+-28%)
        const snowClear = planetRadiiAu.every((pa) => Math.abs(snowAu - pa) > pa * 0.30);
        if (snowClear && snowAu > 0.08 && snowAu < 45.0) {
          beltSpecs.push({
            innerAu: snowAu * 0.80,
            outerAu: snowAu * 1.26,
            eccMean: 0.11,
            incDeg: 7.5,
            style: "warm",
            rocks: 26000,
            meshes: 900,
            dust: 5400,
          });
        } else {
          // Check for a wide >= 2.7x inter-planetary orbital gap that can host a stable asteroid belt
          for (let k = 0; k < planetRadiiAu.length - 1; k++) {
            const ratio = planetRadiiAu[k + 1] / planetRadiiAu[k];
            if (ratio >= 2.75 && planetRadiiAu[k] > 0.06) {
              const mid = Math.sqrt(planetRadiiAu[k] * planetRadiiAu[k + 1]);
              beltSpecs.push({
                innerAu: mid * 0.80,
                outerAu: mid * 1.24,
                eccMean: 0.10,
                incDeg: 6.8,
                style: mid < snowAu * 1.4 ? "warm" : "mixed",
                rocks: 24000,
                meshes: 850,
                dust: 5000,
              });
              break;
            }
          }
        }

        // Outer Kuiper-analog planetesimal & collisional dust belt beyond the outermost planet
        const maxAu = planetRadiiAu[planetRadiiAu.length - 1];
        if (maxAu >= 0.25 && maxAu < 160.0) {
          beltSpecs.push({
            innerAu: maxAu * 1.42,
            outerAu: maxAu * 2.35,
            eccMean: 0.14,
            incDeg: 9.8,
            style: maxAu * 1.6 > snowAu ? "cold" : "mixed",
            rocks: 28000,
            meshes: 900,
            dust: 6000,
          });
        }
      }
    }

    if (beltSpecs && beltSpecs.length > 0) {
      for (const spec of beltSpecs) {
        const span = Math.max(0.02, spec.outerAu - spec.innerAu);
        const midAu = 0.5 * (spec.innerAu + spec.outerAu);
        const refPc = Math.max(0.18, midAu * 1.35) * AU_TO_PC;
        const meshScalePc = Math.max(0.0005, span * 0.016) * AU_TO_PC;
        const gap1 = spec.innerAu + span * 0.44;
        const gap2 = spec.innerAu + span * 0.68;
        const gapW = span * 0.032;

        const sampleSpecPos = (forDust = false) => {
          let aAu = midAu;
          for (let t = 0; t < 7; t++) {
            const u = (rand() + rand() * 0.55) / 1.55;
            aAu = spec.innerAu + u * span;
            const d1 = (aAu - gap1) / gapW;
            const d2 = (aAu - gap2) / gapW;
            const keep = (1.0 - 0.78 * Math.exp(-d1 * d1)) * (1.0 - 0.62 * Math.exp(-d2 * d2));
            if (rand() < keep) break;
          }
          const eProp = Math.min(0.35, Math.abs(gauss()) * spec.eccMean * (forDust ? 0.72 : 1.0));
          const pAng = rand() * Math.PI * 2;
          const fEcc = spec.forcedEcc || 0.025;
          const fPeri = spec.forcedPeri || 0.4;
          const ex = eProp * Math.cos(pAng) + fEcc * Math.cos(fPeri);
          const ey = eProp * Math.sin(pAng) + fEcc * Math.sin(fPeri);
          const ecc = Math.min(0.38, Math.hypot(ex, ey));
          const periLon = Math.atan2(ey, ex);

          const incRad = (gauss() * spec.incDeg * (forDust ? 0.68 : 1.0) * Math.PI) / 180;
          const ascNode = rand() * Math.PI * 2;
          const argPeri = periLon - ascNode;
          const meanAnom = rand() * Math.PI * 2;
          writeKepler3D(aAu, ecc, incRad, argPeri, ascNode, meanAnom, _tmpVec3, 0);
          return Math.max(0, Math.min(1, (aAu - spec.innerAu) / span));
        };

        const spRocks = Math.round(spec.rocks * beltGpuScale);
        const spMeshes = Math.round(spec.meshes * beltGpuScale);
        const spDust = Math.round(spec.dust * beltGpuScale);
        for (let i = 0; i < spRocks; i++) {
          const zf = sampleSpecPos(false);
          pushAsteroidParticle(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], refPc, spec.style, zf);
        }
        for (let i = 0; i < spMeshes; i++) {
          const zf = sampleSpecPos(false);
          pushMeshBoulder(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], meshScalePc, spec.style, zf);
        }
        for (let i = 0; i < spDust; i++) {
          const zf = sampleSpecPos(true);
          const puffRadAu = span * (0.075 + rand() * 0.14);
          pushDustPuff(_tmpVec3[0], _tmpVec3[1], _tmpVec3[2], puffRadAu, 0.022 + rand() * 0.030, spec.style, zf);
        }

        const veilMat = makeBeltDustVeilMaterial({
          innerAu: spec.innerAu * 0.94,
          outerAu: spec.outerAu * 1.12,
          beltKind: 2,
          auToPc: AU_TO_PC,
          refFluxPc,
          realismMode: realismVal,
          starColor: sys.color,
          innerColor: spec.style === "cold" ? "#6c594e" : "#9b7d5e",
          outerColor: spec.style === "cold" ? "#4b5159" : "#524c46",
          opacity: spec.style === "cold" ? 0.11 : 0.135,
        });
        state.activeFlareMaterials.push(veilMat);
        const flare = Math.min(0.10, Math.max(0.03, Math.sin((spec.incDeg * Math.PI) / 180) * 0.55));
        const veilMesh = new THREE.Mesh(
          makeFlaredDustVeilGeometry(spec.innerAu * 0.94, spec.outerAu * 1.12, flare, 26, 144),
          veilMat
        );
        veilMesh.frustumCulled = false;
        veilMesh.renderOrder = 3;
        beltGroup.add(veilMesh);
        if (spec.style === "warm" && (zodiacalOuterAu === 0 || spec.innerAu < zodiacalOuterAu)) {
          zodiacalOuterAu = spec.innerAu * 1.06;
        }
      }
    }
  }

  if (gravelPos.length === 0 && boulderPos.length === 0) return;

  // Assemble 6 real 3D InstancedMesh tumbling rock archetypes
  const templates = getBeltRockTemplateGeometries();
  const instRockMat = makeBeltInstancedRockMaterial(sys.color, refFluxPc, realismVal);
  state.activeFlareMaterials.push(instRockMat);

  for (let b = 0; b < 6; b++) {
    const items = meshBuckets[b];
    if (items.length === 0) continue;
    const geo = templates[b].clone();
    const rockColors = new Float32Array(items.length * 3);
    const rockProps = new Float32Array(items.length * 4);
    const instMesh = new THREE.InstancedMesh(geo, instRockMat, items.length);
    instMesh.frustumCulled = false;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      _instPos.set(it.x, it.y, it.z);
      _instEuler.set(it.rx, it.ry, it.rz);
      _instQuat.setFromEuler(_instEuler);
      _instScale.set(it.sx, it.sy, it.sz);
      _instMat.compose(_instPos, _instQuat, _instScale);
      instMesh.setMatrixAt(i, _instMat);

      rockColors[i * 3] = it.r;
      rockColors[i * 3 + 1] = it.g;
      rockColors[i * 3 + 2] = it.b;

      rockProps[i * 4] = it.sizeWeight;
      rockProps[i * 4 + 1] = it.beltScalePc;
      rockProps[i * 4 + 2] = it.spinSpeed;
      rockProps[i * 4 + 3] = it.seed;
    }

    geo.setAttribute("aRockColor", new THREE.InstancedBufferAttribute(rockColors, 3));
    geo.setAttribute("aRockProps", new THREE.InstancedBufferAttribute(rockProps, 4));
    instMesh.instanceMatrix.needsUpdate = true;
    beltGroup.add(instMesh);
  }

  // Solid depth-writing craggy boulder impostors
  if (boulderPos.length > 0) {
    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute("position", new THREE.Float32BufferAttribute(boulderPos, 3));
    bGeo.setAttribute("color", new THREE.Float32BufferAttribute(boulderCol, 3));
    bGeo.setAttribute("aRockMeta", new THREE.Float32BufferAttribute(boulderMeta, 4));
    const bMat = makeBeltRockImpostorMaterial({
      opaqueCutout: true,
      starColor: sys.color,
      refFluxPc,
      realismMode: realismVal,
    });
    state.activeFlareMaterials.push(bMat);
    const bPts = new THREE.Points(bGeo, bMat);
    bPts.frustumCulled = false;
    beltGroup.add(bPts);
  }

  // Ultra-dense multi-size stones, shards & fine gravel
  if (gravelPos.length > 0) {
    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute("position", new THREE.Float32BufferAttribute(gravelPos, 3));
    gGeo.setAttribute("color", new THREE.Float32BufferAttribute(gravelCol, 3));
    gGeo.setAttribute("aRockMeta", new THREE.Float32BufferAttribute(gravelMeta, 4));
    const gMat = makeBeltRockImpostorMaterial({
      opaqueCutout: false,
      starColor: sys.color,
      refFluxPc,
      realismMode: realismVal,
    });
    state.activeFlareMaterials.push(gMat);
    const gPts = new THREE.Points(gGeo, gMat);
    gPts.frustumCulled = false;
    gPts.renderOrder = 2;
    beltGroup.add(gPts);
  }

  // 3D anisotropic volumetric orbital-sheared dust clouds
  if (dustPos.length > 0) {
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute("position", new THREE.Float32BufferAttribute(dustPos, 3));
    dGeo.setAttribute("color", new THREE.Float32BufferAttribute(dustCol, 3));
    dGeo.setAttribute("aDustMeta", new THREE.Float32BufferAttribute(dustMeta, 4));
    const dMat = makeBeltVolumetricDustMaterial(sys.color, {
      refFluxPc,
      realismMode: realismVal,
      isZodiacal: false,
    });
    state.activeFlareMaterials.push(dMat);
    const dPts = new THREE.Points(dGeo, dMat);
    dPts.frustumCulled = false;
    dPts.renderOrder = 3;
    beltGroup.add(dPts);
  }

  // 3D Spherical F-Corona & Oblate-Spheroidal Zodiacal Dust Cloud (100% 3D particles — same micrometeoroid grains + volumetric dust wisps, zero 2D planes)
  const subInnerAu = Math.max(0.032, 0.042 * refFluxAu);
  if (zodiacalOuterAu > subInnerAu * 2.2) {
    const zodGroup = new THREE.Group();
    zodGroup.name = "zodiacalLightCloud";
    zodGroup.userData.isZodiacal = true;
    zodGroup.visible = layers.zodiacalDust;

    const zSpan = zodiacalOuterAu - subInnerAu;
    const sampleZodiacal3D = (outArr, off3) => {
      // 45% isotropic 3D spherical F-corona / Oort-Halley cometary halo + 55% puffy 3D oblate JFC/Poynting-Robertson spheroid
      const isSphericalHalo = rand() < 0.45;
      let rAu;
      if (isSphericalHalo) {
        rAu = subInnerAu + Math.pow(rand(), 2.15) * (zSpan * 0.92);
      } else {
        rAu = subInnerAu + Math.pow(rand(), 1.62) * zSpan;
        if (sys.host === "Sol" && rand() < 0.07) {
          rAu = Math.max(subInnerAu, Math.min(zodiacalOuterAu, 1.00 + gauss() * 0.075));
        }
      }
      const radialT = Math.max(0, Math.min(1, (rAu - subInnerAu) / zSpan));

      let sinLat;
      if (isSphericalHalo) {
        // Full 4*pi 3D sphere (-90 deg to +90 deg) with gentle slight equatorial warmth
        const iso = rand() * 2.0 - 1.0;
        sinLat = Math.sign(iso) * Math.pow(Math.abs(iso), 1.12);
      } else {
        // Thick 3D oblate spheroid: aspect ~0.68 (nearly spherical) near F-corona -> ~0.28 merging into inner asteroid belt
        const oblateSigma = 0.68 - 0.40 * radialT;
        sinLat = Math.tanh(gauss() * oblateSigma);
      }
      const cosLat = Math.sqrt(Math.max(0.0, 1.0 - sinLat * sinLat));
      const lon = rand() * Math.PI * 2;
      const rPc = rAu * AU_TO_PC;

      outArr[off3] = rPc * cosLat * Math.cos(lon);
      outArr[off3 + 1] = rPc * sinLat;
      outArr[off3 + 2] = -rPc * cosLat * Math.sin(lon);
      return { rAu, radialT, cosLat };
    };

    // 1) Fine 3D sunlit micrometeoroid & silicate grains (same rocky grain particle shader as the asteroid belt)
    const zGrainCount = Math.round((sys.host === "Sol" ? 28000 : 15000) * beltGpuScale);
    const zgPos = new Float32Array(zGrainCount * 3);
    const zgCol = new Float32Array(zGrainCount * 3);
    const zgMeta = new Float32Array(zGrainCount * 4);
    const zgRefPc = Math.max(0.35, zodiacalOuterAu * 1.15) * AU_TO_PC;

    for (let i = 0; i < zGrainCount; i++) {
      const s = sampleZodiacal3D(zgPos, i * 3);
      pickBeltTaxonColor("warm", s.radialT * 0.65, rand, rgbSpec);
      // Warm F-corona baked-silicate golden-ochre boost closer to the star
      const warmIn = 1.0 - s.radialT;
      zgCol[i * 3] = Math.min(0.68, rgbSpec[0] * (1.0 + 0.22 * warmIn));
      zgCol[i * 3 + 1] = Math.min(0.60, rgbSpec[1] * (1.0 + 0.14 * warmIn));
      zgCol[i * 3 + 2] = Math.min(0.50, rgbSpec[2] * (1.0 + 0.04 * warmIn));

      const isMeteoroid = rand() < 0.03;
      const basePx = isMeteoroid
        ? 0.95 + 0.85 * Math.pow(rand(), 1.6)
        : 0.22 + 0.64 * Math.pow(rand(), 1.75);
      zgMeta[i * 4] = basePx;
      zgMeta[i * 4 + 1] = zgRefPc;
      zgMeta[i * 4 + 2] = rand();
      zgMeta[i * 4 + 3] = rgbSpec[3];
    }

    const zgGeo = new THREE.BufferGeometry();
    zgGeo.setAttribute("position", new THREE.BufferAttribute(zgPos, 3));
    zgGeo.setAttribute("color", new THREE.BufferAttribute(zgCol, 3));
    zgGeo.setAttribute("aRockMeta", new THREE.BufferAttribute(zgMeta, 4));
    const zgMat = makeBeltRockImpostorMaterial({
      opaqueCutout: false,
      starColor: sys.color,
      refFluxPc,
      realismMode: realismVal,
    });
    state.activeFlareMaterials.push(zgMat);
    const zgPts = new THREE.Points(zgGeo, zgMat);
    zgPts.frustumCulled = false;
    zgPts.renderOrder = 2;
    zodGroup.add(zgPts);

    // 2) 3D volumetric misty dust cloud particles enveloping the 3D sphere & oblate halo
    const zDustCount = Math.round((sys.host === "Sol" ? 16500 : 9000) * beltGpuScale);
    const zPos = new Float32Array(zDustCount * 3);
    const zCol = new Float32Array(zDustCount * 3);
    const zMeta = new Float32Array(zDustCount * 4);

    for (let i = 0; i < zDustCount; i++) {
      const s = sampleZodiacal3D(zPos, i * 3);
      const t = s.radialT;
      zCol[i * 3] = 0.64 * (1 - t) + 0.46 * t + (rand() - 0.5) * 0.04;
      zCol[i * 3 + 1] = 0.52 * (1 - t) + 0.38 * t + (rand() - 0.5) * 0.04;
      zCol[i * 3 + 2] = 0.38 * (1 - t) + 0.31 * t + (rand() - 0.5) * 0.03;

      const puffRadAu = Math.max(0.020, s.rAu * (0.16 + rand() * 0.22));
      const inwardBoost = 0.85 + 0.85 * Math.pow(1.0 - t, 1.55);
      // Isotropic 1.05 near the 3D poles so polar clouds stay round; gently sheared ~1.75 near the equator
      const aniso = 1.04 + 0.74 * (s.cosLat * s.cosLat) * rand();
      zMeta[i * 4] = puffRadAu * AU_TO_PC;
      zMeta[i * 4 + 1] = (0.010 + rand() * 0.015) * inwardBoost;
      zMeta[i * 4 + 2] = rand();
      zMeta[i * 4 + 3] = aniso;
    }

    const zGeo = new THREE.BufferGeometry();
    zGeo.setAttribute("position", new THREE.BufferAttribute(zPos, 3));
    zGeo.setAttribute("color", new THREE.BufferAttribute(zCol, 3));
    zGeo.setAttribute("aDustMeta", new THREE.BufferAttribute(zMeta, 4));
    const zMat = makeBeltVolumetricDustMaterial(sys.color, {
      refFluxPc,
      realismMode: realismVal,
      isZodiacal: true,
    });
    state.activeFlareMaterials.push(zMat);
    const zPts = new THREE.Points(zGeo, zMat);
    zPts.frustumCulled = false;
    zPts.renderOrder = 3;
    zodGroup.add(zPts);

    beltGroup.add(zodGroup);
  }

  orreryGroup.add(beltGroup);
}

function makeEquatorialRingGeometry(innerR, outerR, radialSegs = 64, thetaSegs = 160) {
  const totalVerts = (radialSegs + 1) * (thetaSegs + 1);
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(radialSegs * thetaSegs * 6);

  let v = 0;
  for (let r = 0; r <= radialSegs; r++) {
    const rad = innerR + (outerR - innerR) * (r / radialSegs);
    for (let t = 0; t <= thetaSegs; t++) {
      const th = (t / thetaSegs) * Math.PI * 2;
      positions[v * 3] = Math.cos(th) * rad;
      positions[v * 3 + 1] = 0;
      positions[v * 3 + 2] = -Math.sin(th) * rad;
      normals[v * 3] = 0;
      normals[v * 3 + 1] = 1;
      normals[v * 3 + 2] = 0;
      v++;
    }
  }

  let ii = 0;
  const stride = thetaSegs + 1;
  for (let r = 0; r < radialSegs; r++) {
    for (let t = 0; t < thetaSegs; t++) {
      const a = r * stride + t;
      const b = a + stride;
      const c = a + 1;
      const d = b + 1;
      indices[ii++] = a;
      indices[ii++] = b;
      indices[ii++] = c;
      indices[ii++] = c;
      indices[ii++] = b;
      indices[ii++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

function resolvePlanetRingSpec(p, sys, aAu, lumSolar) {
  const PROFILE_MAP = {
    saturn: { id: 0, inM: 1.10, outM: 4.65, viewMult: 3.9, count: 8500 },
    jupiter: { id: 1, inM: 1.22, outM: 3.12, viewMult: 4.1, count: 7200 },
    uranus: { id: 2, inM: 1.38, outM: 4.12, viewMult: 4.5, count: 6400 },
    neptune: { id: 3, inM: 1.60, outM: 2.62, viewMult: 3.9, count: 5200 },
    haumea: { id: 4, inM: 2.64, outM: 2.96, viewMult: 4.6, count: 3600 },
    quaoar: { id: 5, inM: 4.35, outM: 7.55, viewMult: 9.8, count: 4600 },
    chariklo: { id: 6, inM: 2.98, outM: 3.32, viewMult: 5.0, count: 3600 },
  };
  if (p.ringProfile && PROFILE_MAP[p.ringProfile]) {
    return { profileKey: p.ringProfile, ...PROFILE_MAP[p.ringProfile] };
  }
  const nm = p.name || "";
  if (/PDS 70 [bc]/i.test(nm)) {
    p.ringSummary = "Circumplanetary Moon-Forming Ring Disk (1.4–2.85 R_p)";
    p.ringComposition = "Silicate & icy dust grains + accreting pebble ringlets (ALMA)";
    return { profileKey: "exo_dust", id: 8, inM: 1.32, outM: 2.92, viewMult: 4.2, count: 4500 };
  }
  if (/HIP 41378 f/i.test(nm)) {
    p.ringSummary = "Opaque Multi-Band Exo-Ring System (1.3–2.5 R_p)";
    p.ringComposition = "Crystalline water-ice & silicate boulders";
    return { profileKey: "exo_ice", id: 7, inM: 1.28, outM: 2.52, viewMult: 3.9, count: 4800 };
  }
  if (sys.host !== "Sol" && (p.rade || 1.2) >= 4.2) {
    const subLimitAu = 0.85 * Math.sqrt(Math.max(0.001, lumSolar));
    if (aAu >= subLimitAu) {
      const rRand = mulberry32(hashStr(`exoring_${nm || sys.host}`));
      if (p.hasRing || rRand() < 0.36) {
        const snowAu = 2.5 * Math.sqrt(Math.max(0.001, lumSolar));
        const isIcy = aAu >= snowAu;
        if (!p.ringSummary) {
          p.ringSummary = isIcy
            ? "Multi-Band Roche Ring System (1.3–2.45 R_p)"
            : "Narrow Dusty Roche Ring System (1.4–2.85 R_p)";
          p.ringComposition = isIcy
            ? "Crystalline water-ice boulders & frost grains (beyond snow line)"
            : "Dark silicate rock dust & irradiated carbon organics";
        }
        return isIcy
          ? { profileKey: "exo_ice", id: 7, inM: 1.28, outM: 2.52, viewMult: 3.9, count: 4200 }
          : { profileKey: "exo_dust", id: 8, inM: 1.32, outM: 2.90, viewMult: 4.1, count: 3800 };
      }
    }
  }
  if (p.hasRing) {
    return { profileKey: "exo_ice", id: 7, inM: 1.28, outM: 2.52, viewMult: 3.9, count: 4200 };
  }
  return null;
}

function buildPlanetaryRingSystem(p, sys, aAu, lumSolar, starR, pRadius, tiltGroup) {
  const spec = resolvePlanetRingSpec(p, sys, aAu, lumSolar);
  if (!spec) return null;

  // Ensure ringed exoplanets without catalog obliquity get a realistic axial tilt (14-32 deg) so rings catch sunlight
  if (!p.tiltDeg) {
    const tRand = mulberry32(hashStr(`tilt_${p.name || sys.host}`));
    const autoTiltDeg = (14.0 + tRand() * 18.0) * (tRand() > 0.5 ? 1 : -1);
    tiltGroup.rotation.x = (-autoTiltDeg * Math.PI) / 180;
  }

  const refFluxPc = Math.sqrt(Math.max(0.001, lumSolar)) * AU_TO_PC;
  const realismVal = layers.strictOptical ? 1.0 : 0.0;
  const seed = (hashStr(p.name || "ring") % 10000) * 0.0017;

  const ringGroup = new THREE.Group();
  ringGroup.name = `rings_${p.name}`;

  const sheetGeo = makeEquatorialRingGeometry(pRadius * spec.inM, pRadius * spec.outM, 84, 180);
  const sheetMat = makePlanetaryRingMaterial({
    profileId: spec.id,
    planetRadius: pRadius,
    starRadius: starR,
    refFluxPc,
    realismMode: realismVal,
    ringTex: p.ringTex ? getCachedTexture(p.ringTex, true) : null,
    starColor: sys.color,
    seed,
  });
  const sheetMesh = new THREE.Mesh(sheetGeo, sheetMat);
  sheetMesh.renderOrder = 4;
  ringGroup.add(sheetMesh);

  // 3D Ring Particle & Toroidal Halo Layer (water-ice boulders, Lorentz-puffed Jupiter 3D Halo, Uranus carbon ringlets, Neptune/Quaoar clumpy arcs)
  const rand = mulberry32(hashStr(`ringpts_${p.name}`) ^ 0x517cc1b7);
  const gauss = () => {
    const u1 = Math.max(1e-6, rand());
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(6.2831853 * rand());
  };

  const count = Math.round(spec.count * (isConstrainedGPU ? 0.42 : 1.0));
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const meta = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    let rMult = 1.8;
    let th = rand() * Math.PI * 2;
    let yMult = gauss() * 0.003;
    let cr = 0.85, cg = 0.84, cb = 0.80;
    let basePx = 0.65 + Math.pow(rand(), 2.0) * 1.8;
    let alpha = 0.45;
    let dustFrac = 0.15;

    if (spec.id === 0) {
      // SATURN: C, B, A crystalline water-ice snowballs/boulders + F braided strand + 3D blue Enceladus E-ring ice geyser mist
      const u = rand();
      if (u < 0.14) {
        // C Ring (dirty ice + carbonaceous trace)
        rMult = 1.24 + rand() * 0.28;
        cr = 0.56 + rand() * 0.10; cg = 0.52 + rand() * 0.09; cb = 0.47 + rand() * 0.08;
        alpha = 0.34;
      } else if (u < 0.56) {
        // B Ring (brightest, densest pure crystalline water ice boulders)
        rMult = 1.53 + rand() * 0.415;
        const sh = 0.86 + rand() * 0.18;
        cr = 0.94 * sh; cg = 0.89 * sh; cb = 0.79 * sh;
        basePx = 0.75 + Math.pow(rand(), 1.9) * 2.3;
        alpha = 0.65;
      } else if (u < 0.83) {
        // A Ring (avoiding Encke gap at 2.215)
        rMult = 2.035 + rand() * 0.232;
        if (Math.abs(rMult - 2.215) < 0.008) rMult += 0.016;
        const sh = 0.82 + rand() * 0.18;
        cr = 0.90 * sh; cg = 0.87 * sh; cb = 0.80 * sh;
        alpha = 0.55;
      } else if (u < 0.88) {
        // Braided narrow F Ring (2.322 R_S)
        rMult = 2.322 + 0.003 * Math.sin(th * 5.0) + gauss() * 0.004;
        cr = 0.92; cg = 0.90; cb = 0.86;
        alpha = 0.52;
        dustFrac = 0.65;
      } else {
        // 3D Toroidal Enceladus E-Ring (sub-micron blue water-ice geyser crystals!)
        rMult = Math.max(2.95, Math.min(4.60, 3.95 + gauss() * 0.42));
        yMult = gauss() * 0.085;
        cr = 0.54; cg = 0.76; cb = 0.98;
        basePx = 2.2 + rand() * 2.8;
        alpha = 0.065;
        dustFrac = 0.95;
      }
    } else if (spec.id === 1) {
      // JUPITER: Puffy 3D Lorentz-force Donut Halo (20,000 km thick!) + Main Ring + Gossamer dark silicate rock dust
      const u = rand();
      cr = 0.50 + (rand() - 0.5) * 0.08;
      cg = 0.36 + (rand() - 0.5) * 0.06;
      cb = 0.28 + (rand() - 0.5) * 0.05;
      dustFrac = 0.95;
      if (u < 0.50) {
        // 3D Toroidal Donut Halo Ring (1.25 - 1.72 R_J, thick vertical puff +-0.16 R_J!)
        rMult = 1.26 + rand() * 0.45;
        const innerPuff = 1.0 - (rMult - 1.26) / 0.55;
        yMult = gauss() * (0.045 + 0.095 * innerPuff);
        basePx = 1.8 + rand() * 2.6;
        alpha = 0.075;
      } else if (u < 0.82) {
        // Sharp Main Ring (1.72 - 1.805 R_J, bounded by Adrastea & Metis)
        rMult = 1.72 + rand() * 0.084;
        yMult = gauss() * 0.004;
        basePx = 0.85 + rand() * 1.5;
        alpha = 0.22;
      } else {
        // Amalthea & Thebe boxy 3D Gossamer sheets
        const isThebe = rand() > 0.68;
        rMult = isThebe ? (1.81 + rand() * 1.26) : (1.81 + rand() * 0.72);
        yMult = (rand() * 2.0 - 1.0) * (isThebe ? 0.065 : 0.036);
        basePx = 2.0 + rand() * 2.5;
        alpha = isThebe ? 0.032 : 0.048;
      }
    } else if (spec.id === 2) {
      // URANUS: Radiation-blackened carbon/tholin boulders along 9 narrow rings + Zeta/Nu dust + Blue Water-Ice Mu ring
      const narrowRadii = [1.637, 1.652, 1.666, 1.750, 1.787, 1.846, 1.863, 1.890];
      const u = rand();
      if (u < 0.42) {
        // Eccentric asymmetric Epsilon Ring (widest & densest dark boulder ring)
        const epsC = 2.001 + 0.015 * Math.cos(th - 0.6);
        const epsW = 0.006 + 0.011 * (0.5 + 0.5 * Math.cos(th - 0.6));
        rMult = epsC + (rand() * 2.0 - 1.0) * epsW;
        const sh = 0.80 + rand() * 0.35;
        cr = 0.28 * sh; cg = 0.29 * sh; cb = 0.32 * sh;
        basePx = 0.75 + Math.pow(rand(), 1.8) * 1.9;
        alpha = 0.65;
        dustFrac = 0.10;
      } else if (u < 0.78) {
        // Other 8 narrow carbon-coated boulder rings (6, 5, 4, alpha, beta, eta, gamma, delta)
        const c = narrowRadii[Math.floor(rand() * narrowRadii.length)];
        rMult = c + gauss() * 0.0032;
        const sh = 0.78 + rand() * 0.35;
        cr = 0.27 * sh; cg = 0.28 * sh; cb = 0.31 * sh;
        alpha = 0.52;
        dustFrac = 0.12;
      } else if (u < 0.88) {
        // Inner JWST Zeta & Nu reddish-charcoal dust
        rMult = rand() < 0.65 ? (1.40 + rand() * 0.21) : (2.60 + gauss() * 0.07);
        yMult = gauss() * 0.015;
        cr = 0.44; cg = 0.33; cb = 0.30;
        basePx = 1.9 + rand() * 2.2;
        alpha = 0.075;
        dustFrac = 0.92;
      } else {
        // Outer Mu Ring: bright blue pure sub-micron water ice fed by moon Mab!
        rMult = Math.max(3.32, Math.min(4.08, 3.76 + gauss() * 0.18));
        yMult = gauss() * 0.045;
        cr = 0.46; cg = 0.72; cb = 0.98;
        basePx = 2.0 + rand() * 2.5;
        alpha = 0.085;
        dustFrac = 0.94;
      }
    } else if (spec.id === 3) {
      // NEPTUNE: Dark reddish irradiated organic tholin dust & 5 famous clumpy Adams Ring Arcs
      const arcCenters = [0.42, 0.58, 0.76, 0.88, 1.08];
      const arcWidths = [0.042, 0.058, 0.050, 0.050, 0.095];
      const u = rand();
      cr = 0.48 + (rand() - 0.5) * 0.08;
      cg = 0.34 + (rand() - 0.5) * 0.06;
      cb = 0.30 + (rand() - 0.5) * 0.05;
      if (u < 0.54) {
        // Concentrated inside the 5 clumpy Adams Ring Arcs (Courage, Liberte, Egalite 1&2, Fraternite)
        const aIdx = rand() < 0.36 ? 4 : Math.floor(rand() * 5);
        th = arcCenters[aIdx] + gauss() * arcWidths[aIdx];
        rMult = 2.541 + gauss() * 0.0055;
        cr = 0.56; cg = 0.40; cb = 0.35;
        basePx = 0.8 + Math.pow(rand(), 1.8) * 1.8;
        alpha = 0.55;
        dustFrac = 0.48;
      } else if (u < 0.72) {
        // Continuous faint Adams & Arago background ring
        rMult = (rand() < 0.7 ? 2.541 : 2.312) + gauss() * 0.006;
        alpha = 0.16;
        dustFrac = 0.85;
      } else if (u < 0.88) {
        // LeVerrier Ring & Lassell dust sheet
        rMult = rand() < 0.6 ? (2.148 + gauss() * 0.006) : (2.15 + rand() * 0.16);
        alpha = 0.20;
        dustFrac = 0.88;
      } else {
        // Broad faint Galle inner dust ring
        rMult = 1.69 + gauss() * 0.045;
        yMult = gauss() * 0.014;
        basePx = 1.8 + rand() * 2.0;
        alpha = 0.07;
        dustFrac = 0.94;
      }
    } else if (spec.id === 4) {
      // HAUMEA: Crystalline water ice + silicate/organics 3:1 resonance ring (2.72 - 2.88 R_H)
      rMult = 2.72 + rand() * 0.16;
      const sh = 0.85 + rand() * 0.20;
      cr = 0.78 * sh; cg = 0.82 * sh; cb = 0.88 * sh;
      alpha = 0.58;
      dustFrac = 0.16;
    } else if (spec.id === 5) {
      // 50000 QUAOAR: Beyond-Roche Q2R (4.52 R_Q) & clumpy Q1R (7.36 R_Q) elastic crystalline water-ice rings
      if (rand() < 0.68) {
        // Outer Q1R: 62% concentrated inside the dense clumpy arc, 38% around full circumference
        if (rand() < 0.62) th = -0.75 + gauss() * 0.26;
        rMult = 7.36 + gauss() * 0.038;
        cr = 0.82; cg = 0.86; cb = 0.92;
        alpha = 0.58;
        dustFrac = 0.24;
      } else {
        // Inner Q2R (4.52 R_Q)
        rMult = 4.52 + gauss() * 0.032;
        cr = 0.66; cg = 0.63; cb = 0.62;
        alpha = 0.34;
        dustFrac = 0.35;
      }
    } else if (spec.id === 6) {
      // 10199 CHARIKLO: Twin rings Oiapoque (C1R, 3.09 R_C) & Chui (C2R, 3.22 R_C) — 20% crystalline water ice + 80% dark silicates
      const isC1 = rand() < 0.76;
      rMult = isC1 ? (3.055 + rand() * 0.075) : (3.22 + gauss() * 0.012);
      const sh = 0.82 + rand() * 0.25;
      cr = 0.52 * sh; cg = 0.54 * sh; cb = 0.58 * sh;
      alpha = isC1 ? 0.58 : 0.34;
      dustFrac = 0.15;
    } else if (spec.id === 7) {
      // Cold Exoplanet Water-Ice Ring System
      rMult = 1.34 + rand() * 1.02;
      const gapC = 1.74 + 0.12 * ((seed * 3.1) % 1);
      if (Math.abs(rMult - gapC) < 0.03) rMult += 0.06;
      const sh = 0.82 + rand() * 0.22;
      cr = 0.84 * sh; cg = 0.86 * sh; cb = 0.90 * sh;
      alpha = 0.52;
      dustFrac = 0.16;
    } else {
      // Dusty / Circumplanetary Silicate-Organic Exoplanet Ring System
      rMult = 1.40 + Math.pow(rand(), 1.15) * 1.42;
      yMult = gauss() * 0.018;
      cr = 0.48 + (rand() - 0.5) * 0.08;
      cg = 0.37 + (rand() - 0.5) * 0.06;
      cb = 0.31 + (rand() - 0.5) * 0.05;
      basePx = 1.1 + rand() * 1.8;
      alpha = 0.32;
      dustFrac = 0.80;
    }

    const rPc = pRadius * rMult;
    pos[i * 3] = Math.cos(th) * rPc;
    pos[i * 3 + 1] = pRadius * yMult;
    pos[i * 3 + 2] = -Math.sin(th) * rPc;
    col[i * 3] = cr;
    col[i * 3 + 1] = cg;
    col[i * 3 + 2] = cb;
    meta[i * 4] = basePx;
    meta[i * 4 + 1] = alpha;
    meta[i * 4 + 2] = rand();
    meta[i * 4 + 3] = dustFrac;
  }

  const ptGeo = new THREE.BufferGeometry();
  ptGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  ptGeo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  ptGeo.setAttribute("aRingMeta", new THREE.BufferAttribute(meta, 4));
  const ptMat = makePlanetaryRingParticleMaterial({
    planetRadius: pRadius,
    starRadius: starR,
    refFluxPc,
    realismMode: realismVal,
    starColor: sys.color,
  });
  const ptMesh = new THREE.Points(ptGeo, ptMat);
  ptMesh.renderOrder = 5;
  ringGroup.add(ptMesh);

  tiltGroup.add(ringGroup);
  return {
    materials: [sheetMat, ptMat],
    viewMult: spec.viewMult,
  };
}

function getMoonsForPlanet(p, aAu, pRadius) {
  if (p.moons && p.moons.length > 0) {
    return p.moons.map((m) => ({ ...m, orbitPc: m.a_km * KM_TO_PC }));
  }
  if (KNOWN_EXOMOONS[p.name]) {
    return KNOWN_EXOMOONS[p.name].map((m) => ({ ...m, orbitPc: m.a_km * KM_TO_PC }));
  }
  // Hill-sphere stability check: tidally stripped close-in planets (a < 0.22 AU) retain no moons
  if (aAu < 0.22) return [];

  const masse = p.masse || Math.pow(p.rade || 1.2, 2.06);
  const hillRadiusPc = aAu * AU_TO_PC * Math.cbrt((masse * 3.003e-6) / 3.0);
  const rocheMinPc = pRadius * 2.8;
  const maxStablePc = hillRadiusPc * 0.32;
  if (maxStablePc <= rocheMinPc * 1.4) return [];

  const mRand = mulberry32(hashStr(p.name || p.host));
  const isGiant = (p.rade || 1.2) > 3.5;
  const count = isGiant ? (1 + Math.floor(mRand() * 3)) : (mRand() < 0.55 ? 1 : 0);
  const romans = ["I", "II", "III"];
  const moons = [];
  for (let k = 0; k < count; k++) {
    const frac = (k + 1) / (count + 1);
    const orbitPc = rocheMinPc * (1.8 + k * 1.6) + (maxStablePc - rocheMinPc * 2.0) * frac * 0.35;
    const rade = isGiant ? (0.18 + mRand() * 0.24) : (0.14 + mRand() * 0.14);
    const orbper = 1.8 + Math.pow(orbitPc / Math.max(1e-12, pRadius), 1.5) * 0.45;
    moons.push({
      name: `${p.name} ${romans[k]}`,
      orbitPc,
      rade,
      orbper,
      iDeg: (mRand() - 0.5) * 6.0,
      color: mRand() < 0.5 ? "#cbd5e1" : "#94a3b8",
      teff: 160,
    });
  }
  return moons;
}

function buildOrrery(sys) {
  clearOrrery();
  state.activeSystem = sys;
  orreryGroup.position.copy(sys.pos).sub(origin64);
  getSystemOrreryQuaternion(sys, orreryGroup.quaternion);
  orreryGroup.visible = true;

  if (sys.kind === "cluster") {
    buildClusterSystem(sys);
    return;
  }
  if (sys.kind === "black_hole") {
    buildBlackHoleSystem(sys);
    if (sys.host === "Sagittarius A*") {
      // Eccentric S2 (S0-2) star orbit (e = 0.884) around Sgr A*
      const aS2 = SUN_RADIUS_PC * 28.0;
      const eS2 = 0.884;
      const s2Pts = [];
      for (let i = 0; i <= 128; i++) {
        const nu = (i / 128) * Math.PI * 2;
        const r = (aS2 * (1 - eS2 * eS2)) / (1 + eS2 * Math.cos(nu));
        s2Pts.push(new THREE.Vector3(r * Math.cos(nu), r * Math.sin(nu) * 0.45, r * Math.sin(nu) * 0.89));
      }
      addOrbitLine(orreryGroup, s2Pts, 0x60a5fa, 0.45);
    }
    return;
  }
  if (sys.kind === "pulsar") {
    buildPulsarSystem();
    return;
  }

  // Real 1:1 host star sphere with 6-octave animated photosphere shader
  const starScale = getStarRadiusScale(sys);
  const starR = SUN_RADIUS_PC * starScale;
  const starGeo = new THREE.SphereGeometry(starR, 64, 48);
  state.activeStarShaderMat = makeStarSurfaceMaterial(sys.color);
  orreryGroup.add(new THREE.Mesh(starGeo, state.activeStarShaderMat));

  // Volumetric 3D coronal streamer, spicule & plume shell (2.6x radius so glow blurs seamlessly to zero)
  state.activeCoronaShaderMat = makeStarCoronaShellMaterial(sys.color);
  const coronaShellGeo = new THREE.SphereGeometry(starR * 2.6, 64, 48);
  orreryGroup.add(new THREE.Mesh(coronaShellGeo, state.activeCoronaShaderMat));

  // Soft, blurred optical halo that intensifies star glow when zoomed out
  const haloTex = makeNebulaTexture("rgba(255, 255, 255, 0.55)", "rgba(255, 255, 255, 0.08)");
  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    color: new THREE.Color(sys.color),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    opacity: 0.72,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.scale.set(starR * 7.2, starR * 7.2, 1);
  orreryGroup.add(haloSprite);

  // Surface-anchored magnetic prominence loops & arcades
  const flareRand = mulberry32(7771);
  for (let i = 0; i < 16; i++) {
    const lat = (flareRand() - 0.5) * 1.55;
    const lon = (i / 16) * Math.PI * 2 + (flareRand() - 0.5) * 0.35;
    const span = 0.18 + flareRand() * 0.24;
    const height = 1.09 + flareRand() * 0.20;
    const tilt = (flareRand() - 0.5) * 0.75;
    const radius = 0.007 + flareRand() * 0.011;
    const phase = flareRand() * Math.PI * 2;

    const dir1 = new THREE.Vector3(
      Math.cos(lat) * Math.cos(lon - span * 0.5),
      Math.sin(lat + tilt * 0.35),
      Math.cos(lat) * Math.sin(lon - span * 0.5)
    ).normalize();
    const dir2 = new THREE.Vector3(
      Math.cos(lat) * Math.cos(lon + span * 0.5),
      Math.sin(lat - tilt * 0.35),
      Math.cos(lat) * Math.sin(lon + span * 0.5)
    ).normalize();
    const midDir = new THREE.Vector3().addVectors(dir1, dir2).normalize();
    const curve = new THREE.CatmullRomCurve3([
      dir1.clone().multiplyScalar(0.95),
      dir1.clone().lerp(midDir, 0.5).normalize().multiplyScalar(0.98 + (height - 1.0) * 0.72),
      midDir.clone().multiplyScalar(height),
      dir2.clone().lerp(midDir, 0.5).normalize().multiplyScalar(0.98 + (height - 1.0) * 0.72),
      dir2.clone().multiplyScalar(0.95),
    ]);
    const fMat = makeFlareLoopMaterial(sys.color, phase);
    state.activeFlareMaterials.push(fMat);
    const fGeo = new THREE.TubeGeometry(curve, 32, radius, 8, false);
    const fMesh = new THREE.Mesh(fGeo, fMat);
    fMesh.scale.setScalar(starR);
    orreryGroup.add(fMesh);
  }

  // Host star illumination for 3D planets
  const starLight = new THREE.PointLight(new THREE.Color(sys.color), 2.8, 0, 0);
  orreryGroup.add(starLight);

  // Circumstellar Habitable Zone (CHZ, Kopparapu et al. 2013 luminosity scaling)
  const lumSolar = (starScale * starScale) * Math.pow((sys.teff || 5778) / 5778, 4);
  const hzInPc = 0.95 * Math.sqrt(Math.max(0.001, lumSolar)) * AU_TO_PC;
  const hzOutPc = 1.67 * Math.sqrt(Math.max(0.001, lumSolar)) * AU_TO_PC;
  const hzGeo = new THREE.RingGeometry(hzInPc, hzOutPc, 96);
  const hzMat = new THREE.MeshBasicMaterial({
    color: 0x22c55e,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.09,
    depthWrite: false,
  });
  const hzMesh = new THREE.Mesh(hzGeo, hzMat);
  hzMesh.rotation.x = Math.PI * 0.5;
  hzMesh.userData.isHabitableZone = true;
  hzMesh.visible = layers.habitableZones;
  orreryGroup.add(hzMesh);

  // Circumstellar Asteroid & Planetesimal Belts (Main Belt, Hildas, L4/L5 Trojans, Kuiper/Scattered Disk + Collisional Dust)
  buildSystemAsteroidBelts(sys, lumSolar);

  const markerPositions = new Float32Array(sys.planets.length * 3);
  const markerColors = new Float32Array(sys.planets.length * 3);

  sys.planets.forEach((p, idx) => {
    let aAu = p.a_au;
    if (!aAu) {
      aAu = p.orbper && p.orbper > 0 ? Math.pow(p.orbper / 365.25, 2 / 3) : 0.15 + idx * 0.25;
    }
    const orbitR = aAu * AU_TO_PC;
    const ecc = p.e || 0.0;
    const incRad = ((p.iDeg || 0) * Math.PI) / 180;

    const segs = 128;
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const r = (orbitR * (1 - ecc * ecc)) / (1 + ecc * Math.cos(a));
      const ox = Math.cos(a) * r;
      const ozFlat = -Math.sin(a) * r;
      pts.push(new THREE.Vector3(ox, ozFlat * Math.sin(incRad), ozFlat * Math.cos(incRad)));
    }
    const isAsteroid = Boolean(p.isAsteroid || (p.subtype && p.subtype.toLowerCase().includes("asteroid")));
    addOrbitLine(
      orreryGroup,
      pts,
      isAsteroid ? 0x78716c : (p.isDwarf ? 0x94a3b8 : (sys.host === "Sol" ? 0xfbbf24 : 0x38bdf8)),
      isAsteroid ? 0.16 : (p.isDwarf ? 0.22 : 0.35)
    );

    const minR = isAsteroid ? EARTH_RADIUS_PC * 0.06 : EARTH_RADIUS_PC * 0.35;
    const pRadius = Math.max(minR, EARTH_RADIUS_PC * (p.rade || 1.2));
    const pCol = new THREE.Color(planetColorFromProps(p));

    let pGeo, pMat;
    if (isAsteroid) {
      const isBilobed = /Itokawa|Kleopatra|Hektor|Ida|Bennu/i.test(p.name || "");
      pGeo = makeAsteroidGeometry(pRadius, hashStr(p.name || `ast_${idx}`), isBilobed);
      pMat = makeAsteroidShaderMaterial(p);
    } else {
      pGeo = new THREE.SphereGeometry(pRadius, 64, 48);
      const isRealEarth = p.host === "Sol" && p.name === "Earth";
      pMat = isRealEarth
        ? makeRealEarthMaterial()
        : p.tex
          ? makeTexturedPlanetMaterial(p.tex, p.atmoColor, p.atmoStrength)
          : makePlanetShaderMaterial(p);
    }

    const tiltGroup = new THREE.Group();
    if (p.tiltDeg) {
      tiltGroup.rotation.x = (-p.tiltDeg * Math.PI) / 180;
    }
    const mesh = new THREE.Mesh(pGeo, pMat);
    tiltGroup.add(mesh);
    orreryGroup.add(tiltGroup);

    const ringData = buildPlanetaryRingSystem(p, sys, aAu, lumSolar, starR, pRadius, tiltGroup);

    markerColors[idx * 3] = pCol.r;
    markerColors[idx * 3 + 1] = pCol.g;
    markerColors[idx * 3 + 2] = pCol.b;

    const labelEl = document.createElement("div");
    labelEl.className = "sky-label planet";
    labelEl.textContent = p.name;
    labelsLayer.appendChild(labelEl);

    const moonItems = [];
    const moonSpecs = getMoonsForPlanet(p, aAu, pRadius);
    if (moonSpecs.length > 0) {
      moonSpecs.forEach((m, mIdx) => {
        const mOrbit = Math.max(pRadius * 2.2, m.orbitPc);
        const mRadius = Math.max(pRadius * 0.045, EARTH_RADIUS_PC * (m.rade || 0.2));
        const mInc = ((m.iDeg || 0) * Math.PI) / 180;

        const mPts = [];
        for (let s = 0; s <= 64; s++) {
          const ma = (s / 64) * Math.PI * 2;
          const mx = Math.cos(ma) * mOrbit;
          const mzFlat = -Math.sin(ma) * mOrbit;
          mPts.push(new THREE.Vector3(mx, mzFlat * Math.sin(mInc), mzFlat * Math.cos(mInc)));
        }
        addOrbitLine(tiltGroup, mPts, 0x94a3b8, 0.24);

        const isIrregMoon = /Phobos|Deimos/i.test(m.name || "");
        const mGeo = isIrregMoon
          ? makeAsteroidGeometry(mRadius, hashStr(m.name), false)
          : new THREE.SphereGeometry(mRadius, 36, 26);
        const mMat = isIrregMoon
          ? makeAsteroidShaderMaterial({ name: m.name, color: m.color || "#a8a29e" })
          : makeMoonShaderMaterial(m);
        const mMesh = new THREE.Mesh(mGeo, mMat);
        tiltGroup.add(mMesh);

        const mLabel = document.createElement("div");
        mLabel.className = "sky-label moon";
        mLabel.textContent = m.name;
        labelsLayer.appendChild(mLabel);

        const mPeriod = m.orbper || 10;
        const mSpeed = (Math.PI * 2) / (mPeriod * 86400.0);
        moonItems.push({
          mesh: mMesh,
          mRadius,
          orbitPc: mOrbit,
          incRad: mInc,
          baseAngle: (mIdx * 2.1 + 0.7) % (Math.PI * 2),
          speed: mSpeed,
          periodDays: mPeriod,
          labelEl: mLabel,
          spec: { ...m, parentName: p.name, host: p.host || sys.host, x: p.x ?? sys.pos.x, y: p.y ?? sys.pos.y, z: p.z ?? sys.pos.z },
        });
      });
    }

    const periodDays = p.orbper && p.orbper > 0 ? p.orbper : 365.25;
    const speed = (Math.PI * 2) / (periodDays * 86400.0);
    const spinHours = p.spinHours || 24.0;
    const spinSpeed = (Math.PI * 2) / (spinHours * 3600.0);
    const baseAngle = p.l0Deg != null ? (p.l0Deg * Math.PI) / 180 : (idx * 2.39996) % (Math.PI * 2);
    state.activePlanetItems.push({
      idx,
      tiltGroup,
      mesh,
      planet: p,
      pRadius,
      ringMaterials: ringData ? ringData.materials : null,
      ringViewMult: ringData ? ringData.viewMult : null,
      orbitR,
      baseAngle,
      speed,
      spinSpeed,
      labelEl,
      moons: moonItems,
    });
  });

  const markerGeo = new THREE.BufferGeometry();
  markerGeo.setAttribute("position", new THREE.BufferAttribute(markerPositions, 3));
  markerGeo.setAttribute("color", new THREE.BufferAttribute(markerColors, 3));
  const markerMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) } },
    vertexShader: `
      attribute vec3 color;
      varying vec3 vColor;
      varying float vFade;
      uniform float uPixelRatio;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1e-9, -mv.z);
        vFade = smoothstep(0.000005, 0.00003, dist);
        gl_PointSize = 3.5 * uPixelRatio;
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vFade;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        if (vFade < 0.02) discard;
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float core = smoothstep(0.45, 0.1, d);
        gl_FragColor = vec4(vColor, core * 0.85 * vFade);
      }
    `,
  });
  const markerPoints = new THREE.Points(markerGeo, markerMat);
  markerPoints.name = "planetMarkers";
  orreryGroup.add(markerPoints);
}

export function updateOrrery(elapsed) {
  if (state.planetarySystems.length === 0) return;

  const camGal = sceneToGal(camera.position, _camGal);
  const tgtGal = sceneToGal(controls.target, _tgtGal);

  const nebIso = state.nebulaManager?.isolationFactor || 0;
  const isoEntry = state.nebulaManager?.isolatedEntry || null;

  let nearest = null;
  let bestD2 = 0.5 * 0.5;
  for (const sys of state.planetarySystems) {
    // Do not spawn generic pulsar cone overlay inside an isolated 3D volumetric SNR (Crab Nebula M1)
    // unless the user explicitly selected Crab Pulsar and zoomed right down to neutron-star scale (< 0.002 pc)
    if (nebIso > 0.35 && sys.host === "Crab Pulsar (PSR B0531+21)") {
      const camD2 = sys.pos.distanceToSquared(camGal);
      if (state.preferredSystemHost !== "Crab Pulsar (PSR B0531+21)" || camD2 > 0.002 * 0.002) {
        continue;
      }
    }
    const d2 = Math.min(sys.pos.distanceToSquared(camGal), sys.pos.distanceToSquared(tgtGal));
    const isPreferred = state.preferredSystemHost && sys.host === state.preferredSystemHost;
    const nearestIsPreferred = nearest && state.preferredSystemHost && nearest.host === state.preferredSystemHost;
    if (d2 < bestD2 - 1e-6 || (Math.abs(d2 - bestD2) <= 1e-6 && isPreferred && !nearestIsPreferred)) {
      bestD2 = d2;
      nearest = sys;
    }
  }

  if (!nearest) {
    if (state.activeSystem) clearOrrery();
    if (isoEntry && nebIso > 0.5) {
      if (origin64.distanceToSquared(isoEntry.galPos) > 1e-6) {
        setFloatingOrigin(isoEntry.galPos);
      }
    } else if (origin64.lengthSq() > 0 && camGal.distanceTo(tgtGal) > 5.0) {
      setFloatingOrigin(_zeroOrigin);
    }
    return;
  }

  const nowMs = Date.now();
  const realEpochSec = nowMs * 0.001;
  const dDaysJ2000 = (nowMs - J2000_MS) / 86400000.0;
  const nowDate = new Date(nowMs);
  const utcHours = nowDate.getUTCHours() + nowDate.getUTCMinutes() / 60 + nowDate.getUTCSeconds() / 3600;

  if (state.activeSystem !== nearest) {
    if (origin64.distanceToSquared(nearest.pos) > 1e-6) {
      setFloatingOrigin(nearest.pos);
    }
    buildOrrery(nearest);
  }

  let closestPlanetItem = null;
  let closestPlanetDist = Infinity;

  for (const item of state.activePlanetItems) {
    const a = item.planet.l0Deg != null
      ? item.baseAngle + dDaysJ2000 * ((Math.PI * 2) / (item.planet.orbper || 365.25))
      : item.baseAngle + realEpochSec * item.speed;
    const ecc = item.planet.e || 0.0;
    const incRad = ((item.planet.iDeg || 0) * Math.PI) / 180;
    const r = (item.orbitR * (1 - ecc * ecc)) / (1 + ecc * Math.cos(a));
    const px = Math.cos(a) * r;
    const pzFlat = -Math.sin(a) * r;
    const py = pzFlat * Math.sin(incRad);
    const pz = pzFlat * Math.cos(incRad);
    item._orbitalAngle = a;
    item.tiltGroup.position.set(px, py, pz);

    _localPlanetPos.set(px, py, pz).applyQuaternion(orreryGroup.quaternion);
    const pGalX = nearest.pos.x + _localPlanetPos.x;
    const pGalY = nearest.pos.y + _localPlanetPos.y;
    const pGalZ = nearest.pos.z + _localPlanetPos.z;
    const dCam = Math.hypot(camGal.x - pGalX, camGal.y - pGalY, camGal.z - pGalZ);
    const dTgt = Math.hypot(tgtGal.x - pGalX, tgtGal.y - pGalY, tgtGal.z - pGalZ);
    const dMin = Math.min(dCam, dTgt);
    if (dMin < closestPlanetDist) {
      closestPlanetDist = dMin;
      closestPlanetItem = item;
      _closestPlanetGalPos.set(pGalX, pGalY, pGalZ);
    }
  }

  if (closestPlanetItem && closestPlanetDist < closestPlanetItem.pRadius * 250) {
    setFloatingOrigin(_closestPlanetGalPos);
  } else if (origin64.distanceToSquared(nearest.pos) > 1e-10) {
    setFloatingOrigin(nearest.pos);
  }

  const w = window.innerWidth;
  const h = window.innerHeight;
  const markerPoints = orreryGroup.getObjectByName("planetMarkers");
  const markerPosAttr = markerPoints ? markerPoints.geometry.getAttribute("position") : null;

  if (state.activeStarShaderMat) {
    state.activeStarShaderMat.uniforms.uTime.value = elapsed;
  }
  if (state.activeCoronaShaderMat) {
    state.activeCoronaShaderMat.uniforms.uTime.value = elapsed;
  }
  for (const fMat of state.activeFlareMaterials) {
    if (fMat.uniforms.uTime) fMat.uniforms.uTime.value = elapsed;
    if (fMat.uniforms.uViewportH) fMat.uniforms.uViewportH.value = h;
    if (fMat.uniforms.uCenter) {
      fMat.uniforms.uCenter.value.copy(orreryGroup.position);
    }
  }
  const bhMesh = orreryGroup.getObjectByName("blackHoleRaytracer");
  if (bhMesh) {
    const showBh = camera.position.distanceTo(orreryGroup.position) < bhMesh.geometry.parameters.radius * 18.0;
    bhMesh.visible = showBh;
    const bhJets = orreryGroup.getObjectByName("blackHoleJets");
    if (bhJets) bhJets.visible = showBh;
  }
  const pulsarBeams = orreryGroup.getObjectByName("pulsarBeams");
  if (pulsarBeams) {
    pulsarBeams.rotation.y = elapsed * 3.5;
  }
  const starWorldPos = orreryGroup.position;
  for (const item of state.activePlanetItems) {
    const a = item._orbitalAngle;
    const px = item.tiltGroup.position.x;
    const pz = item.tiltGroup.position.z;

    if (item.planet.host === "Sol" && item.planet.name === "Earth") {
      item.mesh.rotation.y = a + Math.PI + (utcHours - 12.0) * (Math.PI / 12.0);
    } else {
      item.mesh.rotation.y = realEpochSec * item.spinSpeed;
    }
    if (item.mesh.material.uniforms?.uTime) {
      item.mesh.material.uniforms.uTime.value = elapsed;
    }
    if (item.mesh.material.uniforms?.uStarPos) {
      item.mesh.material.uniforms.uStarPos.value.copy(starWorldPos);
    }
    if (item.ringMaterials) {
      item.mesh.getWorldPosition(_worldPos);
      for (const rMat of item.ringMaterials) {
        rMat.uniforms.uPlanetPos.value.copy(_worldPos);
        rMat.uniforms.uStarPos.value.copy(starWorldPos);
      }
    }
    if (markerPosAttr) {
      markerPosAttr.setXYZ(item.idx, px, item.tiltGroup.position.y, pz);
    }

    if (item.moons && item.moons.length > 0) {
      const showMoonLabels = layers.labels && item.mesh.getWorldPosition(_worldPos).distanceTo(camera.position) < item.pRadius * 280;
      for (const m of item.moons) {
        const ma = m.baseAngle + dDaysJ2000 * ((Math.PI * 2) / m.periodDays);
        const mx = Math.cos(ma) * m.orbitPc;
        const mzFlat = -Math.sin(ma) * m.orbitPc;
        m.mesh.position.set(mx, mzFlat * Math.sin(m.incRad), mzFlat * Math.cos(m.incRad));
        m.mesh.rotation.y = ma + Math.PI; // tidally locked to parent planet

        if (m.mesh.material.uniforms?.uTime) m.mesh.material.uniforms.uTime.value = elapsed;
        if (m.mesh.material.uniforms?.uStarPos) m.mesh.material.uniforms.uStarPos.value.copy(starWorldPos);

        if (showMoonLabels) {
          m.mesh.getWorldPosition(_worldPos).project(camera);
          if (_worldPos.z > 1 || _worldPos.z < -1) {
            m.labelEl.style.display = "none";
          } else {
            m.labelEl.style.display = "block";
            m.labelEl.style.left = `${(_worldPos.x * 0.5 + 0.5) * w}px`;
            m.labelEl.style.top = `${(-_worldPos.y * 0.5 + 0.5) * h}px`;
          }
        } else {
          m.labelEl.style.display = "none";
        }
      }
    }

    if (layers.labels && camera.position.distanceTo(orreryGroup.position) < 0.05) {
      item.mesh.getWorldPosition(_worldPos).project(camera);
      if (_worldPos.z > 1 || _worldPos.z < -1) {
        item.labelEl.style.display = "none";
      } else {
        item.labelEl.style.display = "block";
        item.labelEl.style.left = `${(_worldPos.x * 0.5 + 0.5) * w}px`;
        item.labelEl.style.top = `${(-_worldPos.y * 0.5 + 0.5) * h}px`;
      }
    } else {
      item.labelEl.style.display = "none";
    }
  }
  if (markerPosAttr) markerPosAttr.needsUpdate = true;
}

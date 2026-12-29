import * as THREE from "../vendor/three.module.min.js";
import { SGR_A_GAL, SUN_GAL, mulberry32 } from "./constants.js";
import { isConstrainedGPU, layers, maxPixelRatio, state } from "./scene.js";

// Gaia-observed S-shaped outer disk warp (R > 8.5 kpc, ~1.45 kpc amplitude at R ~ 16.5 kpc)
function galacticWarpY(x, z) {
  const r = Math.hypot(x, z);
  if (r <= 8500) return 0;
  const t = Math.min(1, (r - 8500) / 8000);
  const amp = 1450 * Math.pow(t, 1.45);
  const phi = Math.atan2(-z, x);
  return amp * Math.sin(phi - 0.18);
}

// Asymmetric 4-arm Milky Way: 2 dominant arms (Scutum-Centaurus, Perseus) + 2 secondary arms (Sagittarius, Norma)
const ARM_OFFSETS = [0.0, Math.PI, 0.52 * Math.PI, 1.52 * Math.PI];
function pickArmIndex(rand) {
  const u = rand();
  if (u < 0.34) return 0; // Scutum-Centaurus (major)
  if (u < 0.68) return 1; // Perseus (major)
  if (u < 0.85) return 2; // Sagittarius-Carina (secondary)
  return 3;               // Norma-Outer (secondary)
}

function makeGalacticCloudMaterial(blendingMode, sizeScale, baseAlpha, isDust = false) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: blendingMode,
    uniforms: {
      uPixelRatio: { value: maxPixelRatio },
      uSizeScale: { value: sizeScale },
      uBaseAlpha: { value: baseAlpha },
      uWavelength: { value: 0 }, // 0=Optical, 1=Near-IR, 2=H-alpha/Radio, 3=Gamma
      uIsDust: { value: isDust ? 1.0 : 0.0 },
    },
    vertexShader: `
      attribute float aSize;
      attribute float aSeed;
      attribute vec3 color;
      varying vec3 vColor;
      varying float vSeed;
      uniform float uPixelRatio;
      uniform float uSizeScale;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vColor = color;
        vSeed = aSeed;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(120.0, -mv.z);
        gl_PointSize = clamp(aSize * uSizeScale * uPixelRatio * (550000.0 / dist), 3.0, 96.0);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vSeed;
      uniform float uBaseAlpha;
      uniform float uWavelength;
      uniform float uIsDust;
      #include <logdepthbuf_pars_fragment>

      float h21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float n2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
          mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec2 uv = gl_PointCoord - vec2(0.5);
        float d = length(uv);
        if (d > 0.5) discard;
        float ang = vSeed * 6.283185;
        float ca = cos(ang), sa = sin(ang);
        vec2 ruv = mat2(ca, -sa, sa, ca) * uv;
        float wisp = 0.55 * n2(ruv * 5.5 + vec2(vSeed * 19.3, vSeed * 7.1))
                   + 0.45 * n2(ruv * 11.0 + vec2(vSeed * 3.7, vSeed * 29.1));
        float radial = pow(1.0 - d * 2.0, 2.2);
        float alpha = radial * smoothstep(0.18, 0.85, wisp) * uBaseAlpha;

        vec3 col = vColor;
        if (uIsDust > 0.5) {
          // Near-IR & Gamma penetrate interstellar dust
          if (uWavelength > 0.5 && uWavelength < 1.5) alpha *= 0.14;
          else if (uWavelength > 1.5) alpha *= 0.05;
        } else {
          if (uWavelength > 0.5 && uWavelength < 1.5) {
            col = mix(col, vec3(1.0, 0.72, 0.42), 0.55);
            alpha *= 1.35;
          } else if (uWavelength >= 1.5 && uWavelength < 2.5) {
            col = mix(col, vec3(1.0, 0.25, 0.45), 0.65);
            alpha *= 1.15;
          } else if (uWavelength >= 2.5) {
            alpha *= 0.18;
          }
        }
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

export function buildNMSNebulaeAndCore() {
  const rand = mulberry32(1337);
  const gauss = () => {
    const u = Math.max(1e-6, rand());
    const v = rand();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  };

  // 1) True 3D Luminous Galactic Continuum + Boxy/Peanut Bar + CMZ + Asymmetric Arms
  const gpuScale = isConstrainedGPU ? 0.40 : 1.0;
  const alphaComp = isConstrainedGPU ? 1.42 : 1.0;
  const glowCount = Math.round(42000 * gpuScale);
  const gPos = new Float32Array(glowCount * 3);
  const gCol = new Float32Array(glowCount * 3);
  const gSize = new Float32Array(glowCount);
  const gSeed = new Float32Array(glowCount);

  const barAngle = (27 * Math.PI) / 180;
  const cosBar = Math.cos(barAngle);
  const sinBar = Math.sin(barAngle);

  for (let i = 0; i < glowCount; i++) {
    let x = 0, y = 0, z = 0;
    let rC = 1, gC = 1, bC = 1;
    let sz = 1.0;
    const gFrac = i / glowCount;

    if (gFrac < 1200 / 42000) {
      // Central Molecular Zone (CMZ, R ~ 250 pc dense ring around Sgr A*)
      const r = 60 + rand() * 220;
      const th = rand() * Math.PI * 2;
      x = r * Math.cos(th);
      z = -r * Math.sin(th);
      y = gauss() * 35;
      rC = 1.0;
      gC = 0.72;
      bC = 0.45;
      sz = 0.55 + rand() * 0.65;
    } else if (gFrac < 10500 / 42000) {
      // Boxy / Peanut (X-shaped) Galactic Bar & Bulge (~3.6 kpc half-length, 27 deg)
      const bx = gauss() * 1650;
      const bz = gauss() * 640;
      const peanut = 1.0 + 0.42 * Math.min(1.5, Math.abs(bx) / 1600);
      const by = gauss() * 320 * peanut;
      x = bx * cosBar - bz * sinBar;
      z = bx * sinBar + bz * cosBar;
      y = by;
      const cd = Math.min(1, Math.hypot(x, z) / 2800);
      rC = 1.0;
      gC = 0.90 - 0.14 * cd;
      bC = 0.72 - 0.20 * cd;
      sz = 1.2 + rand() * 1.4;
    } else if (gFrac < 34500 / 42000) {
      // Asymmetric Spiral Arms emerging from bar tips + Orion-Cygnus Spur
      if (i % 14 === 0) {
        // Orion-Cygnus Local Spur continuum
        const t = (rand() - 0.45) * 4600;
        const r = 8178 + t * 0.28;
        const ang = Math.PI + t / 8200;
        x = r * Math.cos(ang) + gauss() * 260;
        z = -r * Math.sin(ang) + gauss() * 260;
        y = galacticWarpY(x, z) + gauss() * 95;
        rC = 0.78;
        gC = 0.88;
        bC = 1.0;
        sz = 0.85 + rand() * 1.1;
      } else {
        const armIdx = pickArmIndex(rand);
        const isMajor = armIdx < 2;
        const r = 2200 + Math.pow(rand(), 0.78) * 14400;
        const spurOffset = (i % 7 === 0) ? 0.30 : 0.0;
        const theta = ARM_OFFSETS[armIdx] + Math.log(r / 2000) / 0.22 + spurOffset;
        const spread = (isMajor ? 220 + r * 0.062 : 280 + r * 0.075) * gauss();
        const ang = theta + spread / r;
        x = r * Math.cos(ang);
        z = -r * Math.sin(ang);
        y = galacticWarpY(x, z) + gauss() * (110 + r * 0.012);
        const t = Math.min(1, r / 15000);
        const amp = isMajor ? 1.0 : 0.78;
        rC = (0.90 - 0.26 * t) * amp;
        gC = (0.86 - 0.08 * t) * amp;
        bC = (0.84 + 0.14 * t) * amp;
        sz = (isMajor ? 0.90 : 0.72) + rand() * 1.25;
      }
    } else {
      // Ruby-pink H-alpha star-forming knots studded along arms
      const armIdx = pickArmIndex(rand);
      const r = 2400 + Math.pow(rand(), 0.82) * 13600;
      const theta = ARM_OFFSETS[armIdx] + Math.log(r / 2000) / 0.22 + (rand() - 0.5) * 0.16;
      x = r * Math.cos(theta);
      z = -r * Math.sin(theta);
      y = galacticWarpY(x, z) + gauss() * 75;
      rC = 1.0;
      gC = 0.32 + rand() * 0.12;
      bC = 0.50 + rand() * 0.14;
      sz = 0.55 + rand() * 0.75;
    }

    gPos[i * 3] = x;
    gPos[i * 3 + 1] = y;
    gPos[i * 3 + 2] = z;
    gCol[i * 3] = rC;
    gCol[i * 3 + 1] = gC;
    gCol[i * 3 + 2] = bC;
    gSize[i] = sz;
    gSeed[i] = rand();
  }

  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute("position", new THREE.BufferAttribute(gPos, 3));
  glowGeo.setAttribute("color", new THREE.BufferAttribute(gCol, 3));
  glowGeo.setAttribute("aSize", new THREE.BufferAttribute(gSize, 1));
  glowGeo.setAttribute("aSeed", new THREE.BufferAttribute(gSeed, 1));
  const glowMat = makeGalacticCloudMaterial(THREE.AdditiveBlending, 1.0, 0.036 * alphaComp, false);
  const glowPts = new THREE.Points(glowGeo, glowMat);
  glowPts.renderOrder = 1;
  layers.nebulaClouds.add(glowPts);

  // 2) True 3D Dark Absorbing Molecular Dust Lanes + Great Rift
  const dustCount = Math.round(45000 * gpuScale);
  const dPos = new Float32Array(dustCount * 3);
  const dCol = new Float32Array(dustCount * 3);
  const dSize = new Float32Array(dustCount);
  const dSeed = new Float32Array(dustCount);

  for (let i = 0; i < dustCount; i++) {
    const armIdx = pickArmIndex(rand);
    const r = 1400 + Math.pow(rand(), 0.78) * 14200;
    const isFeather = i % 5 === 0;
    const theta = ARM_OFFSETS[armIdx] + Math.log(r / 2000) / 0.22 - (isFeather ? 0.04 : 0.14);
    const spread = (isFeather ? 260 + r * 0.045 : 130 + r * 0.025) * gauss();
    const ang = theta + spread / r;
    const x = r * Math.cos(ang);
    const z = -r * Math.sin(ang);
    const y = galacticWarpY(x, z) + gauss() * (55 + r * 0.006);

    dPos[i * 3] = x;
    dPos[i * 3 + 1] = y;
    dPos[i * 3 + 2] = z;
    const shade = 0.04 + rand() * 0.08;
    dCol[i * 3] = shade * 1.45;
    dCol[i * 3 + 1] = shade * 0.85;
    dCol[i * 3 + 2] = shade * 0.60;
    dSize[i] = 0.65 + rand() * 1.15;
    dSeed[i] = rand();
  }

  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dPos, 3));
  dustGeo.setAttribute("color", new THREE.BufferAttribute(dCol, 3));
  dustGeo.setAttribute("aSize", new THREE.BufferAttribute(dSize, 1));
  dustGeo.setAttribute("aSeed", new THREE.BufferAttribute(dSeed, 1));
  const dustMat = makeGalacticCloudMaterial(THREE.NormalBlending, 0.85, 0.15 * alphaComp, true);
  const dustPts = new THREE.Points(dustGeo, dustMat);
  dustPts.renderOrder = 2;
  layers.nebulaClouds.add(dustPts);

  // 3) Fermi Bubbles (±10 kpc gamma-ray / X-ray bipolar lobes above & below Sgr A*)
  const fbCount = Math.round(6000 * gpuScale);
  const fbPos = new Float32Array(fbCount * 3);
  const fbCol = new Float32Array(fbCount * 3);
  const fbSize = new Float32Array(fbCount);
  const fbSeed = new Float32Array(fbCount);
  for (let i = 0; i < fbCount; i++) {
    const sign = i % 2 === 0 ? 1 : -1;
    const u = Math.pow(rand(), 0.7);
    const y = sign * (600 + u * 9400);
    const ny = Math.abs(y) / 10000;
    const lobeR = 3200 * Math.sin(Math.PI * Math.pow(ny, 0.65)) + 350;
    const phi = rand() * Math.PI * 2;
    const shell = 0.72 + 0.28 * rand();
    fbPos[i * 3 + 0] = lobeR * shell * Math.cos(phi);
    fbPos[i * 3 + 1] = y;
    fbPos[i * 3 + 2] = lobeR * shell * Math.sin(phi);
    fbCol[i * 3 + 0] = 0.85;
    fbCol[i * 3 + 1] = 0.35;
    fbCol[i * 3 + 2] = 1.0;
    fbSize[i] = 1.6 + rand() * 1.6;
    fbSeed[i] = rand();
  }
  const fbGeo = new THREE.BufferGeometry();
  fbGeo.setAttribute("position", new THREE.BufferAttribute(fbPos, 3));
  fbGeo.setAttribute("color", new THREE.BufferAttribute(fbCol, 3));
  fbGeo.setAttribute("aSize", new THREE.BufferAttribute(fbSize, 1));
  fbGeo.setAttribute("aSeed", new THREE.BufferAttribute(fbSeed, 1));
  const fbMat = makeGalacticCloudMaterial(THREE.AdditiveBlending, 1.4, 0.012, false);
  const fbPts = new THREE.Points(fbGeo, fbMat);
  fbPts.renderOrder = 3;
  layers.nebulaClouds.add(fbPts);

  state.galacticCloudMaterials = { glowMat, dustMat, fbMat };
}

export function buildMilkyWayStructure() {
  const rand = mulberry32(42069);
  const count = isConstrainedGPU ? 220000 : 650000;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);

  const gauss = () => {
    const u = Math.max(1e-6, rand());
    const v = rand();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  };

  const barAngle = (27 * Math.PI) / 180;
  const cosBar = Math.cos(barAngle);
  const sinBar = Math.sin(barAngle);

  for (let i = 0; i < count; i++) {
    let x = 0, y = 0, z = 0;
    let rCol = 1, gCol = 1, bCol = 1;
    let sz = 1.0;
    const sFrac = i / count;

    if (sFrac < 115000 / 650000) {
      // Boxy/Peanut Galactic Bar & Elliptical Bulge
      const bx = gauss() * 1600;
      const bz = gauss() * 620;
      const peanut = 1.0 + 0.42 * Math.min(1.5, Math.abs(bx) / 1600);
      const by = gauss() * 340 * peanut;
      x = bx * cosBar - bz * sinBar;
      z = bx * sinBar + bz * cosBar;
      y = by;
      const coreDist = Math.sqrt(x * x + z * z) / 2800;
      rCol = 1.0;
      gCol = 0.89 - 0.14 * Math.min(1, coreDist);
      bCol = 0.70 - 0.18 * Math.min(1, coreDist);
      sz = 1.2 + rand() * 1.6;
    } else if (sFrac < 515000 / 650000) {
      // Asymmetric Spiral Arms (2 major, 2 secondary) + S-curve warp
      const armIndex = pickArmIndex(rand);
      const isMajor = armIndex < 2;
      const r = 2100 + Math.pow(rand(), 0.76) * 14600;
      const isSpur = i % 6 === 0;
      const theta = ARM_OFFSETS[armIndex] + Math.log(r / 2000) / 0.22 + (isSpur ? 0.26 : 0.0);
      const spread = ((isMajor ? 210 : 270) + r * 0.052) * gauss();
      const angleJitter = theta + spread / r;

      x = r * Math.cos(angleJitter);
      z = -r * Math.sin(angleJitter);
      y = galacticWarpY(x, z) + gauss() * (115 + r * 0.012);

      const t = Math.min(1, r / 15000);
      const knotRoll = rand();
      if (knotRoll > 0.945) {
        rCol = 1.0; gCol = 0.34; bCol = 0.52;
        sz = 1.5 + rand() * 1.8;
      } else if (knotRoll > 0.72) {
        rCol = 0.72; gCol = 0.86; bCol = 1.0;
        sz = 1.2 + rand() * 1.6;
      } else {
        const amp = isMajor ? 1.0 : 0.82;
        rCol = (0.96 - 0.24 * t) * amp;
        gCol = (0.89 - 0.06 * t) * amp;
        bCol = (0.78 + 0.20 * t) * amp;
        sz = 0.80 + rand() * 1.30;
      }
    } else if (sFrac < 570000 / 650000) {
      // Smooth Thin + Thick Disk (h_z ~ 900 pc for thick disk stars)
      const isThick = i % 3 === 0;
      const r = 1800 + Math.pow(rand(), 0.68) * 14200;
      const theta = rand() * Math.PI * 2;
      x = r * Math.cos(theta);
      z = -r * Math.sin(theta);
      y = galacticWarpY(x, z) + gauss() * (isThick ? 780 : 160 + r * 0.014);
      const t = Math.min(1, r / 14500);
      rCol = isThick ? 0.95 : 0.88 - 0.20 * t;
      gCol = isThick ? 0.78 : 0.84 - 0.06 * t;
      bCol = isThick ? 0.58 : 0.78 + 0.16 * t;
      sz = 0.75 + rand() * 1.05;
    } else if (sFrac < 610000 / 650000) {
      // Local Orion-Cygnus Spur (around Sol)
      const t = (rand() - 0.45) * 4800;
      const r = 8178 + t * 0.28;
      const baseAngle = Math.PI + t / 8200;
      x = r * Math.cos(baseAngle) + gauss() * 300;
      z = -r * Math.sin(baseAngle) + gauss() * 300;
      y = galacticWarpY(x, z) + gauss() * 110;
      rCol = 0.82; gCol = 0.90; bCol = 1.0;
      sz = 0.95 + rand() * 1.35;
    } else {
      // Spherical Stellar Halo (r^-3.5 power-law out to ~32 kpc, enveloping globular clusters)
      const rHalo = 2500 + Math.pow(rand(), 2.1) * 29500;
      const u = rand() * 2 - 1;
      const phi = rand() * Math.PI * 2;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      x = rHalo * s * Math.cos(phi);
      y = rHalo * u * 0.72; // slightly oblate inner halo
      z = rHalo * s * Math.sin(phi);
      rCol = 0.92; gCol = 0.78; bCol = 0.58;
      sz = 0.70 + rand() * 0.90;
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    colors[i * 3] = rCol;
    colors[i * 3 + 1] = gCol;
    colors[i * 3 + 2] = bCol;
    sizes[i] = sz;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uWavelength: { value: 0 },
    },
    vertexShader: `
      attribute float aSize;
      attribute vec3 color;
      varying vec3 vColor;
      uniform float uPixelRatio;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mv.z);
        gl_PointSize = clamp(aSize * uPixelRatio * (5200.0 / dist), 1.2, 9.0);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      uniform float uWavelength;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float alpha = pow(1.0 - d * 2.0, 2.2) * 0.25;
        if (uWavelength >= 2.5) alpha *= 0.22;
        else if (uWavelength >= 1.5) alpha *= 0.55;
        gl_FragColor = vec4(vColor, alpha);
      }
    `,
  });

  state.galacticArmsMaterial = mat;
  layers.arms.add(new THREE.Points(geo, mat));
}

export function buildGalactocentricGrid() {
  const radii = [2000, 4000, 6000, 8178, 10000, 14000, 20000];
  for (const r of radii) {
    const segs = 160;
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const isSolar = r === 8178;
    const mat = new THREE.LineBasicMaterial({
      color: isSolar ? 0xfbbf24 : 0x4c1d95,
      transparent: true,
      opacity: isSolar ? 0.35 : 0.18,
    });
    layers.grid.add(new THREE.Line(geo, mat));
  }

  // Local Bubble (~100 pc supernova-carved cavity ring centered on Sol)
  const lbPts = [];
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    lbPts.push(new THREE.Vector3(SUN_GAL.x + Math.cos(a) * 100, SUN_GAL.y, SUN_GAL.z + Math.sin(a) * 100));
  }
  layers.grid.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(lbPts),
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.32 })
    )
  );
}

export function buildDSOLayer(items, category, colorRgb, shapeMode) {
  const subset = items.filter((o) => o.category === category);
  if (subset.length === 0) return;
  const pos = new Float32Array(subset.length * 3);
  subset.forEach((o, i) => {
    pos[i * 3] = o.x;
    pos[i * 3 + 1] = o.y;
    pos[i * 3 + 2] = o.z;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uColor: { value: new THREE.Color(colorRgb) },
      uShape: { value: shapeMode },
    },
    vertexShader: `
      uniform float uPixelRatio;
      varying float vDistFade;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(0.001, -mv.z);
        // Fade out DSO icon marker only when zoomed inside ~0.5 pc where 3D orrery takes over
        vDistFade = smoothstep(0.4, 2.5, dist);
        gl_PointSize = vDistFade * clamp(8.5 * uPixelRatio * (1800.0 / pow(dist, 0.62)), 9.0, 26.0);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform int uShape;
      varying float vDistFade;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        if (vDistFade < 0.02) discard;
        vec2 uv = gl_PointCoord - vec2(0.5);
        float d = length(uv);
        if (d > 0.5) discard;
        float alpha = 0.0;
        if (uShape == 0) {
          float ring = smoothstep(0.46, 0.34, d) * smoothstep(0.18, 0.27, d);
          float halo = smoothstep(0.5, 0.2, d) * 0.35;
          alpha = clamp(ring + halo, 0.0, 1.0);
          if (d < 0.17) discard;
        } else if (uShape == 1) {
          float cross1 = smoothstep(0.07, 0.0, abs(uv.x)) * smoothstep(0.5, 0.1, abs(uv.y));
          float cross2 = smoothstep(0.07, 0.0, abs(uv.y)) * smoothstep(0.5, 0.1, abs(uv.x));
          float core = smoothstep(0.22, 0.0, d);
          alpha = clamp(cross1 + cross2 + core, 0.0, 1.0);
        } else if (uShape == 2) {
          float man = abs(uv.x) + abs(uv.y);
          alpha = smoothstep(0.5, 0.05, man) * 0.85;
        } else {
          float ring = smoothstep(0.46, 0.38, d) * smoothstep(0.26, 0.32, d);
          float core = smoothstep(0.18, 0.0, d) * 0.7;
          alpha = clamp(ring * 0.8 + core, 0.0, 1.0);
        }
        gl_FragColor = vec4(uColor, alpha * vDistFade);
      }
    `,
  });

  layers.dso[category].add(new THREE.Points(geo, mat));
}

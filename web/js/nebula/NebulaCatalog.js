import * as THREE from "../../vendor/three.module.min.js";
import { PC_TO_LY, SUN_GAL } from "../constants.js";
import { NEBULA_MODULES } from "./nebulae/index.js";

const EQ_TO_GAL = [
  [-0.0548755604, -0.8734370902, -0.4838350155],
  [0.4941094279, -0.4448296300, 0.7469822445],
  [-0.8676661490, -0.1980763734, 0.4559837762],
];

export const PALETTE_PRESETS = {
  SHO: { primary: "#e09f3e", secondary: "#38bdf8", dust: "#120906" },
  HOO: { primary: "#fb4d6a", secondary: "#2dd4bf", dust: "#14080a" },
  RGB: { primary: "#f43f5e", secondary: "#60a5fa", dust: "#100a08" },
};

const TYPE_DEFAULT_PALETTES = {
  emission: PALETTE_PRESETS.HOO,
  reflection: { primary: "#60a5fa", secondary: "#c4b5fd", dust: "#0b1020" },
  planetary: { primary: "#2dd4bf", secondary: "#fb7185", dust: "#0b1318" },
  snr: { primary: "#38bdf8", secondary: "#f97316", dust: "#0f0b12" },
  dark: { primary: "#1a110d", secondary: "#3f2e26", dust: "#050302" },
  bipolar: { primary: "#38bdf8", secondary: "#fb923c", dust: "#120b09" },
};

export function equatorialToGalactocentric(raDeg, decDeg, distanceLy) {
  const distancePc = distanceLy / PC_TO_LY;
  const ra = THREE.MathUtils.degToRad(raDeg);
  const dec = THREE.MathUtils.degToRad(decDeg);
  const cosDec = Math.cos(dec);

  const xEq = distancePc * cosDec * Math.cos(ra);
  const yEq = distancePc * cosDec * Math.sin(ra);
  const zEq = distancePc * Math.sin(dec);

  const gx = EQ_TO_GAL[0][0] * xEq + EQ_TO_GAL[0][1] * yEq + EQ_TO_GAL[0][2] * zEq;
  const gy = EQ_TO_GAL[1][0] * xEq + EQ_TO_GAL[1][1] * yEq + EQ_TO_GAL[1][2] * zEq;
  const gz = EQ_TO_GAL[2][0] * xEq + EQ_TO_GAL[2][1] * yEq + EQ_TO_GAL[2][2] * zEq;

  const helioPos = new THREE.Vector3(gx, gz, -gy);
  const galPos = helioPos.clone().add(SUN_GAL);
  return { galPos, helioPos, distancePc };
}

export function computePhysicalRadiusPc(distanceLy, angularSizeArcmin) {
  const distancePc = Math.max(0.1, distanceLy / PC_TO_LY);
  const halfAngleRad = (Math.max(0.05, angularSizeArcmin) * 0.5) * (Math.PI / (180 * 60));
  return distancePc * Math.tan(halfAngleRad);
}

/**
 * Orient local +Z toward Earth (SUN_GAL) by default, with optional roll/pitch/yaw.
 */
export function computeNebulaQuaternion(galPos, orientation = {}) {
  const toEarth = new THREE.Vector3().subVectors(SUN_GAL, galPos);
  if (toEarth.lengthSq() < 1e-8) toEarth.set(0, 0, 1);
  else toEarth.normalize();

  const upRef = Math.abs(toEarth.y) > 0.98
    ? new THREE.Vector3(0, 0, 1)
    : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(upRef, toEarth).normalize();
  const up = new THREE.Vector3().crossVectors(toEarth, right).normalize();

  const basis = new THREE.Matrix4().makeBasis(right, up, toEarth);
  const q = new THREE.Quaternion().setFromRotationMatrix(basis);

  const rollRad = THREE.MathUtils.degToRad(orientation.rollDeg || 0);
  const pitchRad = THREE.MathUtils.degToRad(orientation.pitchDeg || 0);
  const yawRad = THREE.MathUtils.degToRad(orientation.yawDeg || 0);
  if (rollRad !== 0 || pitchRad !== 0 || yawRad !== 0) {
    q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitchRad, yawRad, rollRad, "YXZ")));
  }
  return q;
}

export function resolveNebulaPalette(palette, type) {
  const fallback = TYPE_DEFAULT_PALETTES[type] || PALETTE_PRESETS.HOO;
  let spec = fallback;
  if (typeof palette === "string" && PALETTE_PRESETS[palette]) {
    spec = PALETTE_PRESETS[palette];
  } else if (palette && typeof palette === "object") {
    spec = {
      primary: palette.primary || fallback.primary,
      secondary: palette.secondary || fallback.secondary,
      dust: palette.dust || fallback.dust,
    };
  }
  return {
    primary: new THREE.Color(spec.primary),
    secondary: new THREE.Color(spec.secondary),
    dust: new THREE.Color(spec.dust),
  };
}

export function resolveNebulaEntry(rawEntry, index = 0) {
  const mod = NEBULA_MODULES[rawEntry.id] || {};
  const entry = { ...rawEntry, ...mod };

  const type = TYPE_DEFAULT_PALETTES[entry.type] ? entry.type : "emission";
  const { galPos, helioPos, distancePc } = equatorialToGalactocentric(
    entry.ra,
    entry.dec,
    entry.distanceLy
  );
  const radiusPc = computePhysicalRadiusPc(entry.distanceLy, entry.angularSizeArcmin);
  const cropArcmin = entry.cropAngularSizeArcmin ?? entry.angularSizeArcmin;
  const cropRadiusPc = computePhysicalRadiusPc(entry.distanceLy, cropArcmin);
  const quaternion = computeNebulaQuaternion(galPos, entry.orientation);
  const colors = resolveNebulaPalette(entry.palette, type);

  return {
    ...entry,
    index,
    type,
    morphologyPrior: entry.morphologyPrior || (type === "emission" ? "blister" : type),
    isHero: Boolean(entry.referenceTextureUrl),
    distancePc,
    radiusPc,
    cropRadiusPc,
    galPos,
    helioPos,
    quaternion,
    colors,
    particleCount: entry.particleCount ?? (entry.referenceTextureUrl ? 150000 : 75000),
    seed: entry.seed ?? (index * 1337 + 42),
  };
}

export async function loadNebulaCatalog(url = "./data/nebulae.json") {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to fetch nebula catalog ${url} (${resp.status})`);
  const rawList = await resp.json();
  return rawList.map((entry, i) => resolveNebulaEntry(entry, i));
}

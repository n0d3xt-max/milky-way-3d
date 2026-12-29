import * as THREE from "../vendor/three.module.min.js";
import { OrbitControls } from "../vendor/OrbitControls.js";
import { EffectComposer } from "../vendor/postprocessing/EffectComposer.js";
import { RenderPass } from "../vendor/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "../vendor/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "../vendor/postprocessing/OutputPass.js";

const params = new URLSearchParams(window.location.search);
export const isWallpaper = params.get("mode") === "wallpaper";
if (isWallpaper) {
  document.body.classList.add("wallpaper-mode");
}

// Floating origin in Galactocentric parsecs (keeps WebGL camera near (0,0,0) when zoomed in)
export const origin64 = new THREE.Vector3(0.0, 0.0, 0.0);

// Hardware-capability budget tier for mobile / low-memory GPUs (no UA sniffing)
export const isConstrainedGPU =
  window.matchMedia("(max-width: 1024px) and (pointer: coarse)").matches ||
  (typeof navigator.deviceMemory === "number" && navigator.deviceMemory <= 4);
export const maxPixelRatio = Math.min(window.devicePixelRatio || 1, isConstrainedGPU ? 1.35 : 2);

export const canvas = document.getElementById("galaxy-canvas");
export const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: !isConstrainedGPU,
  alpha: false,
  logarithmicDepthBuffer: true,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(maxPixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x000000, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

export const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
export const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 260000);

// HDR Bloom Post-Processing Pipeline (disable offscreen 4x MSAA resolve on tiled mobile GPUs to save VRAM & bandwidth)
const renderTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
  type: THREE.HalfFloatType,
  samples: isConstrainedGPU ? 0 : 4,
});
export const composer = new EffectComposer(renderer, renderTarget);
composer.setPixelRatio(maxPixelRatio);
composer.addPass(new RenderPass(scene, camera));
const bloomScale = isConstrainedGPU ? 0.5 : 1.0;
export const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(Math.round(window.innerWidth * bloomScale), Math.round(window.innerHeight * bloomScale)),
  0.38, // strength
  0.50, // radius
  0.85  // threshold (only bright stars, core & solar flares bloom)
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.screenSpacePanning = true;
controls.zoomToCursor = true;
controls.minDistance = 1e-11; // Allows zooming right up to a planet's surface (fullscreen)
controls.maxDistance = 80000;
controls.zoomSpeed = 1.05;
controls.panSpeed = 1.0;
controls.rotateSpeed = 0.85;

// Everything in the galaxy sits under galaxyRoot, shifted by -origin64
export const galaxyRoot = new THREE.Group();
scene.add(galaxyRoot);

if (isWallpaper) {
  camera.position.set(-5400, 4000, 9000);
  controls.target.set(-2800, 0, 0);
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.22;
} else {
  const initPortraitMult = Math.min(1.85, Math.max(1.0, 0.85 / Math.max(0.35, camera.aspect || 1)));
  controls.target.set(-1400, 0, 0);
  camera.position.set(
    -1400 - 9400 * initPortraitMult,
    11800 * initPortraitMult,
    16800 * initPortraitMult
  );
}
controls.update();

// Layer groups inside galaxyRoot
export const layers = {
  nebulaClouds: new THREE.Group(),
  arms: new THREE.Group(),
  grid: new THREE.Group(),
  stars: new THREE.Group(),
  exoplanets: new THREE.Group(),
  dso: {
    black_hole: new THREE.Group(),
    pulsar: new THREE.Group(),
    nebula: new THREE.Group(),
    cluster: new THREE.Group(),
  },
  labels: true,
  markers: false,
  orbits: true,
  habitableZones: false,
  zodiacalDust: true,
  eclipticTilt: true,
  strictOptical: false,
};
galaxyRoot.add(
  layers.nebulaClouds,
  layers.arms,
  layers.grid,
  layers.stars,
  layers.exoplanets,
  layers.dso.black_hole,
  layers.dso.pulsar,
  layers.dso.nebula,
  layers.dso.cluster
);

// Lighting for 3D planets (host star point light + subtle space ambient)
const spaceAmbient = new THREE.AmbientLight(0x334155, 0.35);
scene.add(spaceAmbient);

// Real-scale 1:1 Planetary System group (positioned at activeSystem.pos - origin64)
export const orreryGroup = new THREE.Group();
orreryGroup.visible = false;
scene.add(orreryGroup);

export const simClock = new THREE.Clock();

export const state = {
  namedStars: [],
  catalogStars: null,
  exoplanets: [],
  deepSky: [],
  nebulaCatalog: [],
  nebulaManager: null,
  planetarySystems: [],
  starMaterial: null,
  classMask: [1, 1, 1, 1, 1, 1],
  selectedGalPos: null, // Galactocentric Float64 Vector3
  flyAnim: null,
  activeSystem: null,
  preferredSystemHost: null,
  activePlanetItems: [],
  activeStarShaderMat: null,
  activeCoronaShaderMat: null,
  activeFlareMaterials: [],
};

let resumeTimer = null;
controls.addEventListener("start", () => {
  state.flyAnim = null;
  if (isWallpaper) {
    controls.autoRotate = false;
    if (resumeTimer) {
      clearTimeout(resumeTimer);
      resumeTimer = null;
    }
  }
});
controls.addEventListener("end", () => {
  if (isWallpaper) {
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      controls.autoRotate = true;
      resumeTimer = null;
    }, 8000);
  }
});
canvas.addEventListener("wheel", () => {
  state.flyAnim = null;
}, { passive: true });

const _originDelta = new THREE.Vector3();

export function setFloatingOrigin(newOriginGal) {
  _originDelta.subVectors(newOriginGal, origin64);
  if (_originDelta.lengthSq() === 0) return;
  camera.position.sub(_originDelta);
  controls.target.sub(_originDelta);
  origin64.copy(newOriginGal);
  galaxyRoot.position.copy(origin64).negate();
  if (state.flyAnim) {
    state.flyAnim.startCam.sub(_originDelta);
    state.flyAnim.endCam.sub(_originDelta);
    state.flyAnim.startTarget.sub(_originDelta);
    state.flyAnim.endTarget.sub(_originDelta);
  }
  if (state.activeSystem) {
    orreryGroup.position.copy(state.activeSystem.pos).sub(origin64);
  }
  controls.update();
}

export function galToScene(galPos, out = new THREE.Vector3()) {
  return out.subVectors(galPos, origin64);
}

export function sceneToGal(scenePos, out = new THREE.Vector3()) {
  return out.addVectors(scenePos, origin64);
}

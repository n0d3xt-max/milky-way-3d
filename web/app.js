import * as THREE from "./vendor/three.module.min.js";
import {
  camera,
  composer,
  controls,
  galaxyRoot,
  origin64,
  setFloatingOrigin,
  simClock,
  state,
} from "./js/scene.js";
import {
  buildNMSNebulaeAndCore,
  buildMilkyWayStructure,
  buildGalactocentricGrid,
} from "./js/galaxy.js";
import { loadCatalogs } from "./js/catalogs.js";
import { updateOrrery } from "./js/orrery.js";
import { initUI, updateLabelsAndReticle } from "./js/ui.js";

const _zeroOrigin = new THREE.Vector3(0, 0, 0);

function animate() {
  requestAnimationFrame(animate);
  const elapsed = simClock.getElapsedTime();
  if (state.flyAnim) {
    state.flyAnim.t = Math.min(1, state.flyAnim.t + 0.032);
    const ease = 1 - Math.pow(1 - state.flyAnim.t, 3);
    camera.position.lerpVectors(state.flyAnim.startCam, state.flyAnim.endCam, ease);
    controls.target.lerpVectors(state.flyAnim.startTarget, state.flyAnim.endTarget, ease);
    if (state.flyAnim.startFov !== undefined && state.flyAnim.endFov !== undefined) {
      camera.fov = THREE.MathUtils.lerp(state.flyAnim.startFov, state.flyAnim.endFov, ease);
      camera.updateProjectionMatrix();
    }
    if (state.flyAnim.t >= 1) state.flyAnim = null;
  }

  // Guard against NaN/Infinity in camera or target
  if (!Number.isFinite(camera.position.x) || !Number.isFinite(controls.target.x)) {
    setFloatingOrigin(_zeroOrigin);
    camera.position.set(-10800, 11800, 16800);
    controls.target.set(-1400, 0, 0);
    controls.update();
  }

  // Disable zoomToCursor inside a planetary system so zooming out returns smoothly to full system view
  const d = camera.position.distanceTo(controls.target);
  controls.zoomToCursor = d > 0.01;
  if (Number.isFinite(d) && d > 0) {
    const desiredNear = Math.max(1e-12, Math.min(1.0, d * 0.01));
    const desiredFar = Math.max(260000, d * 1000);
    if (Math.abs(camera.near - desiredNear) / camera.near > 0.25) {
      camera.near = desiredNear;
      camera.far = desiredFar;
      camera.updateProjectionMatrix();
    }
  }

  if (state.starMaterial) {
    state.starMaterial.uniforms.uTime.value = elapsed;
  }
  controls.update();
  if (state.nebulaManager) {
    state.nebulaManager.update(camera, elapsed, origin64);
    galaxyRoot.visible = state.nebulaManager.isolationFactor < 0.35;
  }
  const prevOx = origin64.x, prevOy = origin64.y, prevOz = origin64.z;
  updateOrrery(elapsed);
  if (
    state.nebulaManager &&
    (origin64.x !== prevOx || origin64.y !== prevOy || origin64.z !== prevOz)
  ) {
    state.nebulaManager.update(camera, elapsed, origin64);
  }
  updateLabelsAndReticle();
  composer.render();
}

buildNMSNebulaeAndCore();
buildMilkyWayStructure();
buildGalactocentricGrid();
initUI();
loadCatalogs();
animate();

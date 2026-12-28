import * as THREE from "../../vendor/three.module.min.js";
import { SUN_GAL } from "../constants.js";
import { reconstructNebulaPointCloud } from "./ImageToParticleReconstructor.js";
import { generateProceduralParticleNebula } from "./ProceduralParticleNebula.js";
import {
  makeUnifiedNebulaMaterial,
  makeFarImpostorMaterial,
} from "./NebulaParticleShaders.js";

const SORT_BINS = 256;

export class NebulaManager {
  constructor(parentGroup) {
    this.root = new THREE.Group();
    this.root.name = "NebulaParticleSystem";
    parentGroup.add(this.root);

    this.entries = [];
    this.nodes = [];

    this.nebulaMat = makeUnifiedNebulaMaterial();
    this.globalAbsorption = 1.0;
    this.isolationFactor = 0.0;
    this.isolatedEntry = null;

    this._frustum = new THREE.Frustum();
    this._projScreen = new THREE.Matrix4();
    this._sphere = new THREE.Sphere();
    this._scenePos = new THREE.Vector3();
    this._scaleVec = new THREE.Vector3();
    this._mat4 = new THREE.Matrix4();
    this._invQuat = new THREE.Quaternion();
    this._localCamDir = new THREE.Vector3();
    this._localCamPos = new THREE.Vector3();

    // Reusable 256-bin counting-sort scratch buffers
    this._sortCounts = new Uint32Array(SORT_BINS);
    this._sortOffsets = new Uint32Array(SORT_BINS);
    this._sortKeys = new Float32Array(200000);
    this._frameCounter = 0;

    this._initFarImpostors();

    this.stats = {
      total: 0,
      farCount: 0,
      midCount: 0,
      closeCount: 0,
      activeParticles: 0,
      closeNames: [],
    };
  }

  _initFarImpostors() {
    const maxCount = 256;
    const geo = new THREE.PlaneGeometry(2, 2);
    this.impostorMat = makeFarImpostorMaterial();
    this.impostorMesh = new THREE.InstancedMesh(geo, this.impostorMat, maxCount);
    this.impostorMesh.count = 0;
    this.impostorMesh.frustumCulled = false;
    this.impostorMesh.renderOrder = 1;

    this._impColA = new Float32Array(maxCount * 3);
    this._impColB = new Float32Array(maxCount * 3);
    this._impFade = new Float32Array(maxCount);
    this._impIsDark = new Float32Array(maxCount);

    geo.setAttribute("aColorA", new THREE.InstancedBufferAttribute(this._impColA, 3));
    geo.setAttribute("aColorB", new THREE.InstancedBufferAttribute(this._impColB, 3));
    geo.setAttribute("aFade", new THREE.InstancedBufferAttribute(this._impFade, 1));
    geo.setAttribute("aIsDark", new THREE.InstancedBufferAttribute(this._impIsDark, 1));
    this.root.add(this.impostorMesh);
  }

  setCatalog(resolvedEntries) {
    this.entries = resolvedEntries;
    const count = Math.min(resolvedEntries.length, 256);
    this.impostorMesh.count = count;

    for (let i = 0; i < count; i++) {
      const e = resolvedEntries[i];
      const isDark = e.type === "dark" && e.id !== "B33";
      this._impColA[i * 3 + 0] = e.colors.primary.r;
      this._impColA[i * 3 + 1] = e.colors.primary.g;
      this._impColA[i * 3 + 2] = e.colors.primary.b;
      this._impColB[i * 3 + 0] = e.colors.secondary.r;
      this._impColB[i * 3 + 1] = e.colors.secondary.g;
      this._impColB[i * 3 + 2] = e.colors.secondary.b;
      this._impFade[i] = isDark ? 0.78 : 0.75;
      this._impIsDark[i] = isDark ? 1.0 : 0.0;

      const group = new THREE.Group();
      group.quaternion.copy(e.quaternion);
      group.visible = false;
      this.root.add(group);

      const node = {
        entry: e,
        group,
        points: null,
        nearPoints: null,
        coreVolume: null,
        coreCenterLocal: null,
        splitIdx: 0,
        volume: null,
        omniVolume: null,
        particleCount: 0,
        status: "idle",
        lastSortDir: new THREE.Vector3(0, 0, 1),
        lastSortCount: -1,
        lastSortFrame: -100,
      };
      this.nodes.push(node);
    }

    const geo = this.impostorMesh.geometry;
    geo.attributes.aColorA.needsUpdate = true;
    geo.attributes.aColorB.needsUpdate = true;
    geo.attributes.aFade.needsUpdate = true;
    geo.attributes.aIsDark.needsUpdate = true;
    this.stats.total = count;
  }

  _attachCloudToNode(node, { geometry, particleCount }) {
    const points = new THREE.Points(geometry, this.nebulaMat.clone());
    points.frustumCulled = false;
    points.renderOrder = 2;

    node.group.add(points);
    node.points = points;
    node.particleCount = particleCount;
    if (typeof node.entry.buildCustomVolume === "function" && !node.volume) {
      node.volume = node.entry.buildCustomVolume(node.entry);
      if (node.volume?.group) {
        node.group.add(node.volume.group);
      }
    }
    node.status = "ready";
    node.lastSortCount = -1;
  }

  _attachOmniVolumeToNode(node, omniVolume) {
    node.group.add(omniVolume.group);
    node.omniVolume = omniVolume;
    node.particleCount = omniVolume.particleCount || 262144;
    node.status = "ready";
  }

  _attachHybridSandwichToNode(node, res) {
    const { geometry, particleCount, particleMaterial, coreCenterLocal, coreVolume } = res;
    const mat = particleMaterial || this.nebulaMat.clone();

    if (!coreVolume) {
      const points = new THREE.Points(geometry, mat);
      points.frustumCulled = false;
      points.renderOrder = 2;
      node.group.add(points);
      node.points = points;
      node.particleCount = particleCount;
      node.status = "ready";
      node.lastSortCount = -1;
      return;
    }

    // Far-hemisphere noise particles (drawn behind the 3D volumetric interior core)
    const farPoints = new THREE.Points(geometry, mat);
    farPoints.frustumCulled = false;
    farPoints.renderOrder = 2;

    // Near-hemisphere noise particles sharing the exact same VBOs & sorted EBO (zero extra memory!)
    const nearGeo = new THREE.BufferGeometry();
    for (const attrName of Object.keys(geometry.attributes)) {
      nearGeo.setAttribute(attrName, geometry.attributes[attrName]);
    }
    nearGeo.setIndex(geometry.getIndex());
    nearGeo.boundingSphere = geometry.boundingSphere;

    const nearPoints = new THREE.Points(nearGeo, mat);
    nearPoints.frustumCulled = false;
    nearPoints.renderOrder = 4;

    coreVolume.mesh.renderOrder = 3;

    node.group.add(farPoints);
    node.group.add(coreVolume.mesh);
    node.group.add(nearPoints);

    node.points = farPoints;
    node.nearPoints = nearPoints;
    node.coreVolume = coreVolume;
    node.coreCenterLocal = coreCenterLocal || new THREE.Vector3(0, 0, 0);
    node.particleCount = particleCount;
    node.splitIdx = Math.floor(particleCount * 0.5);
    node.status = "ready";
    node.lastSortCount = -1;
  }

  _ensureNodeBuilt(node) {
    if (node.status !== "idle") return;
    node.status = "loading";
    const e = node.entry;

    if (typeof e.buildHybrid === "function") {
      Promise.resolve(e.buildHybrid(e))
        .then((res) => this._attachHybridSandwichToNode(node, res))
        .catch((err) => {
          console.warn(`Custom buildHybrid failed for ${e.id}:`, err);
          node.status = "idle";
        });
      return;
    }

    if (typeof e.buildVolume === "function") {
      Promise.resolve(e.buildVolume(e))
        .then((vol) => this._attachOmniVolumeToNode(node, vol))
        .catch((err) => {
          console.warn(`Custom buildVolume failed for ${e.id}:`, err);
          node.status = "idle";
        });
      return;
    }

    if (typeof e.buildGeometry === "function") {
      Promise.resolve(e.buildGeometry(e))
        .then((res) => this._attachCloudToNode(node, res))
        .catch((err) => {
          console.warn(`Custom buildGeometry failed for ${e.id}:`, err);
          node.status = "idle";
        });
      return;
    }

    if (e.isHero) {
      reconstructNebulaPointCloud(e)
        .then((res) => this._attachCloudToNode(node, res))
        .catch((err) => {
          console.warn(`Hero reconstruction failed for ${e.id}, falling back to procedural:`, err);
          const res = generateProceduralParticleNebula(e);
          this._attachCloudToNode(node, res);
        });
    } else {
      // Defer one tick so camera/UI stays responsive
      setTimeout(() => {
        const res = generateProceduralParticleNebula(e);
        this._attachCloudToNode(node, res);
      }, 0);
    }
  }

  _sortNodeBackToFront(node, camera, activeCount, dist) {
    if (!node.points || activeCount <= 1) return;
    const geo = node.points.geometry;
    const indexAttr = geo.getIndex();
    if (!indexAttr) return;

    this._invQuat.copy(node.entry.quaternion).invert();
    this._localCamPos.copy(camera.position).sub(this._scenePos).applyQuaternion(this._invQuat);
    this._localCamDir.copy(this._localCamPos).normalize();

    const inside = dist < node.entry.radiusPc * 1.5;
    const dirChanged = this._localCamDir.dot(node.lastSortDir) < 0.996;
    const countChanged = activeCount !== node.lastSortCount;
    const frameDue = inside && (this._frameCounter - node.lastSortFrame) >= 4;

    if (!dirChanged && !countChanged && !frameDue) return;

    if (this._sortKeys.length < activeCount) {
      this._sortKeys = new Float32Array(activeCount);
    }

    const posArr = geo.attributes.position.array;
    const typeArr = geo.attributes.aType.array;
    const dustBias = node.entry.radiusPc * 0.04;
    const keys = this._sortKeys;
    let minK = Infinity;
    let maxK = -Infinity;
    let coreKey = 0.0;
    const cLoc = node.coreCenterLocal;

    if (inside) {
      const cx = this._localCamPos.x;
      const cy = this._localCamPos.y;
      const cz = this._localCamPos.z;
      if (cLoc) {
        const cdx = cLoc.x - cx, cdy = cLoc.y - cy, cdz = cLoc.z - cz;
        coreKey = -(cdx * cdx + cdy * cdy + cdz * cdz);
      }
      for (let i = 0; i < activeCount; i++) {
        const dx = posArr[i * 3 + 0] - cx;
        const dy = posArr[i * 3 + 1] - cy;
        const dz = posArr[i * 3 + 2] - cz;
        const k = -(dx * dx + dy * dy + dz * dz) + (typeArr[i] >= 0.5 ? dustBias : 0.0);
        keys[i] = k;
        if (k < minK) minK = k;
        if (k > maxK) maxK = k;
      }
    } else {
      const vx = this._localCamDir.x;
      const vy = this._localCamDir.y;
      const vz = this._localCamDir.z;
      if (cLoc) {
        coreKey = cLoc.x * vx + cLoc.y * vy + cLoc.z * vz;
      }
      for (let i = 0; i < activeCount; i++) {
        const k = posArr[i * 3 + 0] * vx + posArr[i * 3 + 1] * vy + posArr[i * 3 + 2] * vz + (typeArr[i] >= 0.5 ? dustBias : 0.0);
        keys[i] = k;
        if (k < minK) minK = k;
        if (k > maxK) maxK = k;
      }
    }

    const span = maxK - minK;
    if (span < 1e-8) return;

    const counts = this._sortCounts;
    const offsets = this._sortOffsets;
    counts.fill(0);
    const invSpan = (SORT_BINS - 1) / span;

    for (let i = 0; i < activeCount; i++) {
      const bin = Math.min(SORT_BINS - 1, Math.max(0, ((keys[i] - minK) * invSpan) | 0));
      counts[bin]++;
    }

    const coreBin = cLoc
      ? Math.min(SORT_BINS, Math.max(0, Math.round((coreKey - minK) * invSpan)))
      : 0;
    let sum = 0;
    let splitSum = 0;
    for (let b = 0; b < SORT_BINS; b++) {
      if (b === coreBin) splitSum = sum;
      offsets[b] = sum;
      sum += counts[b];
    }
    if (coreBin >= SORT_BINS) splitSum = sum;
    node.splitIdx = splitSum;

    const idxArr = indexAttr.array;
    for (let i = 0; i < activeCount; i++) {
      const bin = Math.min(SORT_BINS - 1, Math.max(0, ((keys[i] - minK) * invSpan) | 0));
      idxArr[offsets[bin]++] = i;
    }

    indexAttr.needsUpdate = true;
    node.lastSortDir.copy(this._localCamDir);
    node.lastSortCount = activeCount;
    node.lastSortFrame = this._frameCounter;
  }

  update(camera, elapsed, origin64) {
    if (!this.root.visible || this.nodes.length === 0) return;
    this._frameCounter++;

    camera.updateMatrixWorld();
    this._projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._projScreen);

    const vh = window.innerHeight * Math.min(window.devicePixelRatio, 2);
    const halfFovTan = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));

    let farC = 0, midC = 0, closeC = 0, activePts = 0;
    const closeNames = [];

    // Evaluate whether camera is inspecting an isolated empty-space volumetric nebula (e.g. M1)
    let bestIso = 0.0;
    let bestIsoEntry = null;
    for (let i = 0; i < this.nodes.length; i++) {
      const e = this.nodes[i].entry;
      if (!e.isolateInBlackSpace) continue;
      this._scenePos.copy(e.galPos).sub(origin64);
      const dCam = camera.position.distanceTo(this._scenePos);
      const iso = 1.0 - THREE.MathUtils.smoothstep(dCam, e.radiusPc * 7.0, e.radiusPc * 15.0);
      if (iso > bestIso) {
        bestIso = iso;
        bestIsoEntry = e;
      }
    }
    this.isolationFactor = bestIso;
    this.isolatedEntry = bestIso > 0.02 ? bestIsoEntry : null;

    for (let i = 0; i < this.nodes.length; i++) {
      const node = this.nodes[i];
      const e = node.entry;
      const isDarkImpostor = e.type === "dark" && e.id !== "B33";
      const otherIsolated = bestIsoEntry && bestIsoEntry !== e ? (1.0 - bestIso) : 1.0;

      this._scenePos.copy(e.galPos).sub(origin64);
      const dist = camera.position.distanceTo(this._scenePos);
      const screenFrac = (e.radiusPc * 2.0) / (Math.max(dist, 1e-4) * 2.0 * halfFovTan);

      const visualRadius = Math.max(e.radiusPc * 1.15, Math.min(44.0, dist * 0.0038));
      this._scaleVec.set(visualRadius, visualRadius, visualRadius);
      this._mat4.compose(this._scenePos, e.quaternion, this._scaleVec);
      this.impostorMesh.setMatrixAt(i, this._mat4);

      this._sphere.center.copy(this._scenePos);
      this._sphere.radius = e.radiusPc * 1.5;
      const inFrustum = dist < e.radiusPc * 2.5 || this._frustum.intersectsSphere(this._sphere);

      if (inFrustum && (screenFrac > 0.015 || e === bestIsoEntry) && node.status === "idle") {
        this._ensureNodeBuilt(node);
      }

      if (otherIsolated < 0.02 || !inFrustum || screenFrac < 0.020 || node.status !== "ready") {
        node.group.visible = false;
        this._impFade[i] = (isDarkImpostor ? 0.78 : 0.72) * otherIsolated;
        if (inFrustum && otherIsolated > 0.02) farC++;
        continue;
      }

      // Smoothly cross-fade from circular far impostor to 3D volume / particle cloud
      const cloudBlend = THREE.MathUtils.smoothstep(screenFrac, 0.020, 0.052) * otherIsolated;
      const baseImpFade = (isDarkImpostor ? 0.78 : 0.72) * otherIsolated;

      // 4-Tier Energy-Conserving LOD
      let lodFraction = 0.06;
      if (screenFrac >= 0.35 || dist < e.radiusPc * 2.2) {
        lodFraction = 1.0;
        closeC++;
        closeNames.push(e.id);
      } else if (screenFrac >= 0.12) {
        lodFraction = 0.55;
        closeC++;
        closeNames.push(e.id);
      } else if (screenFrac >= 0.03) {
        lodFraction = 0.22;
        midC++;
      } else {
        lodFraction = 0.06;
        farC++;
      }

      node.group.visible = true;
      node.group.position.copy(this._scenePos);

      if (node.omniVolume) {
        this._invQuat.copy(e.quaternion).invert();
        this._localCamPos.copy(camera.position).sub(this._scenePos).applyQuaternion(this._invQuat);
        node.omniVolume.update({
          localCamPos: this._localCamPos,
          elapsed,
          opacity: cloudBlend,
          absorption: this.globalAbsorption,
          lodFraction,
          viewportHeight: vh,
          fovDeg: camera.fov,
        });
        activePts += Math.max(1, Math.floor(node.particleCount * lodFraction));
        this._impFade[i] = baseImpFade * (1.0 - cloudBlend);
        continue;
      }

      const sizeMul = THREE.MathUtils.clamp(1.0 / Math.sqrt(lodFraction), 1.0, 2.4);
      const lodGain = THREE.MathUtils.clamp(1.0 / (lodFraction * sizeMul * sizeMul), 1.0, 1.35);

      const drawCount = Math.max(1, Math.floor(node.particleCount * lodFraction));
      this._sortNodeBackToFront(node, camera, drawCount, dist);
      activePts += drawCount;

      const u = node.points.material.uniforms;
      u.uTime.value = elapsed;
      u.uViewportHeight.value = vh;
      u.uSizeMul.value = sizeMul;
      u.uLodGain.value = lodGain;
      u.uAbsorption.value = this.globalAbsorption;

      if (node.coreVolume && node.nearPoints) {
        const split = Math.min(drawCount, Math.max(0, node.splitIdx));
        node.points.geometry.setDrawRange(0, split);
        node.nearPoints.geometry.setDrawRange(split, Math.max(0, drawCount - split));
        node.points.visible = split > 0;
        node.nearPoints.visible = drawCount > split;
        u.uOpacity.value = cloudBlend;

        this._invQuat.copy(e.quaternion).invert();
        this._localCamPos.copy(camera.position).sub(this._scenePos).applyQuaternion(this._invQuat);
        const cu = node.coreVolume.material.uniforms;
        cu.uLocalCamPos.value.copy(this._localCamPos);
        cu.uTime.value = elapsed;
        cu.uOpacity.value = cloudBlend;
        node.coreVolume.mesh.visible = true;
      } else if (node.volume) {
        node.points.geometry.setDrawRange(0, drawCount);
        this._invQuat.copy(e.quaternion).invert();
        this._localCamPos.copy(camera.position).sub(this._scenePos).applyQuaternion(this._invQuat);
        const camLen = this._localCamPos.length();
        const facingZ = camLen > 1e-6 ? Math.abs(this._localCamPos.z / camLen) : 1.0;
        const shellOpacity = cloudBlend * THREE.MathUtils.smoothstep(facingZ, 0.08, 0.42);
        const particleWeight = THREE.MathUtils.smoothstep(1.0 - facingZ, 0.45, 0.85);
        node.volume.setOpacity(shellOpacity, elapsed);
        node.points.visible = particleWeight > 0.005;
        u.uOpacity.value = cloudBlend * particleWeight;
      } else {
        node.points.visible = true;
        u.uOpacity.value = cloudBlend;
      }

      this._impFade[i] = baseImpFade * (1.0 - cloudBlend);
    }

    this.impostorMesh.instanceMatrix.needsUpdate = true;
    this.impostorMesh.geometry.attributes.aFade.needsUpdate = true;

    this.stats.farCount = farC;
    this.stats.midCount = midC;
    this.stats.closeCount = closeC;
    this.stats.activeParticles = activePts;
    this.stats.closeNames = closeNames;
  }

  getCameraPreset(entry, mode = "earth", zoomMultiplier = 1.0) {
    const preset = entry.cameraPresets?.[mode];
    const focusRadius = entry.cropRadiusPc ?? entry.radiusPc;

    if (mode === "earth") {
      const toEarth = new THREE.Vector3().subVectors(SUN_GAL, entry.galPos);
      if (toEarth.lengthSq() < 1e-8) toEarth.set(0, 0, 1);
      else toEarth.normalize();

      const distMult = preset?.distMult ?? 2.75;
      const dist = Math.max(focusRadius * distMult, 0.20) / Math.max(0.25, zoomMultiplier);
      return {
        targetGal: entry.galPos.clone(),
        camGal: entry.galPos.clone().addScaledVector(toEarth, dist),
        fov: preset?.fov ?? 46.0,
      };
    }

    if (mode === "side90") {
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(entry.quaternion);
      const distMult = preset?.distMult ?? 2.5;
      const dist = Math.max(focusRadius * distMult, 0.20);
      return {
        targetGal: entry.galPos.clone(),
        camGal: entry.galPos.clone().addScaledVector(right, dist),
        fov: preset?.fov ?? 52.0,
      };
    }

    const dist = Math.max(focusRadius * (preset?.distMult ?? 0.95), 0.15);
    const o = preset?.offset ?? [-0.55, 0.28, 0.78];
    const offset = new THREE.Vector3(o[0] * dist, o[1] * dist, o[2] * dist);
    return {
      targetGal: entry.galPos.clone(),
      camGal: entry.galPos.clone().add(offset),
      fov: preset?.fov ?? 52.0,
    };
  }
}

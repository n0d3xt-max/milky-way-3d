// Ring Nebula (M57) — Open-ended prolate barrel-shaped planetary shell tilted ~30 deg
export default {
  id: "M57",
  orientation: { rollDeg: 0, pitchDeg: 18, yawDeg: -22 },
  reconstructConfig: {
    allowDust: false,
    volRatio: 0.28,
  },
  computeZPrior(nx, ny, lum, isDust, ctx) {
    // Elliptical ring (1.0 : 0.82)
    const r = Math.hypot(nx, ny / 0.82);
    const curl = ctx.noise.curlNoiseZ(nx * 3.0 + (ctx.seed % 31), ny * 3.0, lum * 2.0, 0.14);

    // Open-ended barrel: bright ring limb extends along Z, hollow central core
    const barrelWall = Math.exp(-Math.pow((r - 0.56) / 0.24, 2.0));
    const zMag = 0.22 + barrelWall * 0.52;
    const z = (ctx.rand() < 0.5 ? 1 : -1) * zMag * (0.55 + 0.45 * ctx.rand());
    return Math.max(-0.90, Math.min(0.90, z + curl));
  },
  starMarkers: [
    // Central White Dwarf
    { pos: [0.0, 0.0, 0.0], color: [3.0, 3.4, 4.2], size: 0.020, alpha: 0.98 },
  ],
};

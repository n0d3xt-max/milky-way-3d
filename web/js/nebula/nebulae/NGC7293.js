// Helix Nebula (NGC 7293) — Inclined double-torus & faint inner/outer barrel
export default {
  id: "NGC7293",
  orientation: { rollDeg: 0, pitchDeg: 16, yawDeg: 20 },
  reconstructConfig: {
    allowDust: false,
    volRatio: 0.28,
    starSuppress: 0.90,
  },
  computeZPrior(nx, ny, lum, isDust, ctx) {
    const r = Math.hypot(nx, ny / 0.92);
    const curl = ctx.noise.curlNoiseZ(nx * 2.8 + (ctx.seed % 31), ny * 2.8, lum * 2.0, 0.14);

    // Double-torus + barrel wall around r ~ 0.55
    const torusWall = Math.exp(-Math.pow((r - 0.54) / 0.26, 2.0));
    const zMag = 0.18 + torusWall * 0.44;
    const z = (ctx.rand() < 0.5 ? 1 : -1) * zMag * (0.5 + 0.5 * ctx.rand());
    return Math.max(-0.88, Math.min(0.88, z + curl));
  },
  starMarkers: [
    // Central White Dwarf (WD 2226-210)
    { pos: [0.0, 0.0, 0.0], color: [3.0, 3.5, 4.4], size: 0.018, alpha: 0.98 },
  ],
};

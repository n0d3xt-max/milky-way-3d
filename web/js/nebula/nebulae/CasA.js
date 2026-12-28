// Cassiopeia A (CasA) — Clumpy spherical reverse-shock shell & bipolar NE/SW ejecta knots
export default {
  id: "CasA",
  reconstructConfig: {
    allowDust: false,
    volRatio: 0.28,
    starSuppress: 0.85,
  },
  computeZPrior(nx, ny, lum, isDust, ctx) {
    const r2 = Math.min(0.98, nx * nx + ny * ny);
    const curl = ctx.noise.curlNoiseZ(nx * 3.2 + (ctx.seed % 31), ny * 3.2, lum * 2.4, 0.24);
    // Soft spherical shell without sharp equator seam
    const r = Math.sqrt(r2);
    const shell = Math.sqrt(Math.max(0.02, 0.95 - r2)) * 0.72;
    const scatter = (ctx.rand() - 0.5) * (0.18 + 0.14 * (1.0 - r));
    const z = (ctx.rand() < 0.5 ? 1 : -1) * shell + scatter;
    return Math.max(-0.92, Math.min(0.92, z + curl));
  },
};

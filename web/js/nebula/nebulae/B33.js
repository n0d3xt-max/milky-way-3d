// Horsehead Nebula (Barnard 33) — Dark molecular pillar silhouetted against IC 434 H-alpha curtain
export default {
  id: "B33",
  proceduralConfig: {
    dustRatio: 0.55,
  },
  evalGasDensity(x, y, z, ctx) {
    // IC 434 H-alpha emission curtain behind the dark pillar (z in [-0.38, -0.08])
    if (z > -0.06 || z < -0.45) return null;
    if (Math.abs(x) > 0.92 || Math.abs(y) > 0.92) return null;
    const f = ctx.noise.fbm3D(x * 2.4 + ctx.sx, y * 1.6 + ctx.sy, z * 3.0 + ctx.sz, 4);
    const curtainZ = Math.exp(-Math.pow((z + 0.22) / 0.11, 2.0));
    // Brighter toward upper-right (Sigma Orionis ionizing direction)
    const ionGrad = Math.max(0.15, Math.min(1.0, 0.55 + y * 0.40 + x * 0.20));
    const edge = Math.exp(-Math.pow(x / 0.78, 4.0)) * Math.exp(-Math.pow(y / 0.82, 4.0));
    const d = curtainZ * edge * ionGrad * (0.35 + 0.85 * f);
    return { d, t: Math.min(1, 0.25 + f * 0.6), sharp: 0.35 + f * 0.55 };
  },
  evalDustDensity(x, y, z, ctx) {
    // Sculpted Horsehead pillar in foreground (z in [+0.04, +0.32])
    if (z < 0.02 || z > 0.38 || y > 0.55 || y < -0.88) return 0;
    const f = ctx.noise.fbm3D(x * 3.4 + ctx.sx + 11.3, y * 3.4 + ctx.sy + 4.7, z * 3.4 + ctx.sz + 8.9, 4);
    // Neck curve + projecting horse muzzle for y > 0.12
    const spineX = 0.07 * Math.sin(y * 2.6 + 0.5) + (y > 0.12 ? -0.18 * (y - 0.12) : 0);
    const width = y > 0.22 ? 0.22 : 0.15 + Math.max(0, -y) * 0.36;
    const pillar = Math.exp(-Math.pow((x - spineX) / width, 2.0));
    const zDepth = Math.exp(-Math.pow((z - 0.16) / 0.10, 2.0));
    // Base molecular cloud shelf at y < -0.35
    const baseShelf = y < -0.30 ? Math.exp(-Math.pow((y + 0.58) / 0.26, 2.0)) * Math.exp(-x * x * 1.8) : 0;
    return Math.max(pillar * zDepth, baseShelf * zDepth) * (0.45 + 0.85 * f);
  },
  starMarkers: [
    // Sigma Orionis ionizing system (upper-right)
    { pos: [0.58, 0.65, -0.18], color: [3.2, 3.4, 4.2], size: 0.022, alpha: 0.96 },
  ],
};

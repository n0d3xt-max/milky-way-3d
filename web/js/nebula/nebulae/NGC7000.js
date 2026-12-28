// North America Nebula (NGC 7000) — Cygnus H II complex with Cygnus Wall & LDN 935 dust rift
export default {
  id: "NGC7000",
  proceduralConfig: {
    dustRatio: 0.22,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y / 0.85, z / 0.55);
    if (r > 1.0) return null;
    const f = ctx.noise.fbm3D(x * 2.6 + ctx.sx, y * 2.6 + ctx.sy, z * 2.6 + ctx.sz, 4);
    const ridge = ctx.noise.ridged3D(x * 3.0 + ctx.sx, y * 3.0 + ctx.sy, z * 3.0 + ctx.sz, 4);

    // Bright curved Cygnus Wall ionization front
    const wallY = -0.22 + 0.18 * Math.sin(x * 2.4);
    const cygnusWall = Math.exp(-Math.pow((y - wallY) / 0.16, 2.0)) * Math.exp(-x * x * 1.4) * Math.exp(-z * z * 4.5);
    const env = Math.exp(-r * r * 2.2);
    const base = env * Math.pow(Math.max(0, f * 0.5 + ridge * 0.6 - 0.24), 1.4) * 1.25;
    const d = Math.max(base, cygnusWall * (0.65 + 0.7 * ridge));
    return { d, t: Math.min(1, ridge * 1.05 + cygnusWall * 0.35), sharp: Math.min(1, ridge + cygnusWall * 0.4) };
  },
  evalDustDensity(x, y, z, ctx) {
    // LDN 935 dark dust rift carving the "Gulf of Mexico"
    if (z < -0.10 || z > 0.45) return 0;
    const f = ctx.noise.fbm3D(x * 3.2 + ctx.sx + 7.1, y * 3.2 + ctx.sy + 3.3, z * 3.2 + ctx.sz, 4);
    const gulf = Math.exp(-Math.pow((x - 0.04) / 0.26, 2.0)) * Math.exp(-Math.pow((y + 0.24) / 0.22, 2.0));
    const zBand = Math.exp(-Math.pow((z - 0.14) / 0.14, 2.0));
    return gulf * zBand * (0.45 + 0.85 * f);
  },
};

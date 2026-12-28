// Vela SNR — 8-degree filamentary supernova remnant enclosing the Vela Pulsar
export default {
  id: "VelaSNR",
  proceduralConfig: {
    dustRatio: 0.0,
  },
  evalGasDensity(x, y, z, ctx) {
    const r = Math.hypot(x, y, z);
    if (r > 0.98) return null;
    const ridge = ctx.noise.ridged3D(x * 3.6 + ctx.sx, y * 3.6 + ctx.sy, z * 3.6 + ctx.sz, 4);
    const shell = Math.exp(-Math.pow((r - 0.70) / 0.17, 2.0));
    const d = shell * Math.pow(ridge, 2.0) * 2.1;
    return { d, t: ridge, sharp: ridge };
  },
  starMarkers: [
    // Vela Pulsar (PSR B0833-45)
    { pos: [0.0, 0.0, 0.0], color: [2.8, 3.6, 4.4], size: 0.016, alpha: 0.98 },
  ],
};

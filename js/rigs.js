// Shared joint limits, pivots and swim cycles. Geometry stays in local rig units;
// the layer's uniform scale is the only control that changes proportions.
const joint = (label, min = -80, max = 80) => ({ label, min, max, step: 1, unit: '°' });
const freeze = (value) => { Object.values(value).forEach((item) => { if (item && typeof item === 'object') freeze(item); }); return Object.freeze(value); };
export const RIGS = freeze({
  fish: {
    name: 'Tang swim', bounds: [-180, -110, 320, 200],
    joints: { tail: joint('Tail angle', -75, 75), fin: joint('Pectoral fin'), dorsal: joint('Dorsal fin', -40, 40), head: joint('Head turn', -25, 25) },
    pivots: { tail: [-102, 0], fin: [10, 17], dorsal: [-18, -35], head: [55, 0] },
    cycles: { tail: [0.8, 24, 0, 0], fin: [1.2, 26, Math.PI, 0], dorsal: [1.6, 6, 0, 0], head: [2.4, 3, Math.PI / 2, 0] },
  },
  diver: {
    name: 'Diver flutter kick', bounds: [-130, -105, 275, 310],
    joints: { head: joint('Head turn', -35, 35), armLeft: joint('Left shoulder'), forearmLeft: joint('Left elbow', -5, 110), armRight: joint('Right shoulder'), forearmRight: joint('Right elbow', -5, 110), legLeft: joint('Left hip', -55, 55), kneeLeft: joint('Left knee', -5, 85), legRight: joint('Right hip', -55, 55), kneeRight: joint('Right knee', -5, 85) },
    pivots: { head: [0, -57], armLeft: [-30, -38], forearmLeft: [0, 48], armRight: [30, -38], forearmRight: [0, 48], legLeft: [-17, 52], kneeLeft: [0, 58], legRight: [17, 52], kneeRight: [0, 58] },
    cycles: { head: [4, 5, 0, 0], armLeft: [3.2, 9, 0, -18], forearmLeft: [3.2, 10, 0.6, 35], armRight: [3.2, 9, Math.PI, 18], forearmRight: [3.2, 10, 3.7, 35], legLeft: [1.6, 22, 0, 0], kneeLeft: [1.6, 14, 0.8, 20], legRight: [1.6, 22, Math.PI, 0], kneeRight: [1.6, 14, 3.9, 20] },
  },
});

export function jointTransform(type, property, value) {
  const [x, y] = RIGS[type].pivots[property];
  return `translate(${x} ${y}) rotate(${Number(value.toFixed(4))})`;
}

export function rigTracks(type, duration, offset = 0) {
  if (!RIGS[type] || !Number.isFinite(duration) || duration < 1 || duration > 120 || !Number.isFinite(offset)) throw new Error('Invalid rig or cycle duration.');
  return Object.fromEntries(Object.entries(RIGS[type].cycles).map(([property, [period, amplitude, phase, center]]) => {
    const keys = [];
    // Quarter-period samples retain phase-lagged secondary motion.
    for (let step = 0; ; step += 1) {
      const time = Number((step * period / 4).toFixed(6));
      if (time >= duration - 0.000001) break;
      keys.push({ time, value: center + Math.cos((time + offset) / period * Math.PI * 2 + phase) * amplitude, easing: 'smooth' });
    }
    keys.push({ time: duration, value: center + Math.cos((duration + offset) / period * Math.PI * 2 + phase) * amplitude, easing: 'smooth' });
    return [property, keys];
  }));
}

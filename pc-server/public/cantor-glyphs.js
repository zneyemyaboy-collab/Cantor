const clamp = (n, min = 0, max = 1) => Math.max(min, Math.min(max, n));
const floatingColor = new WeakMap();
function drawColor(el) {
  const epoch = document.documentElement.dataset.paletteRevision;
  const previous = floatingColor.get(el);
  if (previous && previous.epoch === epoch) return previous.value;
  const value = getComputedStyle(el).color;
  floatingColor.set(el, { epoch, value });
  return value;
}
function helix(el, ms) {
  const width = Math.max(52, Math.round((el.dataset.px || 32) * Math.min(devicePixelRatio || 1, 3)));
  if (el.width !== width) el.width = el.height = width;
  const c = el.getContext("2d");
  c.setTransform(width / 24, 0, 0, width / 24, 0, 0);
  c.clearRect(0, 0, 24, 24);
  c.translate(12, 12);
  c.rotate(0.47);

  c.fillStyle = c.strokeStyle = drawColor(el);
  c.lineCap = "round";
  const points = [];
  for (let i = 0; i < 9; i++) {
    const a = ms * 0.0025 + i * 0.56,
      y = -9 + i * 2.25,
      x = Math.cos(a) * 5.25;
    if (i % 2 === 0) {
      c.globalAlpha = 0.26;
      c.lineWidth = 0.74;
      c.beginPath();
      c.moveTo(-x, y);
      c.lineTo(x, y);
      c.stroke();
    }
    for (const sign of [-1, 1]) points.push([sign * x, y, Math.sin(a) * sign]);
  }
  for (const [x, y, d] of points.sort((a, b) => a[2] - b[2])) {
    c.globalAlpha = 0.74 + d * 0.26;
    c.beginPath();
    c.arc(x, y, 1.12 + d * 0.31, 0, Math.PI * 2);
    c.fill();
  }
}
export const symbols = ["魔方", "双螺旋", "潮汐", "三叶结", "超立方", "开合球"];
export const symbolCopy = [
  "三阶点阵逐面翻转",
  "两条点链绕同一根轴交错",
  "五行点阵掀起一弧波浪",
  "一根点线穿过三个环结",
  "内外两层方体缓慢交换",
  "四层星点舒展，再合成球面",
];
const pi2 = Math.PI * 2,
  cos = Math.cos,
  sin = Math.sin;
const tilt = ([x, y, z], ax, r) => {
  const c = cos(r),
    s = sin(r);
  return ax === 0
    ? [x, y * c - z * s, y * s + z * c]
    : ax === 1
      ? [x * c + z * s, y, -x * s + z * c]
      : [x * c - y * s, x * s + y * c, z];
};
const lift = (u) => (u < 0.5 ? 4 * u * u * u : 1 - 4 * (1 - u) ** 3);
export function drawGlyph(el, ms, id) {
  if (id === 1) return helix(el, ms);
  let d = Math.max(52, Math.ceil((el.dataset.px || 32) * Math.min(devicePixelRatio || 1, 3)));
  if (el.width !== d) el.width = el.height = d;
  let c = el.getContext("2d");
  c.setTransform(d / 24, 0, 0, d / 24, 0, 0);
  c.clearRect(0, 0, 24, 24);
  c.translate(12, 12);

  c.strokeStyle = c.fillStyle = drawColor(el);
  c.lineCap = "round";
  let t = ms / 1000,
    P = [],
    links = [];
  const push = (v, r = 1.16, alpha = 1) => {
    const [x, y, z] = v,
      q = 50 / (50 - z);
    P.push({ x: x * q, y: y * q, z, r: Math.min(2, r * q * (1 + (0.3 * z) / 9)), alpha });
  };
  if (id === 0) {
    const k = Math.floor(ms / 1050) % 6,
      axis = [1, 0, 2, 1, 0, 2][k],
      f = lift(Math.min(1, (ms % 1050) / 756));
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++) {
          let v = [x, y, z];
          if (v[axis] === (k < 3 ? 1 : -1)) v = tilt(v, axis, ((k % 2 ? -1 : 1) * f * Math.PI) / 2);
          v = tilt(tilt(tilt(v, 1, t * 0.72), 0, 0.54 + sin(t * 0.48) * 0.24), 2, cos(t * 0.36) * 0.14);
          push(
            v.map((a) => 5.16 * a),
            1.23,
          );
        }
  } else if (id === 2) {
    for (let i = -2; i <= 2; i++)
      for (let j = -2; j <= 2; j++) {
        let h = sin(i * 0.97 - j * 0.62 - 2.37 * t) * 2.42 + 0.54 * cos(j * 1.4 + t * 2.9);
        const v = tilt(
          tilt([i * 3.36, h, j * 3.29], 1, 0.48 + sin(t * 0.59) * 0.18),
          0,
          0.83 + sin(t * 0.67) * 0.09,
        );
        push(tilt(v, 2, -0.13), 0.94 + h * 0.078, 0.85 + 0.14 * sin(i * 0.97 - j * 0.62 - 2.37 * t));
      }
  } else if (id === 3) {
    for (let i = 0; i < 30; i++) {
      let a = (i / 30) * pi2 + t * 0.48;
      let v = [3.17 * (sin(a) + 2 * sin(2 * a)), 3.17 * (cos(a) - 2 * cos(2 * a)), 4.4 * sin(3 * a)];
      v = tilt(tilt(tilt(v, 0, 0.32 * sin(t * 0.78)), 1, 0.37 * cos(t * 0.8)), 2, t * 0.48);
      push(v, 1.12, 0.95 + 0.05 * sin(a));
    }
  } else if (id === 4) {
    const phase = 0.8 * t;
    for (let i = 0; i < 16; i++) {
      let [x, y, z, w] = [1, 2, 4, 8].map((q) => (i & q ? 1 : -1)),
        rot = x * cos(phase) - w * sin(phase),
        perspective = 2.95 / (2.95 - x * sin(phase) - w * cos(phase));
      let v = [rot, y, z].map((a) => a * 3.75 * perspective);
      push(tilt(tilt(tilt(v, 1, t * 0.28 + 0.59), 0, 0.57), 2, 0.2 * cos(t * 0.4)), 1.05 + 0.13 * perspective);
      for (const f of [1, 2, 4, 8]) if ((i & f) === 0) links.push([i, i | f]);
    }
  } else {
    const open = 0.5 - 0.5 * cos(1.54 * t);
    let rings = [4, 8, 8, 4];
    for (let r = 0; r < 4; r++) {
      let phi = (r - 1.5) * 0.73,
        h = sin(phi) * (8.3 + open * 2.24);
      let radius = cos(phi) * 8.63 + open * 0.85;
      for (let j = 0; j < rings[r]; j++) {
        const a = (j * pi2) / rings[r] + (r % 2 ? 1 : -1) * (t * 0.68 + 0.2) + r * 0.4;
        push(
          tilt(tilt([radius * cos(a), h, radius * sin(a)], 0, 0.38 * cos(t * 0.78)), 2, -0.34 + 0.24 * sin(t)),
          1.15,
        );
      }
    }
  }
  for (let [i, j] of links) {
    let p = P[i],
      q = P[j];
    c.globalAlpha = 0.185 + (p.z + q.z) * 0.007;
    c.lineWidth = 0.5;
    c.beginPath();
    c.moveTo(p.x, p.y);
    c.lineTo(q.x, q.y);
    c.stroke();
  }
  for (let p of P.sort((a, b) => a.z - b.z)) {
    c.globalAlpha = clamp((0.66 + p.z * 0.046) * p.alpha, 0.18, 1);
    c.beginPath();
    c.arc(p.x, p.y, clamp(p.r, 0.45, 1.77), 0, pi2);
    c.fill();
  }
}

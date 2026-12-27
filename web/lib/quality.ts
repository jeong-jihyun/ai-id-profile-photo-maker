export type Level = "ok" | "warn";
export type Quality = { size: Level; light: "ok" | "dark" | "bright"; sharp: Level };

/** 기준값은 파이썬 make.check() 와 같다: 짧은 변 600px, 평균 밝기 60~220, 윤곽 분산 15 */
export function checkPixels(rgba: Uint8ClampedArray, w: number, h: number, shortSide: number): Quality {
  const g = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0; i < g.length; i++) sum += g[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  const mean = sum / g.length;
  let s = 0, s2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const v = 8 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w] - g[i - w - 1] - g[i - w + 1] - g[i + w - 1] - g[i + w + 1];
    const c = Math.max(0, Math.min(255, v));
    s += c; s2 += c * c; n++;
  }
  const edge = n ? s2 / n - (s / n) ** 2 : 0;
  return { size: shortSide < 600 ? "warn" : "ok", light: mean < 60 ? "dark" : mean > 220 ? "bright" : "ok", sharp: edge < 15 ? "warn" : "ok" };
}

export type Behind = "ok" | "dark" | "busy" | "side";
/** 얼굴 밝기와 머리 뒤 배경을 살핀다. x,y,rx,ry: 얼굴 타원. 머리카락은 피하도록 타원보다 넉넉히 바깥, 귀 높이 위쪽만 본다 */
export function lookBehind(rgba: Uint8ClampedArray, w: number, h: number, f: { x: number; y: number; rx: number; ry: number }): { face: number; behind: Behind } {
  const back: number[][] = [], side = [[0, 0], [0, 0]]; let s = 0, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, r = Math.hypot((x + 0.5 - f.x) / f.rx, (y + 0.5 - f.y) / f.ry), L = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    if (r < 0.75) { s += L; n++; } else if (r > 1.75 && r < 3 && y < f.y + f.ry * 0.2) back.push([L, rgba[i], rgba[i + 1], rgba[i + 2]]);
    // 귀 높이 양옆의 어두운 물건은 머리카락과 붙어 보인다
    const dx = (x + 0.5 - f.x) / f.rx, dy = (y + 0.5 - f.y) / f.ry; if (Math.abs(dx) > 1.8 && Math.abs(dx) < 2.6 && dy > -0.7 && dy < 0.9) { const q = side[dx < 0 ? 0 : 1]; q[1]++; if (L < 70) q[0]++; }
  }
  const face = n ? s / n : 128; if (back.length < 30) return { face, behind: "ok" };
  const mid = (k: number) => back.map((p) => p[k]).sort((p, q) => p - q)[back.length >> 1], m = [1, 2, 3].map(mid);
  // 가장 흔한 색과 많이 다른 곳이 넓으면 복잡한 배경이다. 창가처럼 서서히 밝아지는 벽은 괜찮다
  const odd = back.filter((p) => Math.hypot(p[1] - m[0], p[2] - m[1], p[3] - m[2]) > 70).length / back.length;
  return { face, behind: mid(0) < 95 ? "dark" : odd > 0.28 ? "busy" : side.some((q) => q[1] > 8 && q[0] / q[1] > 0.3) ? "side" : "ok" };
}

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

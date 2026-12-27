/** 어두운 곳에서 찍어 생긴 자글자글한 점을 줄인다. 윤곽은 지키고, 깨끗한 사진은 건드리지 않는다 */
import type { Img } from "./retouch.ts";

/** 옆 칸 평균. 창 크기 2r+1 */
function box(a: Float32Array, w: number, h: number, r: number): Float32Array<ArrayBuffer> {
  const t = new Float32Array(a.length), o = new Float32Array(a.length), n = 2 * r + 1;
  for (let y = 0; y < h; y++) { const q = y * w; let s = 0; for (let i = -r; i <= r; i++) s += a[q + Math.min(w - 1, Math.max(0, i))]; for (let x = 0; x < w; x++) { t[q + x] = s / n; s += a[q + Math.min(w - 1, x + r + 1)] - a[q + Math.max(0, x - r)]; } }
  for (let x = 0; x < w; x++) { let s = 0; for (let i = -r; i <= r; i++) s += t[Math.min(h - 1, Math.max(0, i)) * w + x]; for (let y = 0; y < h; y++) { o[y * w + x] = s / n; s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x]; } }
  return o;
}
/** G의 윤곽을 지키며 P를 고르게 한다 */
function guided(G: Float32Array, P: Float32Array, w: number, h: number, r: number, eps: number) {
  const n = G.length, m = (a: Float32Array, b: Float32Array) => { const c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = a[i] * b[i]; return box(c, w, h, r); };
  const g = box(G, w, h, r), p = box(P, w, h, r), gg = m(G, G), gp = m(G, P), A = new Float32Array(n), B = new Float32Array(n);
  for (let i = 0; i < n; i++) { A[i] = (gp[i] - g[i] * p[i]) / (gg[i] - g[i] * g[i] + eps); B[i] = p[i] - A[i] * g[i]; }
  const a = box(A, w, h, r), b = box(B, w, h, r); for (let i = 0; i < n; i++) A[i] = a[i] * G[i] + b[i];
  return A;
}
/** 점의 세기(표준편차 어림). 무늬가 적은 작은 칸들에서 잰다 */
function level(a: Float32Array, w: number, h: number, mask: Uint8ClampedArray) {
  const v: number[] = [], z = 8;
  for (let y = 1; y + z + 1 < h; y += z * 2) for (let x = 1; x + z + 1 < w; x += z * 2) {
    if (mask[(y + 4) * w + x + 4] < 250) continue;
    let s = 0; for (let q = y; q < y + z; q++) for (let p = x; p < x + z; p++) { const i = q * w + p, d = a[i] - (a[i - 2 < 0 ? i : i - 2] + a[i + 2] + a[Math.max(0, i - 2 * w)] + a[Math.min(a.length - 1, i + 2 * w)]) / 4; s += d * d; }
    v.push(Math.sqrt(s / (z * z * 1.25)));
  }
  v.sort((p, q) => p - q); return v.length < 20 ? 0 : v[Math.floor(v.length * 0.3)];
}
/** 고쳤으면 true. im을 바로 바꾼다 */
export function denoise(im: Img, mask: Uint8ClampedArray): boolean {
  const { w, h, data: d } = im, n = w * h, Y = new Float32Array(n), U = new Float32Array(n), V = new Float32Array(n);
  for (let i = 0; i < n; i++) { const R = d[i * 4], G = d[i * 4 + 1], B = d[i * 4 + 2], y = 0.299 * R + 0.587 * G + 0.114 * B; Y[i] = y; U[i] = (B - y) * 0.564; V[i] = (R - y) * 0.713; }
  const sy = level(Y, w, h, mask), sc = Math.max(level(U, w, h, mask), level(V, w, h, mask)), ky = Math.min(1, Math.max(0, (sy - 2.2) / 2.5)), kc = Math.min(1, Math.max(0, (sc - 1.1) / 1.2));
  if (!ky && !kc) return false;
  // 점의 세기보다 훨씬 큰 변화만 윤곽으로 본다. 두 번에 나눠 굵은 점과 잔점을 차례로 줄인다
  const e = Math.max(9, sy * sy * 6), r = Math.max(3, Math.round(Math.min(w, h) * 0.0032)), g = guided(Y, Y, w, h, r, e);
  if (kc) { // 색은 넓게 고르게 해도 흐려 보이지 않는다. 밝기의 윤곽을 따라가게 해 색이 번지지 않는다
    const u = guided(g, U, w, h, r * 3, e), v = guided(g, V, w, h, r * 3, e);
    for (let i = 0; i < n; i++) { U[i] += (u[i] - U[i]) * kc; V[i] += (v[i] - V[i]) * kc; }
  }
  if (ky) { const y = guided(g, Y, w, h, r, e * 0.5); for (let i = 0; i < n; i++) Y[i] += (y[i] - Y[i]) * ky * 0.88; }
  for (let i = 0; i < n; i++) { d[i * 4] = Y[i] + 1.403 * V[i]; d[i * 4 + 1] = Y[i] - 0.344 * U[i] - 0.714 * V[i]; d[i * 4 + 2] = Y[i] + 1.773 * U[i]; }
  return true;
}

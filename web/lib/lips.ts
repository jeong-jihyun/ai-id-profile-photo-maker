/** 입술 색. 모양과 크기는 그대로 두고 색만 입힌다. 사용자가 고를 때만 쓴다 */
import type { Pt } from "./ai.ts";
import { blur } from "./retouch.ts";

export type Lip = { c: string; /** 진하기 0~100 */ v: number };
export const LIP_V = 75;
export const LIPS: { name: string; c: string }[] = [{ name: "누드", c: "#b27062" }, { name: "로즈", c: "#bc5262" }, { name: "코랄", c: "#d66252" }, { name: "레드", c: "#b0222e" }, { name: "말린 장미", c: "#944a50" }];
const OUT = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146], IN = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
const cl = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0);
type Area = { x: number; y: number; w: number; h: number };

/** 점이 다각형 안이면 1. 4×4로 나눠 재어 가장자리를 부드럽게 한다 */
function fill(p: Pt[], a: Area) {
  const o = new Float32Array(a.w * a.h);
  for (let y = 0; y < a.h; y++) for (let s = 0; s < 4; s++) {
    const Y = a.y + y + (s + 0.5) / 4, xs: number[] = [];
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i].y > Y !== p[j].y > Y) xs.push(p[i].x + ((Y - p[i].y) / (p[j].y - p[i].y)) * (p[j].x - p[i].x));
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.floor(xs[k] - a.x)); x < Math.min(a.w, xs[k + 1] - a.x); x++) o[y * a.w + x] += Math.max(0, Math.min(1, xs[k + 1] - a.x - x) - Math.max(0, xs[k] - a.x - x)) / 4;
  }
  return o;
}
/** 입술 자리(0~1). 얼굴점으로 자리를 잡고, 실제 붉은 곳에 맞춰 가장자리를 다듬는다. 벌린 입 안쪽(치아)은 뺀다 */
export function lipMask(d: Uint8ClampedArray, w: number, h: number, lm: Pt[]): { a: Area; m: Float32Array } | null {
  const fw = Math.abs(lm[454].x - lm[234].x), o = OUT.map((i) => lm[i]), n = IN.map((i) => lm[i]), pad = fw * 0.09;
  const x = Math.max(0, Math.floor(Math.min(...o.map((p) => p.x)) - pad)), y = Math.max(0, Math.floor(Math.min(...o.map((p) => p.y)) - pad)), x1 = Math.min(w, Math.ceil(Math.max(...o.map((p) => p.x)) + pad)), y1 = Math.min(h, Math.ceil(Math.max(...o.map((p) => p.y)) + pad));
  if (x1 - x < 6 || y1 - y < 6) return null;
  const a = { x, y, w: x1 - x, h: y1 - y }, cx = o.reduce((s, p) => s + p.x, 0) / o.length, cy = o.reduce((s, p) => s + p.y, 0) / o.length;
  const far = (k: number) => o.map((p) => { const r = Math.hypot(p.x - cx, p.y - cy) || 1; return { x: p.x + ((p.x - cx) / r) * k, y: p.y + ((p.y - cy) / r) * k }; });
  const base = fill(o, a), wide = fill(far(fw * 0.014), a), tight = fill(far(-fw * 0.022), a), ring = fill(far(fw * 0.06), a), N = a.w * a.h, red = new Float32Array(N);
  for (let q = 0; q < N; q++) { const i = ((y + ((q / a.w) | 0)) * w + x + (q % a.w)) * 4; red[q] = ((d[i] - d[i + 1]) * 100) / Math.max(40, 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]); }
  const R = blur(red, a.w, a.h, Math.max(0.8, fw * 0.004)); let s1 = 0, n1 = 0, s2 = 0, n2 = 0;
  for (let q = 0; q < N; q++) { if (tight[q] > 0.9) { s1 += R[q]; n1++; } else if (ring[q] > 0.9 && wide[q] < 0.05) { s2 += R[q]; n2++; } }
  const skin = n2 ? s2 / n2 : 0, gap = n1 ? s1 / n1 - skin : 0, sure = cl((gap - 4) / 6), m = new Float32Array(N); // 입술과 피부색이 비슷하면 얼굴점만 믿는다
  for (let q = 0; q < N; q++) m[q] = base[q] * (1 - sure) + sure * Math.max(tight[q], wide[q] * cl((R[q] - skin - gap * 0.2) / (gap * 0.35 || 1)));
  if (Math.abs(lm[14].y - lm[13].y) > fw * 0.018) { const hole = fill(n, a); for (let q = 0; q < N; q++) m[q] *= 1 - hole[q]; }
  return { a, m: blur(m, a.w, a.h, Math.max(0.7, fw * 0.0045)) };
}

const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), gam = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116), g = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
const lab = (r: number, G: number, b: number) => { r = lin(r); G = lin(G); b = lin(b); const X = f((0.4124 * r + 0.3576 * G + 0.1805 * b) / 0.9505), Y = f(0.2126 * r + 0.7152 * G + 0.0722 * b), Z = f((0.0193 * r + 0.1192 * G + 0.9505 * b) / 1.089); return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)]; };
const rgb = (L: number, A: number, B: number) => { const y = (L + 16) / 116, X = 0.9505 * g(y + A / 500), Y = g(y), Z = 1.089 * g(y - B / 200); return [gam(3.2406 * X - 1.5372 * Y - 0.4986 * Z), gam(-0.9689 * X + 1.8758 * Y + 0.0415 * Z), gam(0.0557 * X - 0.204 * Y + 1.057 * Z)]; };
/** d의 입술 자리(m, 0~255)에 색을 입힌다. 주름과 윤기는 살린다 */
export function paintLips(d: Uint8ClampedArray, m: Uint8ClampedArray, lip: Lip) {
  const t = lab(...([1, 3, 5].map((i) => parseInt(lip.c.slice(i, i + 2), 16)) as [number, number, number])), px: number[] = [], P: number[][] = [], avg = [0, 0, 0]; let sum = 0;
  for (let i = 0; i < d.length; i += 4) { const w = m[i + 3] / 255; if (w < 0.01) continue; const v = lab(d[i], d[i + 1], d[i + 2]); px.push(i); P.push(v); const u = w > 0.85 ? w : w * 1e-3; sum += u; for (let k = 0; k < 3; k++) avg[k] += v[k] * u; } // 평균은 입술 안쪽에서만 잰다. 가장자리에는 피부색이 섞여 있다
  if (!sum) return;
  px.forEach((i, j) => {
    const v = P[j], w = (m[i + 3] / 255) * (lip.v / 100), q = v.map((x, k) => x + (t[k] + (x - avg[k] / sum) * (k ? 0.4 : 0.95) - x) * w), c = rgb(q[0], q[1], q[2]);
    for (let k = 0; k < 3; k++) d[i + k] = c[k];
  });
}

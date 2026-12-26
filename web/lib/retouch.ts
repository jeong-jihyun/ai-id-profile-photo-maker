/** 피부 보정. 얼굴형·눈·입은 건드리지 않고 피부 픽셀의 색만 고친다. 브라우저 없이도 시험할 수 있게 배열만 다룬다. */
import type { Pt } from "./ai.ts";

export type Spot = { kind: "spot" | "scar" | "mole"; x: number; y: number; r: number; keep: boolean; mine?: boolean; px?: number[] };
export type Img = { data: Uint8ClampedArray; w: number; h: number };
export type FaceMap = { x0: number; y0: number; w: number; h: number; skin: Uint8Array; fw: number; lum: number; eye: number };

export const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const EYES = [[33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], [362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382]];
const LOWER = [[33, 7, 163, 144, 145, 153, 154, 155, 133], [362, 382, 381, 380, 374, 373, 390, 249, 263]];
const BROWS = [[70, 63, 105, 66, 107, 55, 65, 52, 53, 46], [300, 293, 334, 296, 336, 285, 295, 282, 283, 276]];
const LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const NOSE = [48, 64, 98, 97, 2, 326, 327, 294, 278, 4];

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const luma = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

function inPoly(x: number, y: number, p: Pt[]) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i].y > y !== p[j].y > y && x < ((p[j].x - p[i].x) * (y - p[i].y)) / (p[j].y - p[i].y) + p[i].x) c = !c;
  return c;
}
/** 다각형을 중심에서 m 픽셀만큼 부풀린다 */
function grow(p: Pt[], m: number): Pt[] {
  const cx = p.reduce((s, q) => s + q.x, 0) / p.length, cy = p.reduce((s, q) => s + q.y, 0) / p.length;
  return p.map((q) => { const d = Math.hypot(q.x - cx, q.y - cy) || 1; return { x: q.x + ((q.x - cx) / d) * m, y: q.y + ((q.y - cy) / d) * m }; });
}

/** 상자 흐림을 세 번 겹쳐 가우시안과 비슷하게 만든다 */
export function blur(a: Float32Array, w: number, h: number, sigma: number): Float32Array<ArrayBuffer> {
  const r = Math.max(1, Math.round(sigma * 0.98));
  let s = new Float32Array(a), t = new Float32Array(a.length);
  const pass = (n: number, m: number, sn: number, sm: number) => {
    for (let j = 0; j < m; j++) {
      let sum = 0; const o = j * sm, at = (i: number) => o + clamp(i, 0, n - 1) * sn;
      for (let i = -r; i <= r; i++) sum += s[at(i)];
      for (let i = 0; i < n; i++) { t[o + i * sn] = sum / (2 * r + 1); sum += s[at(i + r + 1)] - s[at(i - r)]; }
    }
    [s, t] = [t, s];
  };
  for (let k = 0; k < 3; k++) { pass(w, h, 1, w); pass(h, w, w, 1); }
  return s;
}

/** 얼굴 안에서 순수한 피부(눈·눈썹·콧구멍·입·머리카락 제외)만 고른다 */
export function mapFace(im: Img, lm: Pt[]): FaceMap {
  const fw = Math.hypot(lm[234].x - lm[454].x, lm[234].y - lm[454].y);
  // 얼굴 점은 이마 중간까지만 있어, 위쪽 점을 머리선까지 올린다(머리카락은 아래에서 밝기로 뺀다)
  const brow = Math.min(...BROWS.flat().map((i) => lm[i].y)), oval = grow(OVAL.map((i) => (lm[i].y < brow ? { x: lm[i].x, y: lm[i].y - ((brow - lm[i].y) / Math.max(1, brow - lm[10].y)) * fw * 0.24 } : lm[i])), -fw * 0.025);
  const x0 = clamp(Math.floor(Math.min(...oval.map((p) => p.x)) - fw * 0.05), 0, im.w - 2), y0 = clamp(Math.floor(Math.min(...oval.map((p) => p.y)) - fw * 0.05), 0, im.h - 2);
  const w = clamp(Math.ceil(Math.max(...oval.map((p) => p.x)) + fw * 0.05), x0 + 1, im.w) - x0, h = clamp(Math.ceil(Math.max(...oval.map((p) => p.y)) + fw * 0.05), y0 + 1, im.h) - y0;
  const cut = [...EYES.map((e) => grow(e.map((i) => lm[i]), fw * 0.028)), ...BROWS.map((b) => grow(b.map((i) => lm[i]), fw * 0.022)), grow(LIPS.map((i) => lm[i]), fw * 0.022), grow(NOSE.slice(1, 8).map((i) => lm[i]), fw * 0.014)];
  const skin = new Uint8Array(w * h), L = new Float32Array(w * h), list: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; L[i] = luma(im.data, ((y + y0) * im.w + x + x0) * 4);
    if (inPoly(x + x0, y + y0, oval) && !cut.some((c) => inPoly(x + x0, y + y0, c))) { skin[i] = 1; if (i % 7 === 0) list.push(L[i]); }
  }
  list.sort((a, b) => a - b);
  const lum = list[Math.floor(list.length * 0.55)] ?? 160, soft = blur(L, w, h, Math.max(1, fw * 0.012));
  for (let i = 0; i < skin.length; i++) if (soft[i] < lum * 0.74) skin[i] = 0;
  return { x0, y0, w, h, skin, fw, lum, eye: Math.max(lm[145].y, lm[374].y) };
}

/** 주변보다 어둡거나 붉은 작은 점을 찾는다 */
export function findSpots(im: Img, f: FaceMap): Spot[] {
  const { x0, y0, w, h, skin, fw } = f, n = w * h, L = new Float32Array(n), C = new Float32Array(n), S = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, p = ((y + y0) * im.w + x + x0) * 4; L[i] = luma(im.data, p); C[i] = im.data[p] - im.data[p + 1]; S[i] = skin[i]; }
  const fine = Math.max(0.8, fw * 0.0035), wide = fw * 0.03;
  // 피부가 아닌 곳(머리카락·눈)이 평균을 흐리지 않도록 피부만으로 넓은 평균을 낸다
  const W = blur(S, w, h, wide), avg = (a: Float32Array) => { const m = new Float32Array(n); for (let i = 0; i < n; i++) m[i] = a[i] * S[i]; const b = blur(m, w, h, wide); for (let i = 0; i < n; i++) b[i] = W[i] > 0.05 ? b[i] / W[i] : a[i]; return b; };
  const Lw = avg(L), Cw = avg(C), Lf = blur(L, w, h, fine), Cf = blur(C, w, h, fine), near = blur(S, w, h, fw * 0.01), deep = blur(S, w, h, fw * 0.02);
  const D = new Float32Array(n), dev: number[] = [];
  for (let i = 0; i < n; i++) { if (near[i] < 0.93) continue; D[i] = Math.max(0, Lw[i] - Lf[i]) + 0.9 * Math.max(0, Cf[i] - Cw[i]); if (i % 5 === 0) dev.push(D[i]); }
  dev.sort((a, b) => a - b);
  const base = dev[Math.floor(dev.length * 0.8)] ?? 3, hi = Math.max(8, base * 3), lo = hi * 0.5;
  const seen = new Uint8Array(n), out: Spot[] = [];
  for (let s = 0; s < n; s++) {
    if (seen[s] || D[s] < hi) continue;
    const q = [s], all: number[] = []; seen[s] = 1;
    while (q.length) { const p = q.pop()!; all.push(p); for (const m of [p - 1, p + 1, p - w, p + w]) if (m >= 0 && m < n && !seen[m] && D[m] >= lo) { seen[m] = 1; q.push(m); } }
    // 둘레의 옅은 그늘을 떼고 진한 속만 남겨야 흉터처럼 가는 모양이 드러난다
    const pk = all.reduce((m, p) => Math.max(m, D[p]), 0), px = all.filter((p) => D[p] >= pk * 0.42);
    let sx = 0, sy = 0, dl = 0, dc = 0;
    for (const p of px) { sx += p % w; sy += (p / w) | 0; dl = Math.max(dl, Lw[p] - Lf[p]); dc = Math.max(dc, Cf[p] - Cw[p]); }
    const cx = sx / px.length, cy = sy / px.length; let xx = 0, yy = 0, xy = 0;
    for (const p of px) { const a = (p % w) - cx, b = ((p / w) | 0) - cy; xx += a * a; yy += b * b; xy += a * b; }
    const t = (xx + yy) / px.length, d = Math.sqrt(((xx - yy) / px.length) ** 2 + 4 * (xy / px.length) ** 2), a1 = 2 * Math.sqrt((t + d) / 2), a2 = 2 * Math.sqrt(Math.max(0.1, (t - d) / 2)), long = a1 / a2;
    if (a1 < fw * 0.0042 || a1 > fw * (long > 2 ? 0.12 : 0.045) || a2 > fw * (long > 2 ? 0.02 : 0.026)) continue; // 너무 작거나(모공) 너무 큰(그늘) 것은 제외
    const inner = deep[Math.round(cy) * w + Math.round(cx)], up = cy + y0 < f.eye;
    if (long > 2 && (up || inner < 0.97)) continue; // 이마·관자놀이의 긴 것은 머리카락, 가장자리의 긴 것은 주름
    if (inner < (up ? 0.97 : 0.9) && a1 > fw * 0.012) continue; // 눈가·콧방울 옆 그늘
    const kind = long > 2 ? "scar" : dl > 20 && dc < dl * 0.75 && Math.sqrt(all.length / Math.PI) < fw * 0.019 ? "mole" : "spot";
    out.push({ kind, x: cx + x0, y: cy + y0, r: Math.max(a1, fw * 0.008) + fw * 0.004, keep: kind === "mole", px: kind === "scar" ? px.map((p) => ((((p / w) | 0) + y0) * im.w) + (p % w) + x0) : undefined });
  }
  return out.sort((a, b) => b.r - a.r).slice(0, 60);
}

/** 고른 자리를 주변 피부색으로 메우고, 옆 피부의 결을 옮겨 심는다 */
export function heal(im: Img, spots: Spot[], fw: number, f?: FaceMap) {
  const isSkin = (X: number, Y: number) => { if (!f) return true; const x = X - f.x0, y = Y - f.y0; return x < 0 || y < 0 || x >= f.w || y >= f.h || !!f.skin[y * f.w + x]; };
  const d = im.data, src = new Uint8ClampedArray(d);
  for (const s of spots) {
    const m = Math.ceil(s.r * 3 + fw * 0.02), x0 = Math.max(0, Math.floor(s.x) - m), y0 = Math.max(0, Math.floor(s.y) - m), w = Math.min(im.w, Math.floor(s.x) + m) - x0, h = Math.min(im.h, Math.floor(s.y) + m) - y0;
    if (w < 3 || h < 3) continue;
    const n = w * h, M = new Float32Array(n);
    if (s.px) { for (const p of s.px) { const x = (p % im.w) - x0, y = ((p / im.w) | 0) - y0; if (x >= 0 && y >= 0 && x < w && y < h) M[y * w + x] = 1; } }
    else for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x + x0 - s.x, y + y0 - s.y) <= s.r) M[y * w + x] = 1;
    const soft = blur(M, w, h, Math.max(1, fw * 0.004)), A = new Float32Array(n);
    for (let i = 0; i < n; i++) A[i] = clamp(soft[i] * (s.px ? 5 : 1.9), 0, 1);
    // 메울 색은 이 자리와 다른 잡티, 그리고 훨씬 어두운 곳(머리카락)을 빼고 평균한다
    const lum: number[] = []; for (let i = 0; i < n; i++) if (A[i] < 0.02) lum.push(luma(src, ((((i / w) | 0) + y0) * im.w + (i % w) + x0) * 4));
    lum.sort((a, b) => a - b); const mid = lum[Math.floor(lum.length * 0.6)] ?? 128;
    const K = new Float32Array(n);
    for (let i = 0; i < n; i++) { const X = (i % w) + x0, Y = ((i / w) | 0) + y0, l = luma(src, (Y * im.w + X) * 4); K[i] = A[i] < 0.02 && isSkin(X, Y) && l > mid * 0.82 && l < mid * 1.2 && !spots.some((o) => o !== s && Math.hypot(X - o.x, Y - o.y) < o.r) ? 1 : 0; }
    const sg = Math.max(2, s.r * 0.9), Kb = blur(K, w, h, sg);
    // 결을 가져올 옆자리
    const ang = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => (k * Math.PI) / 4), R = s.r * 2.2 + 2;
    let off: [number, number] | null = null;
    for (const a of ang) { const ox = Math.round(Math.cos(a) * R), oy = Math.round(Math.sin(a) * R), i = (Math.round(s.y) - y0 + oy) * w + Math.round(s.x) - x0 + ox; if (K[i] && Kb[i] > 0.6) { off = [ox, oy]; break; } }
    for (let c = 0; c < 3; c++) {
      const I = new Float32Array(n), G = new Float32Array(n);
      for (let i = 0; i < n; i++) { I[i] = src[((((i / w) | 0) + y0) * im.w + (i % w) + x0) * 4 + c]; G[i] = I[i] * K[i]; }
      const Gb = blur(G, w, h, sg), Lo = blur(I, w, h, Math.max(1, fw * 0.008));
      for (let i = 0; i < n; i++) {
        if (A[i] <= 0 || Kb[i] < 0.002) continue;
        const x = i % w, y = (i / w) | 0; let v = Gb[i] / Kb[i];
        if (off) { const j = clamp(y + off[1], 0, h - 1) * w + clamp(x + off[0], 0, w - 1); v += clamp(I[j] - Lo[j], -7, 7); }
        const p = ((y + y0) * im.w + x + x0) * 4 + c; d[p] = d[p] * (1 - A[i]) + v * A[i];
      }
    }
  }
}

/** 눈 밑을 바로 아래 볼 색에 가깝게 밝힌다. v: 0~1 */
export function underEyes(im: Img, lm: Pt[], fw: number, v: number) {
  if (v <= 0) return;
  for (const ids of LOWER) {
    const lid = ids.map((i) => lm[i]).sort((a, b) => a.x - b.x), xa = lid[0].x - fw * 0.01, xb = lid[lid.length - 1].x + fw * 0.01, H = fw * 0.13;
    const lidY = (x: number) => { let i = 0; while (i < lid.length - 2 && lid[i + 1].x < x) i++; const a = lid[i], b = lid[i + 1], t = clamp((x - a.x) / (b.x - a.x || 1), 0, 1); return a.y + (b.y - a.y) * t; };
    const x0 = Math.max(0, Math.floor(xa)), w = Math.min(im.w, Math.ceil(xb)) - x0, top = Math.min(...lid.map((p) => p.y)), y0 = Math.max(0, Math.floor(top)), h = Math.min(im.h, Math.ceil(Math.max(...lid.map((p) => p.y)) + H * 1.9)) - y0;
    if (w < 4 || h < 4) continue;
    const n = w * h, lo = [0, 1, 2].map((c) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = im.data[((((i / w) | 0) + y0) * im.w + (i % w) + x0) * 4 + c]; return blur(a, w, h, Math.max(1, fw * 0.012)); });
    const ref = [0, 0, 0]; let k = 0;
    for (let i = 0; i < n; i++) { const x = (i % w) + x0, t = (((i / w) | 0) + y0 - lidY(x)) / H; if (t > 1.15 && t < 1.7) { for (let c = 0; c < 3; c++) ref[c] += lo[c][i]; k++; } }
    if (!k) continue;
    const rl = (0.299 * ref[0] + 0.587 * ref[1] + 0.114 * ref[2]) / k;
    for (let i = 0; i < n; i++) {
      const x = (i % w) + x0, y = ((i / w) | 0) + y0, t = (y - lidY(x)) / H, u = (x - xa) / (xb - xa);
      if (t < 0.04 || t > 1.15 || u < 0 || u > 1) continue;
      const a = v * clamp((t - 0.04) / 0.2, 0, 1) * clamp((1.15 - t) / 0.5, 0, 1) * clamp(Math.min(u, 1 - u) / 0.16, 0, 1);
      const l = 0.299 * lo[0][i] + 0.587 * lo[1][i] + 0.114 * lo[2][i];
      if (l < rl * 0.6) continue; // 속눈썹
      const p = (y * im.w + x) * 4;
      for (let c = 0; c < 3; c++) im.data[p + c] += clamp(ref[c] / k - lo[c][i], l < rl ? -6 : 0, 45) * a * 0.9;
    }
  }
}

/** 잘라 낸 가장자리에 묻은 옛 배경색을 덜어 낸다. 반투명한 곳일수록 안쪽 사람 색(머리카락·피부)으로 바꿔
 *  밝은 벽 앞에서 찍은 사진의 하얀 테두리를 없앤다 */
export function cleanEdges(im: Img, a: Uint8ClampedArray) {
  const n = im.w * im.h, F = new Float32Array(n), sg = Math.max(2, im.w * 0.0045), wide = sg * 3.5;
  for (let i = 0; i < n; i++) F[i] = a[i] > 246 ? 1 : 0;
  const f1 = blur(F, im.w, im.h, sg), f2 = blur(F, im.w, im.h, wide);
  for (let c = 0; c < 3; c++) {
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = F[i] * im.data[i * 4 + c];
    const c1 = blur(v, im.w, im.h, sg), c2 = blur(v, im.w, im.h, wide);
    for (let i = 0; i < n; i++) {
      if (a[i] > 252 || a[i] < 2) continue;
      const e = f1[i] > 0.03 ? c1[i] / f1[i] : f2[i] > 0.002 ? c2[i] / f2[i] : -1;
      if (e < 0) continue;
      const u = clamp((a[i] / 255 - 0.75) / 0.24, 0, 1);
      im.data[i * 4 + c] = im.data[i * 4 + c] * u + e * (1 - u);
    }
  }
}

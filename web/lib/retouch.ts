/** 피부 보정. 얼굴형·눈·입은 건드리지 않고 피부 픽셀의 색만 고친다. 브라우저 없이도 시험할 수 있게 배열만 다룬다. */
import type { Pt } from "./ai.ts";

export type Spot = { kind: "spot" | "scar" | "mole"; x: number; y: number; r: number; keep: boolean; mine?: boolean; px?: number[] };
export type Img = { data: Uint8ClampedArray; w: number; h: number };
export type FaceMap = { x0: number; y0: number; w: number; h: number; skin: Uint8Array; /** 얼굴 안쪽(눈·눈썹·입·콧구멍 제외). 그늘과 수염 자리도 들어간다 */ area: Uint8Array; fw: number; lum: number; eye: number; /** 양쪽 입꼬리 */ corners?: Pt[] };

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
  const area = new Uint8Array(skin);
  for (let i = 0; i < skin.length; i++) if (soft[i] < lum * 0.74) skin[i] = 0;
  return { x0, y0, w, h, skin, area, fw, lum, eye: Math.max(lm[145].y, lm[374].y), corners: [lm[61], lm[291]] };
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
    // 입꼬리 옆의 그늘과 팔자·입가 주름은 흉터가 아니다
    if (f.corners?.some((c) => { const q = Math.hypot(cx + x0 - c.x, cy + y0 - c.y); return q < fw * 0.085 || (long > 2 && q < fw * 0.16); })) continue;
    const kind = long > 2 ? "scar" : dl > 20 && dc < dl * 0.75 && Math.sqrt(all.length / Math.PI) < fw * 0.019 ? "mole" : "spot";
    out.push({ kind, x: cx + x0, y: cy + y0, r: Math.max(a1, fw * 0.008) + fw * 0.004, keep: kind === "mole", px: kind === "scar" ? px.map((p) => ((((p / w) | 0) + y0) * im.w) + (p % w) + x0) : undefined });
  }
  return out.sort((a, b) => b.r - a.r).slice(0, 60);
}

/** 고른 자리를 둘레 색에서 이어 칠한다. 둘레의 밝은 쪽은 밝게, 그늘진 쪽은 어둡게 이어져 턱선·콧방울 옆에도 얼룩이 남지 않는다 */
function patch(d: Uint8ClampedArray, src: Uint8ClampedArray, W: number, x0: number, y0: number, w: number, h: number, s: Spot, spots: Spot[], fw: number, isSkin: (x: number, y: number) => boolean) {
  const n = w * h, U = new Uint8Array(n), edge = Math.max(1.5, fw * 0.006), at = (i: number) => (((i / w) | 0) + y0) * W + (i % w) + x0, D = new Float32Array(n);
  const lum: number[] = []; for (let i = 0; i < n; i += 3) lum.push(luma(src, at(i) * 4));
  lum.sort((a, b) => a - b); const mid = lum[Math.floor(lum.length * 0.6)] ?? 128;
  // U: 0 믿을 수 있는 피부, 1 채울 자리(다른 잡티 포함), 2 머리카락·눈썹처럼 색을 가져오면 안 되는 곳
  for (let i = 0; i < n; i++) {
    const X = (i % w) + x0, Y = ((i / w) | 0) + y0; 
    // 흉터는 동그라미가 아니라 그 모양대로 고친다
    if (s.px) { let q = Infinity; for (const p of s.px) q = Math.min(q, Math.hypot((p % W) - X, ((p / W) | 0) - Y)); D[i] = s.r + q - fw * 0.006; } else D[i] = Math.hypot(X - s.x, Y - s.y);
    if (D[i] <= s.r + edge || spots.some((o) => o !== s && !o.px && Math.hypot(X - o.x, Y - o.y) <= o.r)) U[i] = 1;
    else if (!isSkin(X, Y) && luma(src, at(i) * 4) < mid * 0.55) U[i] = 2;
  }
  const list: number[] = []; for (let i = 0; i < n; i++) if (U[i] === 1 && D[i] <= s.r * 2 + edge * 3) list.push(i);
  // 결: 밝기가 비슷한 옆자리에서 잔무늬만 옮긴다
  // 안경테·머리카락이 지나는 자리의 무늬를 옮기면 줄이 생기므로, 여덟 방향 가운데 가장 잔잔한 곳만 쓴다
  const R = Math.ceil((s.r + edge) * 2.1), c0 = Math.round(s.y - y0) * w + Math.round(s.x - x0), Lu = new Float32Array(n); let off = 0, calm = 6;
  for (let i = 0; i < n; i++) Lu[i] = luma(src, at(i) * 4);
  const Ls = blur(Lu, w, h, Math.max(1, fw * 0.005)), q = Math.ceil(s.r + edge);
  for (let k = 0; k < 8; k++) {
    const x = Math.round(s.x - x0 + Math.cos((k * Math.PI) / 4) * R), y = Math.round(s.y - y0 + Math.sin((k * Math.PI) / 4) * R);
    if (x < q || y < q || x >= w - q || y >= h - q) continue;
    let top = 0; for (let b = -q; b <= q && top < calm; b++) for (let a = -q; a <= q; a++) { const i = (y + b) * w + x + a; top = Math.max(top, U[i] ? 99 : Math.abs(Lu[i] - Ls[i])); }
    if (top < calm) { calm = top; off = y * w + x - c0; }
  }
  for (let c = 0; c < 3; c++) {
    const I = new Float32Array(n); for (let i = 0; i < n; i++) I[i] = src[at(i) * 4 + c];
    const Lo = blur(I, w, h, Math.max(1, fw * 0.005)), V = new Float32Array(n);
    let sum = 0, cnt = 0; for (let i = 0; i < n; i++) if (!U[i]) { V[i] = Lo[i]; if (D[i] < s.r * 2 + edge * 2) { sum += Lo[i]; cnt++; } }
    if (cnt < 6) return;
    for (const i of list) V[i] = sum / cnt;
    for (let t = 0; t < 400; t++) {
      let far = 0;
      for (const i of list) {
        const x = i % w, y = (i / w) | 0; let a = 0, k = 0;
        if (x > 0 && U[i - 1] < 2) { a += U[i - 1] && D[i - 1] > s.r * 2 + edge * 3 ? V[i] : V[i - 1]; k++; }
        if (x < w - 1 && U[i + 1] < 2) { a += U[i + 1] && D[i + 1] > s.r * 2 + edge * 3 ? V[i] : V[i + 1]; k++; }
        if (y > 0 && U[i - w] < 2) { a += U[i - w] && D[i - w] > s.r * 2 + edge * 3 ? V[i] : V[i - w]; k++; }
        if (y < h - 1 && U[i + w] < 2) { a += U[i + w] && D[i + w] > s.r * 2 + edge * 3 ? V[i] : V[i + w]; k++; }
        if (!k) continue; const v = V[i] + (a / k - V[i]) * 1.7; far = Math.max(far, Math.abs(v - V[i])); V[i] = v;
      }
      if (far < 0.08) break;
    }
    for (const i of list) {
      const a = clamp((s.r + edge - D[i]) / edge, 0, 1); if (!a) continue;
      const j = i + off, g = off && j >= 0 && j < n ? clamp(I[j] - Lo[j], -5, 5) : 0, p = at(i) * 4 + c;
      d[p] = d[p] * (1 - a) + (V[i] + g) * a;
    }
  }
}

/** 손가락으로 누른 곳 가까이에 있는 진짜 잡티를 찾아 자리와 크기를 맞춘다. 피부가 아니면 null */
export function snapSpot(im: Img, x: number, y: number, f: FaceMap): Spot | null {
  const R = Math.ceil(f.fw * 0.07), x0 = clamp(Math.floor(x) - R, 0, im.w - 1), y0 = clamp(Math.floor(y) - R, 0, im.h - 1), w = Math.min(im.w, Math.floor(x) + R) - x0, h = Math.min(im.h, Math.floor(y) + R) - y0;
  if (w < 5 || h < 5) return null;
  const n = w * h, L = new Float32Array(n), C = new Float32Array(n), near = f.fw * 0.032; let warm = 0, lum = 0, k = 0;
  for (let i = 0; i < n; i++) {
    const p = ((((i / w) | 0) + y0) * im.w + (i % w) + x0) * 4; L[i] = luma(im.data, p); C[i] = im.data[p] - im.data[p + 1];
    if (Math.hypot((i % w) + x0 - x, ((i / w) | 0) + y0 - y) < near) { warm += im.data[p] - im.data[p + 2]; lum += L[i]; k++; }
  }
  if (!k || lum / k < f.lum * 0.4 || warm / k < 6) return null; // 머리카락·옷·배경
  const mine: Spot = { kind: "spot", x, y, r: f.fw * 0.011, keep: false, mine: true };
  const fine = Math.max(0.8, f.fw * 0.0035), Lf = blur(L, w, h, fine), Cf = blur(C, w, h, fine), Lw = blur(L, w, h, f.fw * 0.02), Cw = blur(C, w, h, f.fw * 0.02), D = new Float32Array(n);
  let top = -1, best = 0;
  for (let i = 0; i < n; i++) {
    D[i] = Math.max(0, Lw[i] - Lf[i]) + 0.9 * Math.max(0, Cf[i] - Cw[i]);
    const q = Math.hypot((i % w) + x0 - x, ((i / w) | 0) + y0 - y), v = q < near ? D[i] * (1 - 0.6 * (q / near)) : 0; if (v > best) { best = v; top = i; }
  }
  if (top < 0 || D[top] < 3) return mine;
  const seen = new Uint8Array(n), q = [top], all: number[] = []; seen[top] = 1;
  while (q.length) { const p = q.pop()!; all.push(p); for (const m of [p - 1, p + 1, p - w, p + w]) if (m >= 0 && m < n && !seen[m] && D[m] > D[top] * 0.45) { seen[m] = 1; q.push(m); } }
  const cx = all.reduce((t, p) => t + (p % w), 0) / all.length, cy = all.reduce((t, p) => t + ((p / w) | 0), 0) / all.length, r = Math.max(...all.map((p) => Math.hypot((p % w) - cx, ((p / w) | 0) - cy)));
  // 길쭉하거나 큰 것은 잡티가 아니라 그늘·주름이므로 누른 자리만 작게 고친다
  if (r > f.fw * 0.026 || all.length < r * r * 1.1) return mine;
  return { ...mine, x: cx + x0, y: cy + y0, r: clamp(r + f.fw * 0.003, f.fw * 0.008, f.fw * 0.026) };
}

/** 고른 자리를 주변 피부색으로 메우고, 옆 피부의 결을 옮겨 심는다 */
export function heal(im: Img, spots: Spot[], fw: number, f?: FaceMap) {
  const isSkin = (X: number, Y: number) => { if (!f) return true; const x = X - f.x0, y = Y - f.y0; return x < 0 || y < 0 || x >= f.w || y >= f.h || !!f.skin[y * f.w + x]; };
  const d = im.data, src = new Uint8ClampedArray(d);
  for (const s of spots) {
    const m = Math.ceil(s.r * 3 + fw * 0.02), x0 = Math.max(0, Math.floor(s.x) - m), y0 = Math.max(0, Math.floor(s.y) - m), w = Math.min(im.w, Math.floor(s.x) + m) - x0, h = Math.min(im.h, Math.floor(s.y) + m) - y0;
    if (w < 3 || h < 3) continue;
    patch(d, src, im.w, x0, y0, w, h, s, spots, fw, isSkin);
  }
}

/** 사람 피부색은 밝기가 달라도 색의 방향이 거의 같다(영상에서 쓰는 피부색 기준선). 그 방향과 진하기의 한도 */
const TONE = { angle: (125 * Math.PI) / 180, max: 0.2 };

/** 피부톤 맞추기: 얼굴과 목의 누렇거나 붉은 얼룩을 그 사람의 평균 피부색으로 고르고, 조명 때문에 치우친 색을 되돌린다.
 *  넓은 색 차이만 고치므로 결·이목구비·얼굴 윤곽은 그대로다. mask: 사람 영역(0~255) */
export function evenSkin(im: Img, mask: Uint8ClampedArray, f: FaceMap) {
  const k = Math.min(1, 560 / Math.max(im.w, im.h)), w = Math.max(2, Math.round(im.w * k)), h = Math.max(2, Math.round(im.h * k)), n = w * h, fw = f.fw * k, d = im.data;
  const Y = new Float32Array(n), U = new Float32Array(n), V = new Float32Array(n), M = new Float32Array(n), F = new Float32Array(n), st = Math.max(1, Math.floor(1 / k / 2));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X0 = Math.floor(x / k), Y0 = Math.floor(y / k), i = y * w + x; let a = 0, b = 0, c = 0, m = 0, q = 0, t = 0;
    for (let yy = Y0; yy < Math.min(im.h, Y0 + 1 / k); yy += st) for (let xx = X0; xx < Math.min(im.w, X0 + 1 / k); xx += st) {
      const p = yy * im.w + xx, R = d[p * 4], G = d[p * 4 + 1], B = d[p * 4 + 2]; a += R; b += G; c += B; m += mask[p]; t++;
      const fx = xx - f.x0, fy = yy - f.y0; if (fx >= 0 && fy >= 0 && fx < f.w && fy < f.h) q += f.area[fy * f.w + fx];
    }
    a /= t; b /= t; c /= t; const l = 0.299 * a + 0.587 * b + 0.114 * c;
    Y[i] = l; U[i] = (c - l) * 0.564; V[i] = (a - l) * 0.713; M[i] = m / t / 255; F[i] = q / t;
  }
  // 이 사람의 평균 피부색
  const pick: number[] = []; for (let i = 0; i < n; i++) if (F[i] > 0.9 && Y[i] > f.lum * 0.7) pick.push(i);
  if (pick.length < 50) return;
  const med = (a: Float32Array) => { const s = pick.map((i) => a[i]).sort((p, q) => p - q); return s[s.length >> 1]; };
  const mu = med(U), mv = med(V), my = med(Y), rad = Math.hypot(mu, mv), ang = Math.atan2(mv, mu);
  const turn = clamp((TONE.angle - ang) * 0.65, -0.35, 0.35), big = Math.min(rad, my * TONE.max + (rad - my * TONE.max) * 0.35), tu = Math.cos(ang + turn) * big, tv = Math.sin(ang + turn) * big;
  // 피부일 가능성: 얼굴 안쪽은 믿고, 밖(목·귀)은 색이 비슷한 만큼만
  // 얼굴 바로 옆(귀·턱선)은 조명이 달라 색이 많이 달라도 붉은 쪽이면 피부로 본다
  const S = new Float32Array(n), N = blur(F, w, h, fw * 0.06), su = blur(U, w, h, Math.max(1, fw * 0.012)), sv = blur(V, w, h, Math.max(1, fw * 0.012));
  for (let i = 0; i < n; i++) {
    const e = (su[i] - mu) ** 2 + (sv[i] - mv) ** 2 * 0.7, side = clamp(N[i] * 2.5, 0, 1) * clamp((sv[i] - mv * 0.3) / Math.max(1, mv * 0.3), 0, 1);
    const g = Math.max(Math.exp(-e / (2 * 8 * 8)), side * Math.exp(-e / (2 * 18 * 18))), lit = clamp((Y[i] - my * 0.28) / (my * 0.2), 0, 1);
    S[i] = M[i] * lit * Math.max(g, F[i] * 0.85);
  }
  const W = blur(S, w, h, fw * 0.045), W2 = blur(S, w, h, fw * 0.17), low = (a: Float32Array, B: Float32Array, sg: number) => { const m = new Float32Array(n); for (let i = 0; i < n; i++) m[i] = a[i] * S[i]; const b = blur(m, w, h, sg); for (let i = 0; i < n; i++) b[i] = B[i] > 0.01 ? b[i] / B[i] : a[i]; return b; };
  const Ul = low(U, W, fw * 0.045), Vl = low(V, W, fw * 0.045), Yl = low(Y, W, fw * 0.045), Yw = low(Y, W2, fw * 0.17), Fs = blur(F, w, h, fw * 0.03), Ss = blur(S, w, h, Math.max(0.8, fw * 0.008));
  const du = new Float32Array(n), dv = new Float32Array(n), dy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // 어두운 곳은 색도 옅어야 자연스럽다
    const s = Math.sqrt(clamp(Yl[i] / my, 0.35, 1.15));
    du[i] = (tu * s - mu * s) + (mu * s - Ul[i]) * 0.62; dv[i] = (tv * s - mv * s) + (mv * s - Vl[i]) * 0.62;
    dy[i] = (Yw[i] - Yl[i]) * 0.3 * Fs[i] + (1 - Fs[i]) * 0.22 * Math.max(0, my * 0.92 - Yl[i]);
  }
  const at = (a: Float32Array, x: number, y: number) => { const X = clamp(x * k - 0.5, 0, w - 1.001), Q = clamp(y * k - 0.5, 0, h - 1.001), i = Math.floor(Q) * w + Math.floor(X), u = X % 1, v = Q % 1; return (a[i] * (1 - u) + a[i + 1] * u) * (1 - v) + (a[i + w] * (1 - u) + a[i + w + 1] * u) * v; };
  // 작은 얼룩: 주변보다 조금 어둡거나 붉은 곳만 덜어 낸다. 차이가 큰 점은 남긴다
  const bw = f.w, bh = f.h, bn = bw * bh, L = new Float32Array(bn), C = new Float32Array(bn);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const p = ((y + f.y0) * im.w + x + f.x0) * 4, i = y * bw + x; L[i] = luma(d, p); C[i] = d[p] - d[p + 1]; }
  const As = new Float32Array(bn); for (let i = 0; i < bn; i++) As[i] = f.area[i];
  const Ab = blur(As, bw, bh, f.fw * 0.018), wide = (a: Float32Array) => { const m = new Float32Array(bn); for (let i = 0; i < bn; i++) m[i] = a[i] * As[i]; const b = blur(m, bw, bh, f.fw * 0.018); for (let i = 0; i < bn; i++) b[i] = Ab[i] > 0.05 ? b[i] / Ab[i] : a[i]; return b; };
  const Lw = wide(L), Cw = wide(C), Lf = blur(L, bw, bh, Math.max(0.8, f.fw * 0.0032)), Cf = blur(C, bw, bh, Math.max(0.8, f.fw * 0.0032)), Ae = blur(As, bw, bh, f.fw * 0.007);
  const ease = (v: number, a: number, b: number) => clamp((b - v) / (b - a), 0, 1);
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
    const p = (y * im.w + x) * 4; if (mask[p >> 2] < 8) continue;
    const s = at(Ss, x, y); if (s < 0.01) continue;
    let l = at(dy, x, y) * s, u = at(du, x, y) * s, v = at(dv, x, y) * s;
    const X = x - f.x0, Q = y - f.y0;
    if (X >= 0 && Q >= 0 && X < bw && Q < bh) {
      const i = Q * bw + X, a = clamp((Ae[i] - 0.75) / 0.25, 0, 1);
      if (a) { const q = Lw[i] - Lf[i], c = Cf[i] - Cw[i]; if (q > 0) l += q * 0.6 * a * ease(q, 11, 24); if (c > 0) { const e = c * 0.55 * a * ease(c, 14, 30); v -= e * 0.5; u += e * 0.12; } }
    }
    const R = d[p], G = d[p + 1], B = d[p + 2];
    d[p] = R + l + 1.403 * v; d[p + 1] = G + l - 0.344 * u - 0.714 * v; d[p + 2] = B + l + 1.773 * u;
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

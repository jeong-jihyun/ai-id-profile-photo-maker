/** 머리카락 경계에 섞인 벽 색을 빼고, 머리 사이에 남은 벽을 지우고, 가는 머리카락을 살린다.
 *  벽이 고르고 머리카락보다 밝을 때만 손댄다. 어둡거나 복잡한 배경에서는 아무것도 바꾸지 않는다 */
import { blur, cleanEdges, type Img } from "./retouch.ts";

export type Oval = { x: number; y: number; rx: number; ry: number };
/** 0~1로 자른다. 숫자가 아닌 값(NaN)은 0으로 보아 손대지 않게 한다 */
const cl = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0);

/** im의 색과 a(사람 255, 배경 0)를 바로 고친다. face: 벽으로 착각하면 안 되는 얼굴 안쪽, fw: 얼굴 폭.
 *  keep이면 색만 고치고 a는 그대로 둔다(저장해 둔 작업을 다시 열 때) */
export function unmix(im: Img, a: Uint8ClampedArray, face: Oval, fw: number, keep = false) {
  const { w, h, data: d } = im, n = w * h, src = Uint8ClampedArray.from(d), a0 = Uint8ClampedArray.from(a);
  cleanEdges(im, a0); // 벽 색을 모르는 곳은 지금까지의 방식으로 둔다
  // 1. 넓게 보는 값은 줄인 격자에서 구한다
  const z = Math.max(1, Math.round(fw / 100)), W = Math.ceil(w / z), H = Math.ceil(h / z), N = W * H, f32 = () => new Float32Array(N);
  const lo = new Uint8Array(N).fill(255), hi = new Uint8Array(N);
  for (let y = 0, i = 0; y < h; y++) { const r = ((y / z) | 0) * W; for (let x = 0; x < w; x++, i++) { const c = r + ((x / z) | 0); if (a0[i] < lo[c]) lo[c] = a0[i]; if (a0[i] > hi[c]) hi[c] = a0[i]; } }
  const near = (t: (c: number) => boolean, r: number) => { // t인 칸에서 r칸 안쪽이면 1
    const o = f32(), p = f32(); for (let c = 0; c < N; c++) o[c] = t(c) ? 1 : 0;
    const run = (f: Float32Array, g: Float32Array, n1: number, m: number, sn: number, sm: number) => { for (let j = 0; j < m; j++) { let s = 0; for (let i = 0; i < Math.min(r, n1); i++) s += f[j * sm + i * sn]; for (let i = 0; i < n1; i++) { if (i + r < n1) s += f[j * sm + (i + r) * sn]; if (i - r - 1 >= 0) s -= f[j * sm + (i - r - 1) * sn]; g[j * sm + i * sn] = s > 0 ? 1 : 0; } } };
    run(o, p, W, H, 1, W); run(p, o, H, W, W, 1); return o;
  };
  const cells = (v: number) => Math.max(1, Math.round((fw * v) / z)), sg = (v: number) => Math.max(0.6, (fw * v) / z);
  const touch = near((c) => hi[c] > 5, cells(0.012)), out = f32(); for (let c = 0; c < N; c++) out[c] = touch[c] ? 0 : 1;
  /** 가까운 곳을 먼저, 없으면 먼 곳의 평균색 */
  const spread = (S: Float32Array[], K: Float32Array, sig: number[]) => {
    const o = [f32(), f32(), f32()], D = f32(), seen = f32();
    sig.forEach((s, j) => {
      const k = blur(K, W, H, sg(s)), v = S.map((q) => blur(q, W, H, sg(s))), last = j === sig.length - 1;
      for (let c = 0; c < N; c++) {
        const have = cl(k[c] / (j ? 0.02 : 0.15)), u = (1 - D[c]) * (last ? 1 : have), q = Math.max(1e-6, k[c]); // 마지막 넓이에서 남은 몫을 모두 채운다
        for (let e = 0; e < 3; e++) o[e][c] += (v[e][c] / q) * u;
        if (last) seen[c] = Math.max(D[c], have); D[c] += u;
      }
    });
    return { o, D: seen };
  };
  const bs = [f32(), f32(), f32()], bk = f32(), q2 = f32();
  for (let y = 0, i = 0; y < h; y++) { const r = ((y / z) | 0) * W; for (let x = 0; x < w; x++, i++) { const c = r + ((x / z) | 0); if (!out[c]) continue; bk[c] += 1 / (z * z); for (let e = 0; e < 3; e++) bs[e][c] += src[i * 4 + e] / (z * z); } }
  const { o: B, D: Bd } = spread(bs, bk, [0.03, 0.09, 0.25]);
  const fs = [f32(), f32(), f32()], fk = f32();
  for (let y = 0, i = 0; y < h; y++) { const r = ((y / z) | 0) * W; for (let x = 0; x < w; x++, i++) {
    const c = r + ((x / z) | 0), R = src[i * 4], G = src[i * 4 + 1], L = src[i * 4 + 2], e = (R - B[0][c]) ** 2 + (G - B[1][c]) ** 2 + (L - B[2][c]) ** 2;
    if (out[c]) q2[c] += e / 3 / (z * z);
    if (a0[i] > 247 && e > 1600) { fk[c] += 1 / (z * z); fs[0][c] += R / (z * z); fs[1][c] += G / (z * z); fs[2][c] += L / (z * z); }
  } }
  const { o: F, D: Fd } = spread(fs, fk, [0.02, 0.06, 0.2]), vs = blur(q2, W, H, sg(0.06)), vk = blur(bk, W, H, sg(0.06));
  const band = blur(near((c) => lo[c] < 128, cells(0.07)), W, H, sg(0.012)), wide = blur(near((c) => hi[c] > 153, cells(0.05)), W, H, sg(0.02)), T = f32(), V = f32(); let any = false;
  for (let c = 0; c < N; c++) {
    const gap = Math.hypot(F[0][c] - B[0][c], F[1][c] - B[1][c], F[2][c] - B[2][c]), lum = (B[0][c] + B[1][c] + B[2][c] - F[0][c] - F[1][c] - F[2][c]) / 3;
    V[c] = Math.sqrt(Math.max(0, vs[c]) / Math.max(1e-6, vk[c])); T[c] = cl((gap - 55) / 50) * cl((26 - V[c]) / 12) * Bd[c] * Fd[c] * cl((lum - 40) / 40); if (T[c] > 0.05) any = true;
  }
  if (!any) return;
  // 2. 격자 값을 부드럽게 이어 읽는다
  const X0 = new Int32Array(w), X1 = new Int32Array(w), XF = new Float32Array(w); for (let x = 0; x < w; x++) { const v = Math.max(0, Math.min(W - 1, (x + 0.5) / z - 0.5)); X0[x] = v | 0; X1[x] = Math.min(W - 1, X0[x] + 1); XF[x] = v - X0[x]; }
  let ra = 0, rb = 0, rf = 0, x = 0;
  const row = (y: number) => { const v = Math.max(0, Math.min(H - 1, (y + 0.5) / z - 0.5)); ra = (v | 0) * W; rb = Math.min(H - 1, (v | 0) + 1) * W; rf = v - (v | 0); };
  const at = (g: Float32Array) => { const f = XF[x], p = g[ra + X0[x]] * (1 - f) + g[ra + X1[x]] * f, q = g[rb + X0[x]] * (1 - f) + g[rb + X1[x]] * f; return p + (q - p) * rf; };
  // 벽과 머리카락 색 사이에서 어디쯤인지(t: 벽 0, 머리카락 1), 두 색을 잇는 선에서 얼마나 벗어났는지(off)
  const t = new Float32Array(n), off = new Uint8Array(n), wall = new Uint8Array(n);
  for (let y = 0, i = 0; y < h; y++) { row(y); for (x = 0; x < w; x++, i++) {
    if (a0[i] < 77) wall[i] = 2;
    const T1 = at(T); if (T1 < 0.02) continue;
    let dd = 0, dp = 0, ee = 0; for (let e = 0; e < 3; e++) { const b = at(B[e]), g = at(F[e]) - b, v = src[i * 4 + e] - b; dd += g * g; dp += g * v; ee += v * v; }
    dd = Math.max(1, dd); t[i] = dp / dd; off[i] = Math.min(255, Math.sqrt(Math.max(0, ee - (dp * dp) / dd)));
    if (!wall[i] && T1 > 0.2 && t[i] < 0.6) wall[i] = 1;
  } }
  // 배경에서 이어진 곳만 벽으로 본다(볼이나 귀 안쪽을 지우지 않게)
  const st = new Int32Array(n); let sp = 0; for (let i = 0; i < n; i++) if (wall[i] === 2) st[sp++] = i;
  while (sp) { const i = st[--sp], cx = i % w; for (let dy = -w; dy <= w; dy += w) for (let dx = -1; dx <= 1; dx++) { const j = i + dy + dx; if (j < 0 || j >= n || (cx === 0 && dx < 0) || (cx === w - 1 && dx > 0) || wall[j] !== 1) continue; wall[j] = 2; st[sp++] = j; } }
  const joined = (i: number, X: number) => { if (wall[i] === 2) return true; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const j = i + dy * w + dx; if (j >= 0 && j < n && X + dx >= 0 && X + dx < w && wall[j] === 2) return true; } return false; };
  const soft = Math.max(1.5, fw * 0.008), Y = new Float32Array(n); for (let i = 0; i < n; i++) Y[i] = 0.3 * src[i * 4] + 0.59 * src[i * 4 + 1] + 0.11 * src[i * 4 + 2];
  const Ys = blur(Y, w, h, soft), inner = (X: number, y: number) => cl((1.06 - Math.hypot((X - face.x) / face.rx, (y - face.y) / face.ry)) / 0.06);
  const min2 = new Uint8Array(N).fill(255);
  if (!keep) for (let y = 0, i = 0; y < h; y++) { row(y); for (x = 0; x < w; x++, i++) {
    const T1 = at(T); if (T1 < 0.02) continue;
    const free = 1 - inner(x, y); if (!free) continue;
    let A = a0[i] / 255; const b = at(band);
    if (b > 0 && A > 0 && t[i] < 0.6 && joined(i, x)) { let c = cl((t[i] - 0.1) / 0.45); c = Math.max(c * c * (3 - 2 * c), cl((off[i] - 22) / 20)); A *= 1 - T1 * b * free * (1 - c); }
    const v = at(wide), fine = Ys[i] - Y[i]; // 둘레보다 뚜렷이 어두운 가는 선은 머리카락이다
    if (v > 0 && fine > 1.5 && t[i] > 0.1) A = Math.max(A, 0.95 * cl((t[i] - 0.1) / 0.6) * cl((fine - 1.5) / 5) * v * cl((14 - at(V)) / 7) * T1 * free);
    a[i] = A * 255;
  } }
  for (let y = 0, i = 0; y < h; y++) { const r = ((y / z) | 0) * W; for (let X = 0; X < w; X++, i++) { const c = r + ((X / z) | 0); if (a[i] < min2[c]) min2[c] = a[i]; } }
  const rimOf = blur(near((c) => min2[c] < 128, cells(0.012)), W, H, sg(0.006));
  // 3. 섞인 벽 색을 빼서 원래 머리카락 색을 구한다
  for (let y = 0, i = 0; y < h; y++) { row(y); for (x = 0; x < w; x++, i++) {
    if (!a[i]) continue; const T1 = at(T); if (T1 < 0.02) continue;
    const A = a[i] / 255, m = cl((1 - A) / 0.06) * T1, rim = 0.8 * at(rimOf) * T1 * cl((0.8 - t[i]) / 0.5) * cl((14 - off[i]) / 8) * (1 - inner(x, y)); if (!m && !rim) continue;
    const q = Math.max(0.05, A), k = cl((A - 0.15) / 0.5);
    for (let e = 0; e < 3; e++) { const b = at(B[e]), f = at(F[e]), pure = f + Math.max(-45, Math.min(45, (src[i * 4 + e] - (1 - q) * b) / q - f)) * k; let c = d[i * 4 + e]; c += (pure - c) * m; d[i * 4 + e] = c + (f - c) * rim; }
  } }
}

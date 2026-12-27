/** 기기 안에서 도는 무료 AI: 배경 분리(MODNet, U²-Netp)와 얼굴 위치(MediaPipe). 사진을 어디로도 보내지 않는다. */
import { makeCanvas } from "./photo.ts";
import { blur } from "./retouch.ts";

export type Pt = { x: number; y: number };
type Tensor = { data: Float32Array; dims: readonly number[] };
type Session = { inputNames: string[]; outputNames: string[]; run(f: Record<string, unknown>): Promise<Record<string, Tensor>> };
type Ort = {
  env: { wasm: { wasmPaths: string; numThreads: number } };
  Tensor: new (t: "float32", d: Float32Array, s: number[]) => Tensor;
  InferenceSession: { create(b: Uint8Array, o: object): Promise<Session> };
};
type Mesh = {
  setOptions(o: object): void; onResults(f: (r: { multiFaceLandmarks?: Pt[][] }) => void): void;
  initialize(): Promise<void>; send(i: { image: HTMLCanvasElement }): Promise<void>;
};

const MODEL = "/ai/modnet-photographic-v1.onnx";
const MODEL_BYTES = 25_888_640;
/** 사람 덩어리를 찾는 작은 AI. MODNet이 머리 옆 어두운 물건을 머리카락으로 착각하는 것을 막는다 */
const BODY = "/ai/u2netp.onnx";
const BODY_BYTES = 4_574_861;
let ortP: Promise<{ ort: Ort; s: Session; b: Session | null }> | null = null;
let meshP: Promise<Mesh> | null = null;

async function download(url: string, total: number, say: (pct: number) => void) {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`${url} ${r.status}`);
  const out = new Uint8Array(total), rd = r.body.getReader();
  let n = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    if (n + value.length > total) throw new Error("모델 크기가 달라요");
    out.set(value, n); n += value.length; say(Math.round((n / total) * 100));
  }
  if (n !== total) throw new Error("모델을 끝까지 받지 못했어요");
  return out;
}

function matting(say: (pct: number) => void) {
  return (ortP ??= (async () => {
    const lib = "/ai/lib/ort.wasm.min.mjs";
    const [ort, bytes, body] = await Promise.all([
      import(/* webpackIgnore: true */ /* turbopackIgnore: true */ lib) as Promise<Ort>,
      download(MODEL, MODEL_BYTES, say),
      download(BODY, BODY_BYTES, () => {}).catch((e) => { console.warn("보조 AI를 받지 못함", e); return null; }),
    ]);
    ort.env.wasm.wasmPaths = `${location.origin}/ai/lib/`;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    const o = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
    return { ort, s: await ort.InferenceSession.create(bytes, o), b: body && (await ort.InferenceSession.create(body, o).catch(() => null)) };
  })().catch((e) => { ortP = null; throw e; }));
}

/** 켜진 칸(>t)을 사방으로 r칸 넓힌다. r이 음수면 줄인다 */
function spread(a: Float32Array, w: number, h: number, t: number, r: number) {
  const inv = r < 0, R = Math.abs(r), v = Uint8Array.from(a, (x) => (x > t !== inv ? 1 : 0)), o = new Uint8Array(v.length);
  const pass = (f: Uint8Array, g: Uint8Array, n: number, m: number, sn: number, sm: number) => { for (let j = 0; j < m; j++) { let c = 0; for (let i = 0; i < Math.min(R, n); i++) c += f[j * sm + i * sn]; for (let i = 0; i < n; i++) { if (i + R < n) c += f[j * sm + (i + R) * sn]; if (i - R - 1 >= 0) c -= f[j * sm + (i - R - 1) * sn]; g[j * sm + i * sn] = c ? 1 : 0; } } };
  pass(v, o, w, h, 1, w); pass(o, v, h, w, w, 1);
  const f = new Float32Array(v.length); for (let i = 0; i < f.length; i++) f[i] = inv ? 1 - v[i] : v[i];
  return f;
}
/** m: 머리카락까지 세밀하지만 가끔 뒤쪽 물건을 붙이거나 얼굴에 구멍을 낸다. u: 뭉툭하지만 사람 덩어리는 잘 찾는다.
 *  두 결과가 크게 다른 곳에서만 u를 따른다. fw: 얼굴 폭(칸) */
export function fuse(m: Float32Array, u: Float32Array, w: number, h: number, fw: number) {
  const n = m.length; let a = 0, b = 0, both = 0;
  for (let i = 0; i < n; i++) { const p = m[i] > 0.5, q = u[i] > 0.4; if (p) a++; if (q) b++; if (p && q) both++; }
  if (both < b * 0.6 || both < a * 0.5) return false; // 보조 AI가 다른 것을 골랐으면 믿지 않는다
  const R = Math.max(3, Math.round(fw * 0.05)), r = Math.max(1, Math.round(fw * 0.01)), far = spread(u, w, h, 0.4, R), bad = new Float32Array(n);
  for (let i = 0; i < n; i++) bad[i] = m[i] > 0.15 && !far[i] ? 1 : 0;
  // 사람 덩어리에서 멀리 벗어난 조각이 있으면, 그 둘레만 바짝 자른다. 나머지 머리카락 끝은 그대로 둔다
  const near = blur(spread(bad, w, h, 0.5, R * 3), w, h, Math.max(1, R * 0.4)), tight = blur(spread(u, w, h, 0.4, r), w, h, Math.max(1, r * 0.5)), core = blur(spread(u, w, h, 0.9, -R), w, h, Math.max(1, fw * 0.012));
  for (let i = 0; i < n; i++) m[i] = Math.max(m[i] * (tight[i] * near[i] + 1 - near[i]), core[i]);
  return true;
}
const MEAN = [0.485, 0.456, 0.406], DEV = [0.229, 0.224, 0.225], Z = 320;
async function body(ort: Ort, s: Session, src: HTMLCanvasElement, w: number, h: number) {
  const { c, g } = makeCanvas(Z, Z); g.drawImage(src, 0, 0, Z, Z);
  const im = g.getImageData(0, 0, Z, Z), px = im.data, N = Z * Z, x = new Float32Array(3 * N); let top = 1;
  for (let i = 0; i < px.length; i++) if (i % 4 !== 3 && px[i] > top) top = px[i];
  for (let i = 0; i < N; i++) for (let q = 0; q < 3; q++) x[q * N + i] = (px[i * 4 + q] / top - MEAN[q]) / DEV[q];
  const o = (await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", x, [1, 3, Z, Z]) }))[s.outputNames[0]].data;
  let lo = 9, hi = -9; for (const v of o) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < N; i++) { px[i * 4 + 3] = 255; px[i * 4] = ((o[i] - lo) / Math.max(1e-6, hi - lo)) * 255; }
  g.putImageData(im, 0, 0);
  const b = makeCanvas(w, h); b.g.drawImage(c, 0, 0, w, h);
  const d = b.g.getImageData(0, 0, w, h).data, u = new Float32Array(w * h); for (let i = 0; i < u.length; i++) u[i] = d[i * 4] / 255;
  return u;
}

/** 사람은 255, 배경은 0인 마스크를 원본 크기로 돌려준다. faceW: 사진에서 머리 상자의 폭 */
export async function matte(src: HTMLCanvasElement, say: (pct: number) => void, faceW: number): Promise<Uint8ClampedArray> {
  const { ort, s, b: s2 } = await matting(say);
  const k = 576 / Math.min(src.width, src.height);
  const w = Math.min(1024, Math.round((src.width * k) / 32) * 32), h = Math.min(1024, Math.round((src.height * k) / 32) * 32);
  const { c, g } = makeCanvas(w, h);
  g.drawImage(src, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, x = new Float32Array(3 * w * h);
  for (let i = 0, n = w * h; i < n; i++) for (let q = 0; q < 3; q++) x[q * n + i] = px[i * 4 + q] / 127.5 - 1;
  const o = (await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", x, [1, 3, h, w]) }))[s.outputNames[0]].data;
  for (let i = 0; i < o.length; i++) o[i] = Math.max(0, Math.min(1, (o[i] - 0.12) / 0.8));
  if (s2) try { fuse(o, await body(ort, s2, src, w, h), w, h, (faceW / 1.28) * (w / src.width)); } catch (e) { console.warn("보조 AI 실패", e); }
  keepMain(o, w, h);
  const im = g.createImageData(w, h);
  for (let i = 0; i < o.length; i++) { im.data[i * 4 + 3] = 255; im.data[i * 4] = o[i] * 255; }
  g.putImageData(im, 0, 0);
  const b = makeCanvas(src.width, src.height);
  b.g.drawImage(c, 0, 0, src.width, src.height);
  const d = b.g.getImageData(0, 0, src.width, src.height).data, a = new Uint8ClampedArray(src.width * src.height);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4];
  return a;
}

/** 가장 큰 덩어리(사람)만 남기고 떨어져 있는 조각은 지운다 */
export function keepMain(a: Float32Array, w: number, h: number) {
  const id = new Int32Array(w * h), st: number[] = [];
  let best = 0, bestN = 0, cur = 0;
  for (let i = 0; i < a.length; i++) {
    if (id[i] || a[i] < 0.02) continue;
    cur++; let n = 0; st.push(i); id[i] = cur;
    while (st.length) {
      const p = st.pop()!; n++;
      const x = p % w;
      for (const q of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < a.length && !id[q] && a[q] >= 0.02) { id[q] = cur; st.push(q); }
    }
    if (n > bestN) { bestN = n; best = cur; }
  }
  for (let i = 0; i < a.length; i++) if (id[i] !== best) a[i] = 0;
}

function mesh() {
  return (meshP ??= (async () => {
    await new Promise<void>((ok, no) => {
      const s = document.createElement("script");
      s.src = "/ai/lib/face_mesh.js"; s.onload = () => ok(); s.onerror = () => no(new Error("face_mesh"));
      document.head.append(s);
    });
    const C = (window as unknown as { FaceMesh: new (o: object) => Mesh }).FaceMesh;
    const m = new C({ locateFile: (f: string) => `/ai/lib/${f}` });
    m.setOptions({ maxNumFaces: 4, refineLandmarks: false, staticImageMode: true, minDetectionConfidence: 0.5 });
    await m.initialize();
    return m;
  })().catch((e) => { meshP = null; throw e; }));
}

/** 얼굴 찾기는 그래픽 기능(WebGL)이 필요하다. 꺼진 기기에서는 라이브러리가 영어 경고창을 띄우므로 미리 걸러 낸다 */
let gl: boolean | null = null;
function hasGL() {
  if (gl === null) { const c = document.createElement("canvas"), g = c.getContext("webgl2") ?? c.getContext("webgl"); gl = !!g; g?.getExtension("WEBGL_lose_context")?.loseContext(); }
  return gl;
}

/** 얼굴마다 점 468개(사진 픽셀 좌표). 못 찾으면 빈 배열 */
export async function findFaces(src: HTMLCanvasElement): Promise<Pt[][]> {
  if (!hasGL()) return [];
  const k = Math.min(1, 1024 / Math.max(src.width, src.height));
  const { c, g } = makeCanvas(src.width * k, src.height * k);
  g.drawImage(src, 0, 0, c.width, c.height);
  const job = (async () => {
    const m = await mesh();
    let r: Pt[][] = [];
    m.onResults((x) => { r = x.multiFaceLandmarks ?? []; });
    await m.send({ image: c });
    return r;
  })();
  const late = new Promise<Pt[][]>((ok) => setTimeout(() => ok([]), 45_000));
  try { return (await Promise.race([job, late])).map((f) => f.map((p) => ({ x: p.x * src.width, y: p.y * src.height }))); }
  catch { return []; }
}

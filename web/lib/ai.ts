/** 기기 안에서 도는 무료 AI: 배경 분리(MODNet)와 얼굴 위치(MediaPipe). 사진을 어디로도 보내지 않는다. */
import { makeCanvas } from "./photo.ts";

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
let ortP: Promise<{ ort: Ort; s: Session }> | null = null;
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
    const [ort, bytes] = await Promise.all([
      import(/* webpackIgnore: true */ /* turbopackIgnore: true */ lib) as Promise<Ort>,
      download(MODEL, MODEL_BYTES, say),
    ]);
    ort.env.wasm.wasmPaths = `${location.origin}/ai/lib/`;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    return { ort, s: await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"], graphOptimizationLevel: "all" }) };
  })().catch((e) => { ortP = null; throw e; }));
}

/** 사람은 255, 배경은 0인 마스크를 원본 크기로 돌려준다 */
export async function matte(src: HTMLCanvasElement, say: (pct: number) => void): Promise<Uint8ClampedArray> {
  const { ort, s } = await matting(say);
  const k = 576 / Math.min(src.width, src.height);
  const w = Math.min(1024, Math.round((src.width * k) / 32) * 32), h = Math.min(1024, Math.round((src.height * k) / 32) * 32);
  const { c, g } = makeCanvas(w, h);
  g.drawImage(src, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, x = new Float32Array(3 * w * h);
  for (let i = 0, n = w * h; i < n; i++) for (let q = 0; q < 3; q++) x[q * n + i] = px[i * 4 + q] / 127.5 - 1;
  const o = (await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", x, [1, 3, h, w]) }))[s.outputNames[0]].data;
  keepMain(o, w, h);
  const im = g.createImageData(w, h);
  for (let i = 0; i < o.length; i++) { im.data[i * 4 + 3] = 255; im.data[i * 4] = Math.max(0, Math.min(1, (o[i] - 0.12) / 0.8)) * 255; }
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
    if (id[i] || a[i] < 0.12) continue;
    cur++; let n = 0; st.push(i); id[i] = cur;
    while (st.length) {
      const p = st.pop()!; n++;
      const x = p % w;
      for (const q of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < a.length && !id[q] && a[q] >= 0.12) { id[q] = cur; st.push(q); }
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

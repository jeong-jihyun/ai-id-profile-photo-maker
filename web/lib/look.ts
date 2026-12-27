/** 분위기·조명·보정값과 최종 합성 */
import { COMP, frame, levelAngle, presetOf, PRESETS, type Box, type Comp, type Fit, type PresetKey } from "./crop.ts";
import { findFaces, matte, type Pt } from "./ai.ts";
import { blobOf, canvasOf, makeCanvas, type Photo } from "./photo.ts";
import { denoise } from "./noise.ts";
import { unmix } from "./edge.ts";
import { lipMask, paintLips, type Lip } from "./lips.ts";
import { evenSkin, findSpots, heal, mapFace, underEyes, type FaceMap, type Spot } from "./retouch.ts";

export type MoodKey = "pure" | "sky" | "lgray" | "dgray" | "greige" | "coral" | "rose";
/** 색은 참고 사진에서 잰 값. grad: 아래로 갈수록 흰색을 섞는 정도, face: 얼굴 화사함 */
export const MOODS: Record<MoodKey, { name: string; c: string; grad: number; face: number; tip: string }> = {
  pure: { name: "순백", c: "#fefefe", grad: 0, face: 60, tip: "이력서에 가장 무난해요." },
  sky: { name: "하늘", c: "#94bcd5", grad: 0.1, face: 60, tip: "단정하고 밝은 인상이에요. 이력서와 사원증에 어울려요." },
  lgray: { name: "연회색", c: "#c5c6cb", grad: 0.3, face: 60, tip: "차분하고 깨끗해요. 어떤 옷에도 잘 맞아요." },
  dgray: { name: "진회색", c: "#62656e", grad: 0.06, face: 65, tip: "얼굴이 또렷하게 떠 보여요. 명함과 회사 소개에 어울려요." },
  greige: { name: "따뜻한 회색", c: "#b3a9a8", grad: 0.06, face: 60, tip: "부드러운 전문가 느낌이에요. 링크드인에 어울려요." },
  coral: { name: "코랄", c: "#df8786", grad: 0, face: 60, tip: "생기 있는 개성 사진이에요. SNS 프로필에 어울려요." },
  rose: { name: "로즈", c: "#c3949a", grad: 0.46, face: 60, tip: "은은하고 화사해요. SNS와 블로그에 어울려요." },
};
export type FixKey = "even" | "face" | "spot" | "scar" | "dark" | "br" | "con" | "tmp" | "sh";
export type Fix = Record<FixKey, number>;
export const FIXES: Record<FixKey, { name: string; min?: number; max?: number; unit?: string }> = {
  even: { name: "피부톤 맞추기", min: 0, max: 100, unit: "%" },
  face: { name: "얼굴 화사하게", min: 0, max: 100, unit: "%" },
  spot: { name: "잡티 지우기" }, scar: { name: "흉터 지우기" },
  dark: { name: "다크서클 줄이기", min: 0, max: 100, unit: "%" },
  br: { name: "밝기", min: 85, max: 120, unit: "%" }, con: { name: "대비", min: -30, max: 30 },
  tmp: { name: "색감 (차갑게 – 따뜻하게)", min: -30, max: 30 }, sh: { name: "선명도", min: 0, max: 100, unit: "%" },
};
export const NONE: Fix = { even: 0, face: 0, spot: 0, scar: 0, dark: 0, br: 100, con: 0, tmp: 0, sh: 0 };
export const QUICK: Record<string, { name: string; fix: Fix }> = {
  nat: { name: "자연스럽게", fix: { even: 90, face: 60, spot: 1, scar: 1, dark: 70, br: 100, con: 0, tmp: 0, sh: 20 } },
  lit: { name: "화사하게", fix: { even: 100, face: 72, spot: 1, scar: 1, dark: 90, br: 102, con: -2, tmp: 0, sh: 15 } },
  clr: { name: "또렷하게", fix: { even: 85, face: 60, spot: 1, scar: 1, dark: 70, br: 100, con: 8, tmp: 0, sh: 45 } },
  raw: { name: "보정 없음", fix: NONE },
};
/** 배경: c 색, grad 아래로 갈수록 흰색을 섞는 정도(0~100), glow 인물 뒤 빛(0~100) */
export type Bg = { c: string; grad: number; glow: number };
export type Lay = "one" | "border" | "three";
export const LAYS: Record<Lay, { name: string; note: string }> = { one: { name: "한 컷", note: "기본" }, border: { name: "흰 테두리", note: "인화 느낌" }, three: { name: "세 컷", note: "나란히" } };
/** 사용자가 저장한 연출 */
export type Mine = { name: string; bg: Bg; dir: number; face: number };
export const moodBg = (m: MoodKey): Bg => ({ c: MOODS[m].c, grad: Math.round(MOODS[m].grad * 100), glow: 0 });
export type Look = { /** 기본 분위기 이름, "my"(직접 연출), "m0"부터는 저장한 연출 */ mood: string; bg: Bg; /** 빛 방향 -100(왼쪽)~100(오른쪽) */ dir: number; cp: Comp; lay: Lay; /** 사진 확인에서 상자로 잡은 영역(작업판 좌표) */ crop?: Box | null; keepBg: boolean; fix: Fix; off: Partial<Record<FixKey, boolean>>; spots: Spot[]; /** 입술 색. 없으면 바르지 않음. 보정 정도와 따로 움직인다 */ lip?: Lip | null; /** 보정 정도 0(원본)~100. 모든 보정값에 한꺼번에 곱한다 */ amt: number };
export const AMT = 50;
export const on = (l: Look, k: FixKey) => (l.off[k] ? NONE[k] : NONE[k] + ((l.fix[k] - NONE[k]) * l.amt) / 100);

/** 얼굴 둘레를 잘라 AI로 분석해 둔 작업판. 이후 편집은 모두 여기서 한다 */
export type Scene = { raw: HTMLCanvasElement; fg: HTMLCanvasElement; /** 어두운 사진의 색 점을 줄인 것. 깨끗한 사진이면 없다 */ calm?: HTMLCanvasElement; mask: HTMLCanvasElement; face: Box; lm: Pt[] | null; map: FaceMap | null; spots: Spot[]; found: Box; noMatte: boolean; /** 손으로 다듬기 전의 경계 */ mask0?: HTMLCanvasElement; sideY: number; /** 작업판이 원본 사진의 어디인지 */ at: { x: number; y: number; k: number } };

/** 무거운 계산 전에 안내 문구가 화면에 먼저 그려지게 한다 */
export const paint = () => new Promise<void>((ok) => setTimeout(ok, 40));
const mid = (l: Pt[]) => ({ x: (l[234].x + l[454].x) / 2, y: (l[10].y + l[152].y) / 2 });

/** 사진에서 가장 큰 얼굴의 머리 상자를 어림한다 */
export async function autoFace(p: Photo): Promise<Box | null> {
  const all = await findFaces(p.canvas);
  if (!all.length) return null;
  return headBox(all.sort((a, b) => b[152].y - b[10].y - (a[152].y - a[10].y))[0], p.w, p.h);
}
function headBox(l: Pt[], W: number, H: number, crown?: number): Box {
  const ch = l[152].y, fh = ch - l[10].y, y = Math.max(0, crown ?? l[10].y - fh * 0.3), w = Math.min(W, Math.abs(l[454].x - l[234].x) * 1.28);
  return { x: Math.max(0, Math.min(W - w, mid(l).x - w / 2)), y, w, h: Math.min(H, ch) - y };
}

/** 원본과 배경 마스크로 테두리를 정리한 사람 그림, 피부 지도, 몸이 사진 좌우 끝에 닿기 시작하는 높이(닿지 않으면 아래 끝)를 만든다 */
function dress(raw: HTMLCanvasElement, a: Uint8ClampedArray, lm: Pt[] | null, box: Box, again = false) {
  const w = raw.width, h = raw.height, fg = makeCanvas(w, h); fg.g.drawImage(raw, 0, 0);
  const im = fg.g.getImageData(0, 0, w, h), I = { data: im.data, w, h };
  // 머리 상자는 얼굴 폭의 1.28배다. 얼굴점이 있으면 그것으로 얼굴 안쪽을 정한다
  const fw = lm ? Math.abs(lm[454].x - lm[234].x) : box.w / 1.28, oval = lm ? { x: (lm[454].x + lm[234].x) / 2, y: (lm[10].y + lm[152].y) / 2, rx: fw / 2, ry: (lm[152].y - lm[10].y) / 2 } : { x: box.x + box.w / 2, y: box.y + box.h * 0.6, rx: fw / 2, ry: box.h * 0.4 };
  unmix(I, a, oval, fw, again); fg.g.putImageData(im, 0, 0);
  let sideY = h;
  for (let q = 0; q < h && sideY === h; q++) for (const e of [1, w - 2]) if (a[q * w + e] > 90) { sideY = q; break; }
  const map = lm ? mapFace(I, lm) : null; let calm: HTMLCanvasElement | undefined;
  if (denoise(I, a)) { const c = makeCanvas(w, h); c.g.putImageData(im, 0, 0); calm = c.c; }
  return { I, map, fg: fg.c, calm, sideY };
}

/** 내 작업에 넣을 작업판. 다시 열 때 AI를 돌리지 않도록 지운 배경과 얼굴점까지 담는다 */
export type Pack = { raw: Blob; mask: Blob; mask0: Blob | null; at: Scene["at"]; face: Box; found: Box; lm: Pt[] | null; noMatte: boolean; spots: Spot[] };
export async function pack(s: Scene): Promise<Pack> {
  const [raw, mask, mask0] = await Promise.all([blobOf(s.raw, "image/jpeg", 0.95), blobOf(s.mask, "image/png"), s.mask0 ? blobOf(s.mask0, "image/png") : null]);
  return { raw, mask, mask0, at: s.at, face: s.face, found: s.found, lm: s.lm?.map((p) => ({ ...p })) ?? null, noMatte: s.noMatte, spots: s.spots };
}
export async function unpack(p: Pack): Promise<Scene> {
  const [raw, mask, mask0] = await Promise.all([canvasOf(p.raw), canvasOf(p.mask), p.mask0 ? canvasOf(p.mask0) : undefined]);
  const d = (mask0 ?? mask).getContext("2d")!.getImageData(0, 0, raw.width, raw.height).data, a = new Uint8ClampedArray(raw.width * raw.height);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
  const { map, fg, calm, sideY } = dress(raw, a, p.lm, p.face, true);
  return { raw, mask, mask0, fg, calm, map, sideY, at: p.at, face: p.face, found: p.found, lm: p.lm, noMatte: p.noMatte, spots: p.spots };
}

/** face: 사진 좌표의 머리 상자. auto면 배경을 지운 뒤 머리 끝을 다시 재어 상자를 다듬는다 */
export async function prepare(p: Photo, face: Box, auto: boolean, say: (m: string) => void, need?: Box): Promise<Scene> {
  const cx = face.x + face.w / 2, cy = face.y + face.h / 2, H0 = Math.min(p.h, face.h * 3), W0 = Math.min(p.w, face.h * 2.9);
  let x = Math.max(0, Math.min(p.w - W0, cx - W0 / 2)), y = Math.max(0, Math.min(p.h - H0, cy - H0 * 0.42)), x1 = x + W0, y1 = y + H0;
  if (need) { x = Math.max(0, Math.min(x, need.x)); y = Math.max(0, Math.min(y, need.y)); x1 = Math.min(p.w, Math.max(x1, need.x + need.w)); y1 = Math.min(p.h, Math.max(y1, need.y + need.h)); }
  const W = x1 - x, H = y1 - y, k = Math.min(1, 1900 / Math.max(W, H));
  const { c: raw, g } = makeCanvas(W * k, H * k);
  g.drawImage(p.canvas, x, y, W, H, 0, 0, raw.width, raw.height);
  const w = raw.width, h = raw.height, box: Box = { x: (face.x - x) * k, y: (face.y - y) * k, w: face.w * k, h: face.h * k };
  say("배경을 지우는 중이에요"); await paint();
  let noMatte = false;
  const a = await matte(raw, (n) => say(n < 100 ? `배경 지우기 AI를 받는 중이에요 ${n}%\n처음 한 번만 받아요` : "배경을 지우는 중이에요"), box.w).catch((e) => { console.warn("배경 지우기 실패", e); noMatte = true; return new Uint8ClampedArray(w * h).fill(255); });
  say("피부를 살피는 중이에요"); await paint();
  const faces = (await findFaces(raw)).filter((l) => { const m = mid(l); return m.x > box.x && m.x < box.x + box.w && m.y > box.y && m.y < box.y + box.h; });
  const lm = faces.sort((q, r) => r[152].y - r[10].y - (q[152].y - q[10].y))[0] ?? null;
  const { I, map, fg, calm, sideY } = dress(raw, a, lm, box), spots = map ? findSpots(I, map) : [];
  const mk = makeCanvas(w, h), md = mk.g.createImageData(w, h);
  for (let i = 0; i < a.length; i++) md.data[i * 4 + 3] = a[i];
  mk.g.putImageData(md, 0, 0);
  let head = box;
  if (lm && auto) {
    const mx = mid(lm).x, r = (lm[454].x - lm[234].x) * 0.25; let crown = Math.floor(lm[10].y);
    for (; crown > 0; crown--) { let n = 0, t = 0; for (let q = Math.floor(mx - r); q < mx + r; q += 2) { t++; if (a[crown * w + q] > 150) n++; } if (n < t * 0.3) break; }
    head = headBox(lm, w, h, crown);
  }
  return { at: { x, y, k }, sideY, noMatte, raw, fg, calm, mask: mk.c, face: head, lm, map, spots, found: { x: head.x / k + x, y: head.y / k + y, w: head.w / k, h: head.h / k } };
}

const cache = new WeakMap<Scene, { key: string; heal: HTMLCanvasElement; both: HTMLCanvasElement; even: HTMLCanvasElement | null }>();
/** 잡티·흉터·다크서클을 고친 사람 그림(배경 포함). 끝까지 고친 그림을 한 번 만들어 두고, 보정 정도만큼 겹쳐 빠르게 조절한다 */
function skinDone(s: Scene, l: Look): HTMLCanvasElement {
  const base = s.calm ?? s.fg, calm = s.calm ? Math.min(1, l.amt / 40) : 0;
  const plain = () => { if (!calm) return s.fg; if (calm === 1) return base; const { c, g } = makeCanvas(s.fg.width, s.fg.height); g.drawImage(s.fg, 0, 0); g.globalAlpha = calm; g.drawImage(base, 0, 0); return c; };
  if (!s.map) return plain();
  const list = l.spots.filter((t) => !t.keep && on(l, t.kind === "scar" ? "scar" : "spot") > 0), dark = Math.min(1, on(l, "dark") / 100);
  // 잡티는 반쯤 남으면 얼룩처럼 보여, 정도가 60%만 되어도 완전히 지운다
  const wipe = list.length ? Math.min(1, l.amt / 60) : 0;
  // 피부톤은 반만 맞으면 오히려 얼룩져 보여, 정도가 60%만 되어도 다 맞춘다
  const even = (on({ ...l, amt: 100 }, "even") / 100) * Math.min(1, l.amt / 60);
  if (!wipe && !dark && !even) return plain();
  const key = JSON.stringify([list.map((t) => [t.x | 0, t.y | 0]), dark > 0]); let hit = cache.get(s);
  if (hit?.key !== key) {
    const a = makeCanvas(s.fg.width, s.fg.height), b = makeCanvas(s.fg.width, s.fg.height); a.g.drawImage(base, 0, 0);
    const im = a.g.getImageData(0, 0, a.c.width, a.c.height), I = { data: im.data, w: a.c.width, h: a.c.height };
    heal(I, list, s.map.fw, s.map); a.g.putImageData(im, 0, 0);
    if (s.lm) underEyes(I, s.lm, s.map.fw, 1);
    b.g.putImageData(im, 0, 0); hit = { key, heal: a.c, both: b.c, even: null }; cache.set(s, hit);
  }
  if (even && !hit!.even) {
    const e = makeCanvas(s.fg.width, s.fg.height); e.g.drawImage(dark ? hit!.both : hit!.heal, 0, 0);
    const im = e.g.getImageData(0, 0, e.c.width, e.c.height), m = (s.mask0 ?? s.mask).getContext("2d")!.getImageData(0, 0, e.c.width, e.c.height).data, a = new Uint8ClampedArray(m.length / 4);
    for (let i = 0; i < a.length; i++) a[i] = m[i * 4 + 3];
    evenSkin({ data: im.data, w: e.c.width, h: e.c.height }, a, s.map); e.g.putImageData(im, 0, 0); hit!.even = e.c;
  }
  const { c, g } = makeCanvas(s.fg.width, s.fg.height); g.drawImage(plain(), 0, 0);
  if (wipe) { g.globalAlpha = wipe; g.drawImage(hit!.heal, 0, 0); }
  if (dark) { g.globalAlpha = dark; g.drawImage(hit!.both, 0, 0); }
  if (even) { g.globalAlpha = even; g.drawImage(hit!.even!, 0, 0); }
  return c;
}

const mix = (c: string, g: number) => "#" + [1, 3, 5].map((i) => { const v = parseInt(c.slice(i, i + 2), 16); return Math.round(v + (255 - v) * g).toString(16).padStart(2, "0"); }).join("");

/** 색 보정과 얼굴 화사하게. 어두운 머리카락은 그대로 두고 피부 밝기만 참고 사진 수준(약 195)으로 올린다 */
function tone(g: CanvasRenderingContext2D, w: number, h: number, l: Look, lum: number, fx: number, fy: number, fr: number) {
  const D = l.dir / 100;
  const b = on(l, "br") / 100, k = 1 + on(l, "con") / 70, t = on(l, "tmp") * 0.9, A = on(l, "face");
  if (b === 1 && k === 1 && !t && !A && !D) return;
  // 피부인지는 둘레 색으로 판단한다. 점 하나씩 보면 어두운 사진에서 색이 튄 점만 덜 밝아져 얼룩이 된다
  const sm = Math.max(2, Math.round(w / 150)), lo = makeCanvas(w / sm, h / sm), hi2 = makeCanvas(w, h); lo.g.drawImage(g.canvas, 0, 0, lo.c.width, lo.c.height); hi2.g.drawImage(lo.c, 0, 0, w, h);
  const im = g.getImageData(0, 0, w, h), a = im.data, m0 = hi2.g.getImageData(0, 0, w, h).data, L0 = Math.max(60, Math.min(215, lum)), e60 = Math.max(0.45, Math.min(0.97, Math.log(0.765) / Math.log(L0 / 255))), E = 1 - ((1 - e60) * A) / 60;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    if (!a[i + 3]) continue;
    let R = a[i], G = a[i + 1], B = a[i + 2];
    if (A) {
      const q = 0.3 * R + 0.59 * G + 0.11 * B, s = Math.max(0, Math.min(1, (q - L0 * 0.38) / (L0 * 0.4)));
      // 붉은 기가 있는 피부에 집중하고, 회색인 머리카락 윤기와 흰 옷은 조금만 밝힌다
      const skin = Math.max(0, Math.min(1, ((m0[i] - m0[i + 2]) / Math.max(1, 0.3 * m0[i] + 0.59 * m0[i + 1] + 0.11 * m0[i + 2]) - 0.06) / 0.14)), far = Math.max(0.35, Math.min(1, 1.75 - (Math.hypot(x - fx, y - fy) / fr) * 0.6)), z = s * (0.3 + 0.7 * skin) * (far + (1 - far) * skin * 0.8); // 목도 피부면 얼굴과 함께 밝힌다
      const n = 255 * Math.pow(q / 255, 1 - (1 - E) * z), hi = Math.max(R, G, B) - q; // 밝아지는 만큼 색까지 진해지면 주황빛으로 떠서, 색은 덜 올린다(입술은 예외)
      const c = Math.min(Math.pow(n / Math.max(1, q), 0.55 + 0.45 * Math.max(0, Math.min(1, ((m0[i] - m0[i + 1]) / Math.max(1, 0.3 * m0[i] + 0.59 * m0[i + 1] + 0.11 * m0[i + 2]) - 0.3) / 0.1))), hi > 0 ? Math.max(0, 251 - n) / hi : 9);
      R = n + (R - q) * c; G = n + (G - q) * c; B = n + (B - q) * c;
    }
    if (D) { // 한쪽은 밝게, 반대쪽은 살짝 그늘지게
      const q = 0.3 * R + 0.59 * G + 0.11 * B, n = 1 + D * Math.max(-1, Math.min(1, (x - fx) / fr)) * (0.08 + 0.14 * Math.max(0, Math.min(1, (q - 50) / 90)));
      const m = Math.max(R, G, B, 1), v = Math.min(n, 253 / m > 1 ? 253 / m : 1); R *= v; G *= v; B *= v;
    }
    a[i] = (R * b - 128) * k + 128 + t; a[i + 1] = (G * b - 128) * k + 128 + t * 0.1; a[i + 2] = (B * b - 128) * k + 128 - t;
  }
  g.putImageData(im, 0, 0);
}
function sharpen(g: CanvasRenderingContext2D, w: number, h: number, v: number) {
  if (!v) return;
  const im = g.getImageData(0, 0, w, h), a = im.data, o = new Uint8ClampedArray(a), q = w * 4, m = v * 0.7;
  for (let y = 1; y < h - 1; y++) for (let i = y * q + 4, e = y * q + q - 4; i < e; i++) if (i % 4 !== 3) a[i] = o[i] + ((4 * o[i] - o[i - 4] - o[i + 4] - o[i - q] - o[i + q]) * m) / 2;
  g.putImageData(im, 0, 0);
}

function paintBg(g: CanvasRenderingContext2D, w: number, h: number, b: Bg, fx: number, fy: number, fr: number) {
  const v = g.createLinearGradient(0, 0, 0, h * 0.8); v.addColorStop(0, b.c); v.addColorStop(1, mix(b.c, b.grad / 100));
  g.fillStyle = v; g.fillRect(0, 0, w, h);
  if (b.glow) { const q = g.createRadialGradient(fx, fy, fr * 0.4, fx, fy, fr * 2.4); q.addColorStop(0, `rgba(255,255,255,${b.glow / 120})`); q.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = q; g.fillRect(0, 0, w, h); }
}

/** 작업판의 b 영역을 w×h 그림으로 만든다. rot: 얼굴 가운데를 축으로 돌리는 각도. before면 손대지 않은 원본 */
const lipCache = new WeakMap<Scene, HTMLCanvasElement | null>();
/** 작업판 크기의 입술 마스크. 한 번만 만든다 */
function lipsOf(s: Scene) {
  if (!lipCache.has(s)) {
    const { width: w, height: h } = s.fg, r = s.lm && lipMask(s.fg.getContext("2d")!.getImageData(0, 0, w, h).data, w, h, s.lm); let c: HTMLCanvasElement | null = null;
    if (r) { const t = makeCanvas(w, h), im = t.g.createImageData(r.a.w, r.a.h); for (let i = 0; i < r.m.length; i++) im.data[i * 4 + 3] = r.m[i] * 255; t.g.putImageData(im, r.a.x, r.a.y); c = t.c; }
    lipCache.set(s, c);
  }
  return lipCache.get(s)!;
}
export function compose(s: Scene, l: Look, b: Box, w: number, h: number, before = false, rot = 0): HTMLCanvasElement {
  const { c, g } = makeCanvas(w, h), k = c.width / b.w, f = s.face, ax = (f.x + f.w / 2 - b.x) * k, ay = (f.y + f.h / 2 - b.y) * k;
  const put = (t: CanvasRenderingContext2D, i: CanvasImageSource) => { t.save(); t.translate(ax, ay); t.rotate((rot * Math.PI) / 180); t.translate(-ax, -ay); t.drawImage(i, -b.x * k, -b.y * k, s.raw.width * k, s.raw.height * k); t.restore(); };
  const fy = ay + f.h * 0.1 * k, fr = (f.h / 2) * k, lum = s.map?.lum ?? 165;
  const person = () => { const p = makeCanvas(w, h); put(p.g, s.mask); p.g.globalCompositeOperation = "source-in"; put(p.g, skinDone(s, l)); p.g.globalCompositeOperation = "source-over"; return p; };
  // 얼굴 밝기를 맞춘 뒤에 입혀야 고른 색이 그대로 나온다
  const lips = (t: CanvasRenderingContext2D) => { const m = l.lip?.v ? lipsOf(s) : null; if (!m) return; const q = makeCanvas(w, h); put(q.g, m); const im = t.getImageData(0, 0, c.width, c.height); paintLips(im.data, q.g.getImageData(0, 0, c.width, c.height).data, l.lip!); t.putImageData(im, 0, 0); };
  if (before || l.keepBg) {
    g.fillStyle = "#d8d2c8"; g.fillRect(0, 0, w, h); put(g, s.raw);
    // 테두리 색을 고친 사람 그림은 마스크로 오려서 얹어야 머리카락 둘레가 번지지 않는다
    if (!before) { g.drawImage(person().c, 0, 0); tone(g, c.width, c.height, l, lum, ax, fy, fr); lips(g); sharpen(g, c.width, c.height, on(l, "sh") / 100); }
    return c;
  }
  const p = person();
  tone(p.g, c.width, c.height, l, lum, ax, fy, fr); lips(p.g);
  paintBg(g, c.width, c.height, l.bg, ax, ay, fr); g.drawImage(p.c, 0, 0);
  sharpen(g, c.width, c.height, on(l, "sh") / 100);
  return c;
}

/** 세 컷에서 둘째·셋째 칸에 넣을 다른 사진 */
export type Cut = { scene: Scene; spots: Spot[] } | null;
/** 다른 사진을 넣지 않은 칸은 첫 사진을 구도만 바꿔 채운다 */
const VARY: Partial<Comp>[] = [{ zoom: 118, rot: 5 }, { zoom: 78, rot: -3 }];

export type Output = { c: HTMLCanvasElement; fit: Fit; small: boolean };
export function output(s: Scene, l: Look, k: PresetKey, before = false, cuts: Cut[] = [], scale = 1): Output {
  const o = presetOf(k), p = { ...o, w: Math.round(o.w * scale), h: Math.round(o.h * scale) }, gap = Math.round(p.w * 0.06);
  const one = (sc: Scene, lk: Look, w: number, h: number) => { const { box, fit } = frame(sc.raw.width, sc.raw.height, sc.face, { w, h, head: p.head }, lk.cp, !lk.keepBg, sc.sideY, lk.crop); 
    // 아주 작은 규격은 크게 만든 뒤 반씩 줄여야 또렷하다
    let m = 1; while (h * m < 400) m *= 2;
    let c = compose(sc, lk, box, w * m, h * m, before, lk.cp.rot);
    for (; m > 1; m /= 2) { const t = makeCanvas((w * m) / 2, (h * m) / 2); t.g.drawImage(c, 0, 0, t.c.width, t.c.height); c = t.c; }
    return { c, fit, small: box.h < h * 0.8 };
  };
  if (l.lay === "one") return one(s, l, p.w, p.h);
  const { c, g } = makeCanvas(l.lay === "three" ? p.w * 3 + gap * 4 : p.w, l.lay === "three" ? p.h + gap * 2 : p.h);
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  if (l.lay === "border") { const o = one(s, l, p.w - gap * 2, p.h - gap * 2); g.drawImage(o.c, gap, gap); return { ...o, c }; }
  const first = one(s, l, p.w, p.h);
  g.drawImage(first.c, gap, gap);
  VARY.forEach((v, i) => {
    const t = cuts[i], cp = { ...l.cp, zoom: (l.cp.zoom * (v.zoom ?? 100)) / 100, rot: l.cp.rot + (v.rot ?? 0) };
    const o = t ? one(t.scene, { ...l, crop: null, cp: { ...l.cp, rot: levelAngle(t.scene.lm) }, spots: t.spots, keepBg: l.keepBg || t.scene.noMatte }, p.w, p.h) : one(s, { ...l, cp }, p.w, p.h);
    g.drawImage(o.c, gap * (i + 2) + p.w * (i + 1), gap);
  });
  return { ...first, c };
}
export function thumb(s: Scene, l: Look, w: number) {
  const p = PRESETS.r34, { box } = frame(s.raw.width, s.raw.height, s.face, p, { ...COMP, rot: l.cp.rot }, !l.keepBg, s.sideY, l.crop);
  return compose(s, l, box, w, Math.round((w * p.h) / p.w), false, l.cp.rot);
}
/** 보정 화면에서 크게 보여 줄 얼굴 영역 */
export const zoomBox = (s: Scene): Box => { const f = s.face, h = Math.min(s.raw.height, f.h * 1.08), w = Math.min(s.raw.width, h * 0.86); return { x: Math.max(0, Math.min(s.raw.width - w, f.x + f.w / 2 - w / 2)), y: Math.max(0, Math.min(s.raw.height - h, f.y + f.h * 0.52 - h / 2)), w, h }; };

/** 원본 사진에서 잘릴 영역. 사진 확인의 상자와 결과가 모두 이 값을 쓴다. custom: 사용자가 잡은 상자 */
export function cropOf(p: Photo, s: Scene, k: PresetKey, openTop: boolean, custom: Box | null, rot = 0) {
  const { x, k: z, y } = s.at, full = x < 0.5 && x + s.raw.width / z > p.w - 1; // 작업판 옆면이 사진 옆면과 같을 때만 몸 높이를 믿을 수 있다
  return frame(p.w, p.h, s.found, presetOf(k), { ...COMP, rot }, openTop, full ? y + s.sideY / z : -Infinity, custom);
}
export const toScene = (s: Scene, b: Box): Box => ({ x: (b.x - s.at.x) * s.at.k, y: (b.y - s.at.y) * s.at.k, w: b.w * s.at.k, h: b.h * s.at.k });
export const toPhoto = (s: Scene, b: Box): Box => ({ x: b.x / s.at.k + s.at.x, y: b.y / s.at.k + s.at.y, w: b.w / s.at.k, h: b.h / s.at.k });

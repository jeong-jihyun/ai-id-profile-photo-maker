/** 분위기·조명·보정값과 최종 합성 */
import { cropBox, PRESETS, type Box, type Preset, type PresetKey } from "./crop.ts";
import { findFaces, matte, type Pt } from "./ai.ts";
import { makeCanvas, type Photo } from "./photo.ts";
import { cleanEdges, findSpots, heal, mapFace, underEyes, type FaceMap, type Spot } from "./retouch.ts";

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
export type FixKey = "face" | "spot" | "scar" | "dark" | "br" | "con" | "tmp" | "sh";
export type Fix = Record<FixKey, number>;
export const FIXES: Record<FixKey, { name: string; min?: number; max?: number; unit?: string }> = {
  face: { name: "얼굴 화사하게", min: 0, max: 100, unit: "%" },
  spot: { name: "잡티 지우기" }, scar: { name: "흉터 지우기" },
  dark: { name: "다크서클 줄이기", min: 0, max: 100, unit: "%" },
  br: { name: "밝기", min: 85, max: 120, unit: "%" }, con: { name: "대비", min: -30, max: 30 },
  tmp: { name: "색감 (차갑게 – 따뜻하게)", min: -30, max: 30 }, sh: { name: "선명도", min: 0, max: 100, unit: "%" },
};
export const NONE: Fix = { face: 0, spot: 0, scar: 0, dark: 0, br: 100, con: 0, tmp: 0, sh: 0 };
export const QUICK: Record<string, { name: string; fix: Fix }> = {
  nat: { name: "자연스럽게", fix: { face: 60, spot: 1, scar: 1, dark: 70, br: 100, con: 0, tmp: 0, sh: 20 } },
  lit: { name: "화사하게", fix: { face: 80, spot: 1, scar: 1, dark: 90, br: 104, con: -3, tmp: 3, sh: 15 } },
  clr: { name: "또렷하게", fix: { face: 60, spot: 1, scar: 1, dark: 70, br: 101, con: 10, tmp: 0, sh: 60 } },
  raw: { name: "보정 없음", fix: NONE },
};
export type Look = { mood: MoodKey; keepBg: boolean; fix: Fix; off: Partial<Record<FixKey, boolean>>; spots: Spot[]; /** 보정 정도 0(원본)~100. 모든 보정값에 한꺼번에 곱한다 */ amt: number };
export const AMT = 50;
export const on = (l: Look, k: FixKey) => (l.off[k] ? NONE[k] : NONE[k] + ((l.fix[k] - NONE[k]) * l.amt) / 100);

/** 얼굴 둘레를 잘라 AI로 분석해 둔 작업판. 이후 편집은 모두 여기서 한다 */
export type Scene = { raw: HTMLCanvasElement; fg: HTMLCanvasElement; mask: HTMLCanvasElement; face: Box; lm: Pt[] | null; map: FaceMap | null; spots: Spot[]; found: Box; noMatte: boolean };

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

/** face: 사진 좌표의 머리 상자. auto면 배경을 지운 뒤 머리 끝을 다시 재어 상자를 다듬는다 */
export async function prepare(p: Photo, face: Box, auto: boolean, say: (m: string) => void): Promise<Scene> {
  const cx = face.x + face.w / 2, cy = face.y + face.h / 2, H = Math.min(p.h, face.h * 3), W = Math.min(p.w, face.h * 2.9);
  const x = Math.max(0, Math.min(p.w - W, cx - W / 2)), y = Math.max(0, Math.min(p.h - H, cy - H * 0.42)), k = Math.min(1, 1500 / Math.max(W, H));
  const { c: raw, g } = makeCanvas(W * k, H * k);
  g.drawImage(p.canvas, x, y, W, H, 0, 0, raw.width, raw.height);
  const w = raw.width, h = raw.height, box: Box = { x: (face.x - x) * k, y: (face.y - y) * k, w: face.w * k, h: face.h * k };
  say("배경을 지우는 중이에요"); await paint();
  let noMatte = false;
  const a = await matte(raw, (n) => say(n < 100 ? `배경 지우기 AI를 받는 중이에요 ${n}%\n처음 한 번만 받아요` : "배경을 지우는 중이에요")).catch((e) => { console.warn("배경 지우기 실패", e); noMatte = true; return new Uint8ClampedArray(w * h).fill(255); });
  say("피부를 살피는 중이에요"); await paint();
  const faces = (await findFaces(raw)).filter((l) => { const m = mid(l); return m.x > box.x && m.x < box.x + box.w && m.y > box.y && m.y < box.y + box.h; });
  const lm = faces.sort((q, r) => r[152].y - r[10].y - (q[152].y - q[10].y))[0] ?? null;
  const im = g.getImageData(0, 0, w, h), I = { data: im.data, w, h };
  cleanEdges(I, a);
  const map = lm ? mapFace(I, lm) : null, spots = map ? findSpots(I, map) : [];
  const fg = makeCanvas(w, h); fg.g.putImageData(im, 0, 0);
  const mk = makeCanvas(w, h), md = mk.g.createImageData(w, h);
  for (let i = 0; i < a.length; i++) md.data[i * 4 + 3] = a[i];
  mk.g.putImageData(md, 0, 0);
  let head = box;
  if (lm && auto) {
    const mx = mid(lm).x, r = (lm[454].x - lm[234].x) * 0.25; let crown = Math.floor(lm[10].y);
    for (; crown > 0; crown--) { let n = 0, t = 0; for (let q = Math.floor(mx - r); q < mx + r; q += 2) { t++; if (a[crown * w + q] > 150) n++; } if (n < t * 0.3) break; }
    head = headBox(lm, w, h, crown);
  }
  return { noMatte, raw, fg: fg.c, mask: mk.c, face: head, lm, map, spots, found: { x: head.x / k + x, y: head.y / k + y, w: head.w / k, h: head.h / k } };
}

const cache = new WeakMap<Scene, { key: string; heal: HTMLCanvasElement; both: HTMLCanvasElement }>();
/** 잡티·흉터·다크서클을 고친 사람 그림(배경 포함). 끝까지 고친 그림을 한 번 만들어 두고, 보정 정도만큼 겹쳐 빠르게 조절한다 */
function skinDone(s: Scene, l: Look): HTMLCanvasElement {
  if (!s.map) return s.fg;
  const list = l.spots.filter((t) => !t.keep && on(l, t.kind === "scar" ? "scar" : "spot") > 0), dark = Math.min(1, on(l, "dark") / 100);
  // 잡티는 반쯤 남으면 얼룩처럼 보여, 정도가 60%만 되어도 완전히 지운다
  const wipe = list.length ? Math.min(1, l.amt / 60) : 0;
  if (!wipe && !dark) return s.fg;
  const key = JSON.stringify(list.map((t) => [t.x | 0, t.y | 0])); let hit = cache.get(s);
  if (hit?.key !== key) {
    const a = makeCanvas(s.fg.width, s.fg.height), b = makeCanvas(s.fg.width, s.fg.height); a.g.drawImage(s.fg, 0, 0);
    const im = a.g.getImageData(0, 0, a.c.width, a.c.height), I = { data: im.data, w: a.c.width, h: a.c.height };
    heal(I, list, s.map.fw, s.map); a.g.putImageData(im, 0, 0);
    if (s.lm) underEyes(I, s.lm, s.map.fw, 1);
    b.g.putImageData(im, 0, 0); hit = { key, heal: a.c, both: b.c }; cache.set(s, hit);
  }
  const { c, g } = makeCanvas(s.fg.width, s.fg.height); g.drawImage(s.fg, 0, 0);
  if (wipe) { g.globalAlpha = wipe; g.drawImage(hit!.heal, 0, 0); }
  if (dark) { g.globalAlpha = dark; g.drawImage(hit!.both, 0, 0); }
  return c;
}

const mix = (c: string, g: number) => "#" + [1, 3, 5].map((i) => { const v = parseInt(c.slice(i, i + 2), 16); return Math.round(v + (255 - v) * g).toString(16).padStart(2, "0"); }).join("");

/** 색 보정과 얼굴 화사하게. 어두운 머리카락은 그대로 두고 피부 밝기만 참고 사진 수준(약 195)으로 올린다 */
function tone(g: CanvasRenderingContext2D, w: number, h: number, l: Look, lum: number, fx: number, fy: number, fr: number) {
  const b = on(l, "br") / 100, k = 1 + on(l, "con") / 70, t = on(l, "tmp") * 0.9, A = on(l, "face");
  if (b === 1 && k === 1 && !t && !A) return;
  const im = g.getImageData(0, 0, w, h), a = im.data, L0 = Math.max(60, Math.min(215, lum)), e60 = Math.max(0.45, Math.min(0.97, Math.log(0.765) / Math.log(L0 / 255))), E = 1 - ((1 - e60) * A) / 60;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    if (!a[i + 3]) continue;
    let R = a[i], G = a[i + 1], B = a[i + 2];
    if (A) {
      const q = 0.3 * R + 0.59 * G + 0.11 * B, s = Math.max(0, Math.min(1, (q - L0 * 0.38) / (L0 * 0.4)));
      // 붉은 기가 있는 피부에 집중하고, 회색인 머리카락 윤기와 흰 옷은 조금만 밝힌다
      const skin = Math.max(0, Math.min(1, ((R - B) / Math.max(1, q) - 0.06) / 0.14)), z = s * (0.3 + 0.7 * skin) * Math.max(0.35, Math.min(1, 1.75 - (Math.hypot(x - fx, y - fy) / fr) * 0.6));
      const n = 255 * Math.pow(q / 255, 1 - (1 - E) * z), hi = Math.max(R, G, B) - q; // 밝기만 올리고 핏기(색)는 지킨다
      const c = Math.min((n / Math.max(1, q)) * (1 - 0.04 * z), hi > 0 ? Math.max(0, 251 - n) / hi : 9);
      R = n + (R - q) * c; G = n + (G - q) * c; B = n + (B - q) * c;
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

/** 작업판의 b 영역을 w×h 그림으로 만든다. before면 손대지 않은 원본 */
export function compose(s: Scene, l: Look, b: Box, w: number, h: number, before = false): HTMLCanvasElement {
  const { c, g } = makeCanvas(w, h), k = c.width / b.w, put = (t: CanvasRenderingContext2D, i: CanvasImageSource) => t.drawImage(i, -b.x * k, -b.y * k, s.raw.width * k, s.raw.height * k);
  const f = s.face, fx = (f.x + f.w / 2 - b.x) * k, fy = (f.y + f.h * 0.6 - b.y) * k, fr = (f.h / 2) * k, lum = s.map?.lum ?? 165;
  if (before || l.keepBg) {
    g.fillStyle = "#d8d2c8"; g.fillRect(0, 0, w, h); put(g, s.raw);
    // 테두리 색을 고친 사람 그림은 마스크로 오려서 얹어야 머리카락 둘레가 번지지 않는다
    if (!before) { const p = makeCanvas(w, h); put(p.g, s.mask); p.g.globalCompositeOperation = "source-in"; put(p.g, skinDone(s, l)); g.drawImage(p.c, 0, 0); }
    if (!before) { tone(g, c.width, c.height, l, lum, fx, fy, fr); sharpen(g, c.width, c.height, on(l, "sh") / 100); }
    return c;
  }
  const p = makeCanvas(w, h); put(p.g, s.mask); p.g.globalCompositeOperation = "source-in"; put(p.g, skinDone(s, l)); p.g.globalCompositeOperation = "source-over";
  tone(p.g, c.width, c.height, l, lum, fx, fy, fr);
  const m = MOODS[l.mood], bg = g.createLinearGradient(0, 0, 0, h * 0.8); bg.addColorStop(0, m.c); bg.addColorStop(1, mix(m.c, m.grad));
  g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); g.drawImage(p.c, 0, 0);
  sharpen(g, c.width, c.height, on(l, "sh") / 100);
  return c;
}
export function output(s: Scene, l: Look, k: PresetKey, before = false) {
  const p: Preset = PRESETS[k], { box, fit } = cropBox(s.raw.width, s.raw.height, s.face, p, !l.keepBg);
  return { c: compose(s, l, box, p.w, p.h, before), fit, small: box.h < p.h * 0.8, p };
}
export function thumb(s: Scene, l: Look, w: number) {
  const p = PRESETS.r34, { box } = cropBox(s.raw.width, s.raw.height, s.face, p, !l.keepBg);
  return compose(s, l, box, w, Math.round((w * p.h) / p.w));
}
/** 보정 화면에서 크게 보여 줄 얼굴 영역 */
export const zoomBox = (s: Scene): Box => { const f = s.face, h = Math.min(s.raw.height, f.h * 1.08), w = Math.min(s.raw.width, h * 0.86); return { x: Math.max(0, Math.min(s.raw.width - w, f.x + f.w / 2 - w / 2)), y: Math.max(0, Math.min(s.raw.height - h, f.y + f.h * 0.52 - h / 2)), w, h }; };

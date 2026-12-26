export type Box = { x: number; y: number; w: number; h: number };
type BaseKey = "sns" | "r34" | "p35" | "jk" | "sr";
/** 정해 둔 규격 이름, 또는 사용자가 넣은 "가로x세로" 픽셀 */
export type PresetKey = BaseKey | `${number}x${number}`;
export type Preset = { name: string; note: string; w: number; h: number; head: number; file: string; /** 인쇄 크기 */ cm?: string };

/** head: 머리(머리 끝~턱)가 사진 세로에서 차지하는 비율. 파이썬 profilephoto/make.py 와 같은 값. */
export const PRESETS: Record<BaseKey, Preset> = {
  sns: { name: "SNS 정사각형", note: "800 × 800", w: 800, h: 800, head: 0.45, file: "SNS" },
  r34: { name: "이력서 3×4", note: "354 × 472", w: 354, h: 472, head: 0.55, file: "이력서3x4", cm: "3 × 4" },
  p35: { name: "3.5×4.5", note: "연습용", w: 413, h: 531, head: 0.6, file: "3.5x4.5", cm: "3.5 × 4.5" },
  // 채용 사이트 규격은 바뀔 수 있다(2026년 7월 안내 기준). 화면에도 그렇게 적는다
  jk: { name: "잡코리아", note: "103 × 132", w: 103, h: 132, head: 0.55, file: "잡코리아" },
  sr: { name: "사람인", note: "100 × 140", w: 100, h: 140, head: 0.55, file: "사람인" },
};
export const SIDE = { min: 60, max: 2000 };
/** 사용자가 넣은 가로·세로가 쓸 수 있는 값인지. 너무 길쭉하면 얼굴이 들어가지 않는다 */
export const sizeOk = (w: number, h: number) => [w, h].every((n) => Number.isInteger(n) && n >= SIDE.min && n <= SIDE.max) && w / h >= 0.5 && w / h <= 1.5;
const made = new Map<string, Preset>(); // 같은 크기에는 늘 같은 값을 돌려준다(화면이 바뀐 줄 알고 다시 만들지 않게)
export function presetOf(k: PresetKey): Preset {
  if (k in PRESETS) return PRESETS[k as BaseKey];
  const old = made.get(k); if (old) return old;
  const [w, h] = k.split("x").map(Number);
  if (!sizeOk(w, h)) return PRESETS.r34;
  const p: Preset = { name: "직접 입력", note: `${w} × ${h}`, w, h, head: w / h > 0.9 ? 0.45 : 0.55, file: `${w}x${h}` };
  made.set(k, p); return p;
}
/** 인쇄 규격을 같은 실제 크기의 큰 사진으로 저장할 때의 배율. 세로가 약 1200픽셀이 된다 */
export const bigScale = (p: Preset) => (p.cm ? (p.w === 354 ? 1200 / 472 : 1350 / 531) : 0);

export type Fit = "none" | "shift" | "shrink";

/** 얼굴 상자를 기준으로 자를 영역. 사진 밖으로 나가면 안으로 밀고, 그래도 모자라면 줄인다(흰 띠를 만들지 않는다).
 *  openTop: 배경을 새로 칠할 때는 머리 위가 모자라도 배경으로 채울 수 있어 위로는 나가도 된다. */
export function cropBox(W: number, H: number, face: Box, p: Preset, openTop = false): { box: Box; fit: Fit } {
  const ratio = p.w / p.h;
  let h = face.h / p.head;
  let fit: Fit = "none";
  const max = openTop ? W / ratio : Math.min(H, W / ratio);
  if (h > max * 1.01) fit = "shrink";
  h = Math.min(h, max);
  const w = h * ratio;
  const x0 = face.x + face.w / 2 - w / 2;
  const y0 = face.y + face.h / 2 + h * 0.08 - h / 2;
  const x = Math.max(0, Math.min(W - w, x0));
  const y = openTop ? Math.min(H - h, y0) : Math.max(0, Math.min(H - h, y0));
  if (fit === "none" && (Math.abs(x - x0) > h * 0.01 || Math.abs(y - y0) > h * 0.01)) fit = "shift";
  return { box: { x, y, w, h }, fit };
}

/** 처음 보여 줄 얼굴 상자. 자동 인식이 아니라 가운데 위쪽 시작 위치다. */
export function startFace(W: number, H: number): Box {
  const h = Math.min(H * 0.38, W * 0.75);
  const w = h * 0.76;
  return { x: (W - w) / 2, y: Math.min(H * 0.15, H - h), w, h };
}

export function clampFace(W: number, H: number, f: Box): Box {
  const min = Math.min(W, H) * 0.08;
  const w = Math.max(min, Math.min(W, f.w));
  const h = Math.max(min, Math.min(H, f.h));
  return { w, h, x: Math.max(0, Math.min(W - w, f.x)), y: Math.max(0, Math.min(H - h, f.y)) };
}

/** 사진을 시계 방향으로 90도 돌렸을 때 얼굴 상자의 새 위치 */
export const turnFace = (H: number, f: Box): Box => ({ x: H - f.y - f.h, y: f.x, w: f.h, h: f.w });

/** 구도: 인물 크기(%), 위아래 위치(%), 기울기(도) */
export type Comp = { zoom: number; y: number; rot: number };
export const COMP: Comp = { zoom: 100, y: 0, rot: 0 };

/** 구도를 적용한 자를 영역. 그림은 얼굴 가운데를 축으로 rot만큼 돌려 그린다.
 *  sideY: 몸이 사진 좌우 끝에 닿기 시작하는 높이. 그 아래에서 사진 밖을 비추면 잘린 팔이 보이므로 안으로 밀거나 줄인다.
 *  base: 사용자가 상자로 잡은 영역. 있으면 머리 비율로 계산하지 않고 그 영역에서 시작한다(구도가 처음 값이면 그대로 잘린다).
 *  openTop=false(원래 배경)이면 네 모서리가 모두 사진 안에 있어야 한다. */
export function frame(W: number, H: number, face: Box, p: { w: number; h: number; head: number }, cp: Comp, openTop: boolean, sideY: number, base?: Box | null): { box: Box; fit: Fit } {
  const ratio = p.w / p.h, a = (-cp.rot * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const fx = face.x + face.w / 2, fy = face.y + face.h / 2, side = openTop ? sideY : -Infinity;
  const h0 = (base ? base.h : face.h / p.head) / (cp.zoom / 100);
  const u = base ? 0.5 + (fx - base.x - base.w / 2) / (base.h * ratio) : 0.5, v = base ? (fy - base.y) / base.h : 0.42;
  let h = h0;
  for (let n = 0; n < 160; n++, h *= 0.985) {
    const w = h * ratio, x0 = fx - w * u, y0 = fy - h * v - (cp.y / 100) * h;
    let x = x0, y = y0, bad = true;
    for (let t = 0; t < 8 && bad; t++) {
      let l = 0, r = 0, u = 0, d = 0;
      for (let k = 0; k <= 16; k++) for (const e of [0, 1]) {
        const dx = x + e * w - fx, dy = y + (k / 16) * h - fy, px = fx + dx * cos - dy * sin, py = fy + dx * sin + dy * cos;
        if (py > H) d = Math.max(d, py - H);
        if (!openTop && py < 0) u = Math.max(u, -py);
        if (py > side) { if (px < 0) l = Math.max(l, -px); if (px > W) r = Math.max(r, px - W); }
      }
      bad = Math.max(l, r, u, d) > 0.5;
      if (!bad) break;
      if ((l > 0.5 && r > 0.5) || (u > 0.5 && d > 0.5)) break; // 양쪽이 다 모자라면 줄이는 수밖에 없다
      x += l > 0.5 ? l * 1.01 : r > 0.5 ? -r * 1.01 : 0; y += d > 0.5 ? -d * 1.01 : u > 0.5 ? u * 1.01 : 0;
    }
    if (bad) continue;
    const fit: Fit = h < h0 * 0.98 ? "shrink" : Math.abs(x - x0) > h * 0.01 || Math.abs(y - y0) > h * 0.01 ? "shift" : "none";
    return { box: { x, y, w, h }, fit };
  }
  return cropBox(W, H, face, { ...p, name: "", note: "", file: "" }, openTop);
}

/** 자를 영역에서 거꾸로 짐작한 머리 상자. 얼굴을 자동으로 찾지 못했을 때 쓴다 */
export const faceFrom = (b: Box, head: number): Box => { const h = b.h * head, w = h * 0.76; return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h * 0.42 - h / 2, w, h }; };

/** 두 눈이 수평이 되게 돌릴 각도. 1도보다 작으면 그대로 두고 12도까지만 돌린다 */
export function levelAngle(lm: { x: number; y: number }[] | null): number {
  if (!lm) return 0;
  const a = (Math.atan2(lm[263].y - lm[33].y, lm[263].x - lm[33].x) * 180) / Math.PI;
  return Math.abs(a) < 1 ? 0 : Math.max(-12, Math.min(12, -Math.round(a * 2) / 2));
}
/** 얼굴 가운데를 축으로 돌려 그린 영역이 원본 사진에서 차지하는 범위 */
export function spread(b: Box, f: Box, rot: number): Box {
  const a = (-rot * Math.PI) / 180, fx = f.x + f.w / 2, fy = f.y + f.h / 2, c = Math.cos(a), n = Math.sin(a);
  const p = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => { const dx = b.x + u * b.w - fx, dy = b.y + v * b.h - fy; return [fx + dx * c - dy * n, fy + dx * n + dy * c]; });
  const x = Math.min(...p.map((q) => q[0])), y = Math.min(...p.map((q) => q[1]));
  return { x, y, w: Math.max(...p.map((q) => q[0])) - x, h: Math.max(...p.map((q) => q[1])) - y };
}

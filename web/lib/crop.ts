export type Box = { x: number; y: number; w: number; h: number };
export type PresetKey = "sns" | "r34" | "p35";
export type Preset = { name: string; note: string; w: number; h: number; head: number; file: string };

/** head: 머리(머리 끝~턱)가 사진 세로에서 차지하는 비율. 파이썬 profilephoto/make.py 와 같은 값. */
export const PRESETS: Record<PresetKey, Preset> = {
  sns: { name: "SNS 정사각형", note: "800 × 800", w: 800, h: 800, head: 0.45, file: "SNS" },
  r34: { name: "이력서 3×4", note: "354 × 472", w: 354, h: 472, head: 0.55, file: "이력서3x4" },
  p35: { name: "3.5×4.5", note: "연습용", w: 413, h: 531, head: 0.6, file: "3.5x4.5" },
};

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

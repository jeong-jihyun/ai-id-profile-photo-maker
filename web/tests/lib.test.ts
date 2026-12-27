import test from "node:test";
import assert from "node:assert/strict";
import { layout, PAPERS } from "../lib/print.ts";
import { bigScale, COMP, faceFrom, levelAngle, presetOf, sizeOk, spread, frame, cropBox, PRESETS, startFace, clampFace, turnFace, type PresetKey } from "../lib/crop.ts";
import { checkPixels } from "../lib/quality.ts";
import { setDpi } from "../lib/dpi.ts";

const inside = (W: number, H: number, b: { x: number; y: number; w: number; h: number }) =>
  b.x >= -0.01 && b.y >= -0.01 && b.x + b.w <= W + 0.01 && b.y + b.h <= H + 0.01;

test("여유가 충분하면 머리 비율이 규격대로 나온다", () => {
  const f = { x: 292, y: 196, w: 316, h: 424 };
  const { box, fit } = cropBox(900, 1200, f, PRESETS.r34);
  assert.equal(fit, "none");
  assert.ok(Math.abs(f.h / box.h - 0.55) < 1e-6);
  assert.ok(Math.abs(box.w / box.h - 354 / 472) < 1e-6);
  assert.ok(Math.abs(box.x + box.w / 2 - 450) < 1e-6);
});
test("가장자리 얼굴은 안으로 밀고, 너무 크면 줄인다", () => {
  assert.equal(cropBox(2000, 2000, { x: 0, y: 0, w: 200, h: 260 }, PRESETS.r34).fit, "shift");
  assert.equal(cropBox(900, 1200, { x: 100, y: 50, w: 700, h: 900 }, PRESETS.sns).fit, "shrink");
});
test("어떤 상자를 줘도 자른 영역은 사진 안, 비율은 규격 그대로", () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 3000; i++) {
    const W = 200 + rnd() * 4000, H = 200 + rnd() * 4000;
    const f = clampFace(W, H, { x: rnd() * W, y: rnd() * H, w: rnd() * W, h: rnd() * H });
    assert.ok(inside(W, H, f));
    for (const k of Object.keys(PRESETS) as (keyof typeof PRESETS)[]) {
      const { box } = cropBox(W, H, f, PRESETS[k]);
      assert.ok(inside(W, H, box)); assert.ok(Math.abs(box.w / box.h - PRESETS[k].w / PRESETS[k].h) < 1e-6);
    }
  }
});
test("시작 상자와 돌린 상자도 사진 안", () => {
  for (const [W, H] of [[900, 1200], [4000, 3000], [600, 2400], [3000, 700]]) {
    const f = startFace(W, H); assert.ok(inside(W, H, f)); assert.ok(inside(H, W, turnFace(H, f)));
  }
});
test("품질 점검: 어두움·밝음·흐림·작음", () => {
  const flat = (v: number) => new Uint8ClampedArray(50 * 50 * 4).fill(v);
  assert.deepEqual(checkPixels(flat(10), 50, 50, 300), { size: "warn", light: "dark", sharp: "warn" });
  assert.equal(checkPixels(flat(250), 50, 50, 900).light, "bright");
  const chk = flat(0); for (let i = 0; i < 2500; i++) if ((i + ((i / 50) | 0)) % 2) chk.fill(255, i * 4, i * 4 + 4);
  assert.deepEqual(checkPixels(chk, 50, 50, 900), { size: "ok", light: "ok", sharp: "ok" });
});
test("JPG에 300dpi가 적힌다", () => {
  const j = new Uint8Array(30); j.set([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1]);
  assert.deepEqual([...setDpi(j, "image/jpeg").slice(13, 18)], [1, 1, 44, 1, 44]);
  const e = new Uint8Array([255, 216, 255, 225, 0, 4, 0, 0]); assert.equal(setDpi(e, "image/jpeg").length, 26);
});

// ── 2단계: 보정과 배경 ──
import { blur, cleanEdges, evenSkin, findSpots, heal, type FaceMap, type Img, snapSpot } from "../lib/retouch.ts";
import { keepMain } from "../lib/ai.ts";

/** 고른 피부 위에 붉은 잡티, 가는 흉터, 검은 점을 하나씩 그린 시험용 얼굴 */
function fakeSkin(): { im: Img; f: FaceMap } {
  const w = 300, h = 300, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const n = ((x * 7 + y * 13) % 5) - 2, p = (y * w + x) * 4; let c = [206 + n, 164 + n, 146 + n];
    if (Math.hypot(x - 90, y - 90) < 5) c = [180, 105, 95];
    if (Math.hypot(x - 210, y - 200) < 2.6) c = [70, 48, 42];
    if (y > 225 && y < 250 && Math.abs(x - (y - 100)) < 1.6) c = [165, 95, 85];
    data.set([...c, 255], p);
  }
  const skin = new Uint8Array(w * h).fill(1);
  return { im: { data, w, h }, f: { x0: 0, y0: 0, w, h, skin, area: skin, fw: 300, lum: 172, eye: 60 } };
}
test("잡티·흉터·점을 구분하고 점은 남긴다", () => {
  const { im, f } = fakeSkin(), s = findSpots(im, f), at = (x: number, y: number) => s.find((t) => Math.hypot(t.x - x, t.y - y) < 8);
  assert.equal(s.length, 3);
  assert.equal(at(90, 90)?.kind, "spot"); assert.equal(at(138, 238)?.kind, "scar");
  assert.equal(at(210, 200)?.kind, "mole"); assert.equal(at(210, 200)?.keep, true);
});
test("지운 자리는 주변 피부색이 되고, 먼 곳은 1도 바뀌지 않는다", () => {
  const { im, f } = fakeSkin(), old = new Uint8ClampedArray(im.data), s = findSpots(im, f).filter((t) => !t.keep);
  heal(im, s, f.fw, f);
  for (const [x, y] of [[90, 90], [138, 238]]) { const p = (y * im.w + x) * 4; assert.ok(Math.abs(im.data[p] - 206) < 9 && Math.abs(im.data[p + 1] - 164) < 9, `${x},${y}: ${im.data.slice(p, p + 3)}`); }
  for (const [x, y] of [[210, 200], [20, 20], [280, 40]]) { const p = (y * im.w + x) * 4; assert.deepEqual([...im.data.slice(p, p + 4)], [...old.slice(p, p + 4)]); }
});
test("고른 색은 흐려도 그대로다", () => { for (const v of blur(new Float32Array(400).fill(7), 20, 20, 3)) assert.ok(Math.abs(v - 7) < 1e-3); });
test("사람에서 떨어진 조각만 지운다", () => {
  const a = new Float32Array(100); for (let i = 0; i < 40; i++) a[i] = 1; a[99] = 0.9; keepMain(a, 10, 10);
  assert.equal(a[99], 0); assert.equal(a[5], 1);
});
test("반투명한 테두리는 사람 색으로 바뀐다", () => {
  const w = 40, h = 10, d = new Uint8ClampedArray(w * h * 4), a = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) { const x = i % w; a[i] = x < 18 ? 255 : x < 22 ? 100 : 0; d.set(x < 18 ? [30, 25, 25, 255] : [240, 240, 240, 255], i * 4); }
  cleanEdges({ data: d, w, h }, a); assert.ok(d[(5 * w + 19) * 4] < 60);
});
test("배경을 새로 칠하면 머리 위로는 넘어가도 된다", () => {
  const { box } = cropBox(900, 1200, { x: 300, y: 10, w: 300, h: 400 }, PRESETS.r34, true);
  assert.ok(box.y < 0 && box.y + box.h <= 1200);
});

const corners = (b: { x: number; y: number; w: number; h: number }, f: { x: number; y: number; w: number; h: number }, rot: number) => {
  const a = (-rot * Math.PI) / 180, fx = f.x + f.w / 2, fy = f.y + f.h / 2;
  return [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => { const dx = b.x + u * b.w - fx, dy = b.y + v * b.h - fy; return [fx + dx * Math.cos(a) - dy * Math.sin(a), fy + dx * Math.sin(a) + dy * Math.cos(a)]; });
};
test("구도를 어떻게 바꿔도 비율이 맞고, 잘린 몸이나 사진 밖이 보이지 않는다", () => {
  const W = 1000, H = 1300, face = { x: 350, y: 300, w: 300, h: 380 };
  for (const p of Object.values(PRESETS)) for (const zoom of [60, 100, 140]) for (const y of [-15, 0, 15]) for (const rot of [-12, 0, 12]) for (const open of [true, false]) {
    const { box } = frame(W, H, face, p, { zoom, y, rot }, open, 900);
    assert.ok(Math.abs(box.w / box.h - p.w / p.h) < 1e-6);
    for (const [px, py] of corners(box, face, rot)) {
      assert.ok(py <= H + 1, `아래 ${py}`);
      if (!open) assert.ok(px >= -1 && px <= W + 1 && py >= -1, `사진 밖 ${px},${py}`);
      else if (py > 901) assert.ok(px >= -1 && px <= W + 1, `옆 ${px}`);
    }
  }
});
test("기본 구도는 얼굴을 정한 크기로 가운데 둔다", () => {
  const face = { x: 850, y: 700, w: 300, h: 380 }, p = PRESETS.r34, { box, fit } = frame(2000, 2600, face, p, COMP, true, 2600);
  assert.equal(fit, "none"); assert.ok(Math.abs(face.h / box.h - p.head) < 0.001); assert.ok(Math.abs(box.x + box.w / 2 - 1000) < 0.5);
});
test("상자로 잡은 영역은 조금도 바뀌지 않고 그대로 잘린다", () => {
  const face = { x: 350, y: 300, w: 300, h: 380 };
  for (const p of Object.values(PRESETS)) for (const [x, y, h] of [[10, 40, 700], [200, 250, 560], [90, 600, 690], [0, 0, 900]]) {
    const base = { x, y, h, w: (h * p.w) / p.h }; if (x + base.w > 1000) continue;
    const { box, fit } = frame(1000, 1300, face, p, COMP, false, 0, base);
    assert.equal(fit, "none"); for (const k of ["x", "y", "w", "h"] as const) assert.ok(Math.abs(box[k] - base[k]) < 1e-6, `${k} ${box[k]} ${base[k]}`);
  }
});
test("자를 영역에서 짐작한 얼굴로 다시 계산해도 같은 영역이 나온다", () => {
  const p = PRESETS.r34, b = { x: 200, y: 200, w: 600, h: 800 }, { box } = frame(1000, 1300, faceFrom(b, p.head), p, COMP, false, 0);
  assert.ok(Math.abs(box.x - b.x) < 0.01 && Math.abs(box.y - b.y) < 0.01 && Math.abs(box.h - b.h) < 0.01);
});
const skin = (W: number, H: number, at: (x: number, y: number) => number) => { const data = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = at(x, y), p = (y * W + x) * 4; data[p] = v; data[p + 1] = v * 0.8; data[p + 2] = v * 0.65; data[p + 3] = 255; } return { data, w: W, h: H }; };
const whole = (W: number, H: number, fw: number) => ({ x0: 0, y0: 0, w: W, h: H, skin: new Uint8Array(W * H).fill(1), area: new Uint8Array(W * H).fill(1), fw, lum: 165, eye: 0 });
test("턱선처럼 그늘이 지나는 곳을 눌러도 밝은 얼룩이 생기지 않는다", () => {
  const at = (_: number, y: number) => 200 - 80 / (1 + Math.exp(-(y - 60) / 3)), im = skin(120, 120, at);
  heal(im, [{ kind: "spot", x: 60, y: 66, r: 7, keep: false, mine: true }], 400, whole(120, 120, 400));
  for (let y = 50; y < 82; y++) for (let x = 48; x < 72; x++) { const v = im.data[(y * 120 + x) * 4], ok = at(x, y); assert.ok(Math.abs(v - ok) < 22, `${x},${y}: ${v} (원래 ${ok.toFixed(0)})`); }
});
test("잡티 옆을 눌러도 잡티 자리를 찾아 지우고, 옷·머리카락은 누르지 않는다", () => {
  const im = skin(160, 160, (x, y) => (Math.hypot(x - 84, y - 78) < 4 ? 130 : 200)), f = whole(160, 160, 400), s = snapSpot(im, 78, 82, f);
  assert.ok(s && Math.hypot(s.x - 84, s.y - 78) < 1.5, JSON.stringify(s));
  heal(im, [s], 400, f); assert.ok(Math.abs(im.data[(78 * 160 + 84) * 4] - 200) < 4);
  assert.equal(snapSpot(skin(160, 160, () => 30), 80, 80, f), null);
});
test("4×6 인화지에 3×4는 9장, 3.5×4.5는 8장이 겹치지 않고 여백 안에 들어간다", () => {
  for (const [p, n] of [[PRESETS.r34, 9], [PRESETS.p35, 8]] as const) {
    const s = layout(p.w, p.h); assert.equal(s.n, n); assert.equal(s.w * s.h, 1200 * 1800);
    s.cells.forEach((a, i) => { assert.ok(a.x >= 35 && a.y >= 35 && a.x + p.w <= s.w - 35 && a.y + p.h <= s.h - 35);
      s.cells.slice(i + 1).forEach((b) => assert.ok(Math.abs(a.x - b.x) >= p.w + 20 || Math.abs(a.y - b.y) >= p.h + 20)); });
  }
});
test("5×7과 A4에도 여백 안에 겹치지 않게 놓는다", () => {
  for (const k of ["p57", "a4"] as const) for (const p of [PRESETS.r34, PRESETS.p35]) {
    const s = layout(p.w, p.h, k), m = PAPERS[k].margin; assert.ok(s.n > layout(p.w, p.h).n);
    for (const a of s.cells) assert.ok(a.x >= m && a.y >= m && a.x + p.w <= s.w - m && a.y + p.h <= s.h - m);
  }
});
test("직접 넣은 크기와 고화질 배율", () => {
  assert.deepEqual([presetOf("160x200").w, presetOf("160x200").h], [160, 200]);
  assert.equal(presetOf("160x200"), presetOf("160x200"));
  assert.equal(presetOf("9999x10"), PRESETS.r34); assert.ok(!sizeOk(100, 500) && !sizeOk(10, 10) && sizeOk(900, 1200));
  const z = bigScale(PRESETS.r34); assert.deepEqual([Math.round(354 * z), Math.round(472 * z)], [900, 1200]);
  const y = bigScale(PRESETS.p35); assert.deepEqual([Math.round(413 * y), Math.round(531 * y)], [1050, 1350]);
});
test("기울어진 얼굴은 두 눈이 수평이 되는 만큼만 돌린다", () => {
  const lm = (d: number) => { const a = Array.from({ length: 468 }, () => ({ x: 0, y: 0 })), t = (d * Math.PI) / 180; a[33] = { x: 100, y: 100 }; a[263] = { x: 100 + 90 * Math.cos(t), y: 100 + 90 * Math.sin(t) }; return a; };
  assert.equal(levelAngle(lm(6)), -6); assert.equal(levelAngle(lm(-4)), 4); assert.equal(levelAngle(lm(0.6)), 0); assert.equal(levelAngle(lm(30)), -12); assert.equal(levelAngle(null), 0);
  const v = spread({ x: 0, y: 0, w: 100, h: 100 }, { x: 40, y: 40, w: 20, h: 20 }, 10); assert.ok(v.x < 0 && v.w > 100 && Math.abs(v.x + v.w / 2 - 50) < 1e-6);
});
test("피부톤 맞추기는 색 얼룩을 고르고, 밝기와 점은 지킨다(밝은 피부·어두운 피부)", () => {
  for (const base of [[214, 172, 148], [122, 84, 62]]) {
    const W = 300, H = 300, data = new Uint8ClampedArray(W * H * 4), at = (x: number, y: number) => (y * W + x) * 4;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const t = Math.hypot(x - 90, y - 150) < 34 ? 1 : 0, m = Math.hypot(x - 200, y - 150) < 3 ? 0.35 : 1; data.set([(base[0] + t * 14) * m, (base[1] - t * 7) * m, (base[2] - t * 8) * m, 255], at(x, y)); }
    const luma = (p: number) => 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2], red = (x: number, y: number) => data[at(x, y)] - data[at(x, y) + 1];
    const gap = red(90, 150) - red(240, 60), l0 = luma(at(240, 60));
    evenSkin({ data, w: W, h: H }, new Uint8ClampedArray(W * H).fill(255), { ...whole(W, H, 300), lum: l0 });
    assert.ok(red(90, 150) - red(240, 60) < gap * 0.65, "얼룩이 남음"); assert.ok(Math.abs(luma(at(240, 60)) - l0) < 3, "피부 밝기가 바뀜"); assert.ok(luma(at(200, 150)) < l0 * 0.55, "점이 사라짐");
  }
});

import { fuse } from "../lib/ai.ts";
import { denoise } from "../lib/noise.ts";
const disc = (w: number, h: number, x: number, y: number, r: number) => { const a = new Float32Array(w * h); for (let q = 0; q < h; q++) for (let p = 0; p < w; p++) if (Math.hypot(p - x, q - y) < r) a[q * w + p] = 1; return a; };
test("머리 옆에 붙은 물건은 떼고, 머리카락 끝은 남기고, 얼굴에 난 구멍은 메운다", () => {
  const w = 200, h = 200, u = disc(w, h, 100, 100, 50), m = Float32Array.from(u), at = (x: number, y: number) => y * w + x;
  for (let y = 80; y < 120; y++) for (let x = 148; x < 185; x++) m[at(x, y)] = 1; // 뒤쪽 물건
  for (let y = 95; y < 105; y++) for (let x = 95; x < 105; x++) m[at(x, y)] = 0; // 구멍
  for (let x = 46; x < 51; x++) m[at(x, 100)] = 0.6; // 삐져나온 머리카락(물건 반대쪽)
  assert.ok(fuse(m, u, w, h, 100));
  assert.ok(m[at(170, 100)] < 0.05, `물건 ${m[at(170, 100)]}`); assert.ok(m[at(100, 100)] > 0.95); assert.ok(m[at(47, 100)] > 0.5, `머리카락 ${m[at(47, 100)]}`);
});
test("보조 AI가 엉뚱한 것을 고르면 따르지 않는다", () => {
  const m = disc(200, 200, 60, 100, 40), k = Float32Array.from(m);
  assert.equal(fuse(m, disc(200, 200, 160, 40, 25), 200, 200, 80), false); assert.deepEqual(m, k);
});
test("색 점은 줄이고 윤곽은 지키며, 깨끗한 사진은 그대로 둔다", () => {
  const w = 160, h = 160, d = new Uint8ClampedArray(w * h * 4), mask = new Uint8ClampedArray(w * h).fill(255); let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 36;
  const clean = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { const v = i % w < 80 ? 70 : 170; for (let c = 0; c < 3; c++) { clean[i * 4 + c] = v; d[i * 4 + c] = v + rnd(); } clean[i * 4 + 3] = d[i * 4 + 3] = 255; }
  const k = Uint8ClampedArray.from(clean); assert.equal(denoise({ data: clean, w, h }, mask), false); assert.deepEqual(clean, k);
  const err = (a: Uint8ClampedArray) => { let e = 0, n = 0; for (let y = 20; y < 140; y++) for (let x = 20; x < 140; x++) if (Math.abs(x - 80) > 8) { const i = (y * w + x) * 4; e += (a[i] - k[i]) ** 2; n++; } return Math.sqrt(e / n); };
  const before = err(d); assert.ok(denoise({ data: d, w, h }, mask)); assert.ok(err(d) < before * 0.45, `${before} → ${err(d)}`);
  let L = 0, R = 0; for (let y = 20; y < 140; y++) { L += d[(y * w + 76) * 4]; R += d[(y * w + 83) * 4]; } assert.ok((R - L) / 120 > 85, `윤곽 ${(R - L) / 120}`);
});

import { unmix } from "../lib/edge.ts";
import { lookBehind } from "../lib/quality.ts";
/** 머리(원)와 얼굴(가운데 살색)이 있는 그림. hole: 머리 위쪽에 남은 벽, strand: 놓친 머리카락 한 올 */
function headPic(wall: number[], hair = [45, 38, 35]) {
  const w = 300, h = 300, d = new Uint8ClampedArray(w * h * 4), a = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, r = Math.hypot(x - 150, y - 160), notch = Math.abs(x - 150) < 6 && y < 78, strand = Math.abs(x - 90) < 1 && y > 60 && y < 110, head = r < 100;
    const c = head && !notch ? (Math.hypot((x - 150) / 50, (y - 175) / 62) < 1 ? [215, 175, 155] : hair) : strand ? hair : wall;
    for (let k = 0; k < 3; k++) d[i * 4 + k] = c[k]; d[i * 4 + 3] = 255; a[i] = head ? 255 : 0;
  }
  return { im: { data: d, w, h }, a, at: (x: number, y: number) => y * w + x };
}
const oval = { x: 150, y: 175, rx: 50, ry: 62 };
test("머리 사이에 남은 벽은 지우고, 놓친 머리카락은 살리고, 얼굴은 건드리지 않는다", () => {
  const { im, a, at } = headPic([225, 222, 216]), face = im.data.slice(at(150, 175) * 4, at(150, 175) * 4 + 3); unmix(im, a, oval, 100);
  assert.ok(a[at(150, 64)] < 40, `남은 벽 ${a[at(150, 64)]}`); assert.ok(a[at(90, 85)] > 120, `머리카락 ${a[at(90, 85)]}`); assert.ok(im.data[at(90, 85) * 4] < 90);
  assert.equal(a[at(150, 175)], 255); assert.deepEqual(im.data.slice(at(150, 175) * 4, at(150, 175) * 4 + 3), face); assert.equal(a[at(190, 100)], 255);
});
test("얼룩진 벽과 잡음이 있어도 몸 안쪽에 구멍이 나지 않는다", () => {
  const { im, a, at } = headPic([200, 196, 188]); let s = 5; for (let i = 0; i < im.data.length; i++) if (i % 4 !== 3) { s = (s * 16807) % 2147483647; im.data[i] += (s / 2147483647 - 0.5) * 12; }
  unmix(im, a, oval, 100); for (let y = 100; y < 220; y++) for (let x = 100; x < 200; x++) { assert.equal(a[at(x, y)], 255, `${x},${y}`); assert.ok(im.data[at(x, y) * 4] < 240); }
});
test("벽이 어두우면 사람을 지우지 않는다", () => { const { im, a } = headPic([60, 50, 45]), k = Uint8ClampedArray.from(a); unmix(im, a, oval, 100); assert.deepEqual(a, k); });
test("다시 열 때는 마스크를 그대로 둔다", () => { const { im, a } = headPic([225, 222, 216]), k = Uint8ClampedArray.from(a); unmix(im, a, oval, 100, true); assert.deepEqual(a, k); });
test("머리 뒤가 어둡거나 복잡하면 알려 주고, 서서히 밝아지는 벽은 괜찮다", () => {
  const f = { x: 45, y: 43, rx: 18, ry: 23.5 }, pic = (g: (x: number, y: number) => number) => { const d = new Uint8ClampedArray(90 * 120 * 4); for (let y = 0; y < 120; y++) for (let x = 0; x < 90; x++) d.fill(g(x, y), (y * 90 + x) * 4, (y * 90 + x) * 4 + 4); return lookBehind(d, 90, 120, f); };
  assert.equal(pic((x) => 170 + x * 0.6).behind, "ok"); assert.equal(pic(() => 50).behind, "dark"); assert.equal(pic((x) => (((x / 9) | 0) % 2 ? 210 : 90)).behind, "busy"); assert.equal(pic((x, y) => (x < 13 && y > 20 && y < 70 ? 25 : 200)).behind, "side"); assert.ok(pic(() => 50).face < 80);
});

import { lipMask, paintLips } from "../lib/lips.ts";
test("입술 색은 입술에만 입고, 치아와 피부는 그대로다", () => {
  const w = 300, h = 300, d = new Uint8ClampedArray(w * h * 4), at = (x: number, y: number) => (y * w + x) * 4;
  const lm = Array.from({ length: 478 }, () => ({ x: 150, y: 150 })), ring = (ids: number[], rx: number, ry: number) => ids.forEach((id, i) => { const t = Math.PI + (i / ids.length) * 2 * Math.PI; lm[id] = { x: 150 + Math.cos(t) * rx, y: 200 + Math.sin(t) * ry }; });
  ring([61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146], 40, 20); ring([78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95], 26, 8);
  lm[234] = { x: 50, y: 150 }; lm[454] = { x: 250, y: 150 };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = Math.hypot((x - 150) / 40, (y - 200) / 20) < 1, n = Math.hypot((x - 150) / 26, (y - 200) / 8) < 1; d.set([...(n ? [235, 230, 225] : o ? [190, 110, 110] : [220, 180, 160]), 255], at(x, y)); }
  const r = lipMask(d, w, h, lm)!, m = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < r.a.h; y++) for (let x = 0; x < r.a.w; x++) m[at(x + r.a.x, y + r.a.y) + 3] = r.m[y * r.a.w + x] * 255;
  const k = Uint8ClampedArray.from(d); paintLips(d, m, { c: "#b0222e", v: 100 }); const px = (a: Uint8ClampedArray, x: number, y: number) => [...a.slice(at(x, y), at(x, y) + 3)];
  px(d, 150, 214).forEach((v, i) => assert.ok(Math.abs(v - [176, 34, 46][i]) < 14, `${px(d, 150, 214)}`));
  assert.deepEqual(px(d, 150, 200), px(k, 150, 200)); assert.deepEqual(px(d, 150, 232), px(k, 150, 232)); assert.deepEqual(px(d, 100, 200), px(k, 100, 200));
});

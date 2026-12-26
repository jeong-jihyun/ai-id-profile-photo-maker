import test from "node:test";
import assert from "node:assert/strict";
import { cropBox, PRESETS, startFace, clampFace, turnFace, type PresetKey } from "../lib/crop.ts";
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
    for (const k of Object.keys(PRESETS) as PresetKey[]) {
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
import { blur, cleanEdges, findSpots, heal, type FaceMap, type Img } from "../lib/retouch.ts";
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
  return { im: { data, w, h }, f: { x0: 0, y0: 0, w, h, skin, fw: 300, lum: 172, eye: 60 } };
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

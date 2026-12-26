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

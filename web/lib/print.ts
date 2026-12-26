/** 4×6인치 인화지(300dpi) 한 장에 같은 사진을 몇 장, 어디에 놓을지 계산한다 */
export type Sheet = { w: number; h: number; n: number; cells: { x: number; y: number }[] };
const LONG = 1800, SHORT = 1200, GAP = 24 /* 2mm */, MARGIN = 35; /* 3mm. 인화기가 가장자리를 조금 잘라도 사진은 남는다 */

export function layout(cw: number, ch: number): Sheet {
  let best = { w: 0, h: 0, x: 0, y: 0 };
  for (const [w, h] of [[SHORT, LONG], [LONG, SHORT]]) {
    const x = Math.floor((w - 2 * MARGIN + GAP) / (cw + GAP)), y = Math.floor((h - 2 * MARGIN + GAP) / (ch + GAP));
    if (x * y > best.x * best.y) best = { w, h, x, y };
  }
  const { w, h, x, y } = best, ox = Math.round((w - x * cw - (x - 1) * GAP) / 2), oy = Math.round((h - y * ch - (y - 1) * GAP) / 2);
  return { w, h, n: x * y, cells: Array.from({ length: x * y }, (_, i) => ({ x: ox + (i % x) * (cw + GAP), y: oy + Math.floor(i / x) * (ch + GAP) })) };
}

/** 인화지(300dpi) 한 장에 같은 사진을 몇 장, 어디에 놓을지 계산한다 */
export type Sheet = { w: number; h: number; n: number; cells: { x: number; y: number }[] };
export type PaperKey = "p46" | "p57" | "a4";
/** margin: 인화기나 프린터가 가장자리를 조금 잘라도 사진이 남는 여백(4×6·5×7은 3mm, 가정용 프린터를 쓰는 A4는 6mm) */
export const PAPERS: Record<PaperKey, { name: string; note: string; w: number; h: number; margin: number; file: string }> = {
  p46: { name: "4×6", note: "편의점·사진관", w: 1200, h: 1800, margin: 35, file: "4x6" },
  p57: { name: "5×7", note: "사진관", w: 1500, h: 2100, margin: 35, file: "5x7" },
  a4: { name: "A4", note: "집 프린터", w: 2480, h: 3508, margin: 71, file: "A4" },
};
const GAP = 24; // 2mm

export function layout(cw: number, ch: number, paper: PaperKey = "p46"): Sheet {
  const { w: S, h: L, margin: M } = PAPERS[paper]; let best = { w: 0, h: 0, x: 0, y: 0 };
  for (const [w, h] of [[S, L], [L, S]]) {
    const x = Math.floor((w - 2 * M + GAP) / (cw + GAP)), y = Math.floor((h - 2 * M + GAP) / (ch + GAP));
    if (x * y > best.x * best.y) best = { w, h, x, y };
  }
  const { w, h, x, y } = best, ox = Math.round((w - x * cw - (x - 1) * GAP) / 2), oy = Math.round((h - y * ch - (y - 1) * GAP) / 2);
  return { w, h, n: x * y, cells: Array.from({ length: x * y }, (_, i) => ({ x: ox + (i % x) * (cw + GAP), y: oy + Math.floor(i / x) * (ch + GAP) })) };
}

import { checkPixels, type Quality } from "./quality.ts";
import { setDpi } from "./dpi.ts";

export type Photo = { canvas: HTMLCanvasElement; w: number; h: number; name: string; quality: Quality };
export class PhotoError extends Error {}

const MAX_AREA = 12_000_000; // 아이폰 캔버스 한도(약 1,600만 화소)보다 작게
const MAX_FILE = 80 * 1024 * 1024;

export function makeCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const g = c.getContext("2d", { willReadFrequently: false });
  if (!g) throw new PhotoError("이 브라우저에서는 사진을 편집할 수 없어요. 크롬이나 사파리에서 열어 주세요.");
  g.imageSmoothingQuality = "high";
  return { c, g };
}

async function isHeic(f: Blob) {
  const s = new TextDecoder("latin1").decode(await f.slice(4, 32).arrayBuffer());
  return s.startsWith("ftyp") && /heic|heix|heim|heis|hevc|hevx|mif1|msf1/.test(s);
}

async function decode(f: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img; // 브라우저가 EXIF 회전값을 반영한 상태
  } finally {
    // 그리기가 끝난 뒤 주소를 돌려준다
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export async function loadPhoto(file: Blob, name: string, onSlow?: (msg: string) => void): Promise<Photo> {
  if (!file.size) throw new PhotoError("빈 파일이에요. 다른 사진을 골라 주세요.");
  if (file.size > MAX_FILE) throw new PhotoError("파일이 너무 커요(80MB 초과). 더 작은 사진을 골라 주세요.");
  let img: HTMLImageElement;
  try {
    img = await decode(file);
  } catch {
    if (!(await isHeic(file))) throw new PhotoError("사진으로 열 수 없는 파일이에요. JPG, PNG, WEBP, HEIC 사진을 골라 주세요.");
    onSlow?.("HEIC 사진을 바꾸는 중이에요. 처음에는 조금 걸려요.");
    try {
      const { heicTo } = await import("heic-to");
      img = await decode(await heicTo({ blob: file, type: "image/jpeg", quality: 0.95 }));
    } catch {
      throw new PhotoError("이 HEIC 사진은 열지 못했어요. 폰의 사진 앱에서 JPG로 저장한 뒤 다시 골라 주세요.");
    }
  }
  const W = img.naturalWidth, H = img.naturalHeight;
  if (Math.min(W, H) < 100) throw new PhotoError("사진이 너무 작아요. 짧은 쪽이 600픽셀 이상인 사진을 골라 주세요.");
  const k = Math.min(1, Math.sqrt(MAX_AREA / (W * H)));
  const { c, g } = makeCanvas(W * k, H * k);
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); // 투명한 PNG는 흰 바탕으로
  g.drawImage(img, 0, 0, c.width, c.height);
  return { canvas: c, w: c.width, h: c.height, name, quality: measure(c, Math.min(W, H)) };
}

function measure(src: HTMLCanvasElement, shortSide: number): Quality {
  const k = Math.min(1, 900 / Math.max(src.width, src.height));
  const { c, g } = makeCanvas(src.width * k, src.height * k);
  g.drawImage(src, 0, 0, c.width, c.height);
  return checkPixels(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, shortSide);
}

export function turn(p: Photo): Photo {
  const { c, g } = makeCanvas(p.h, p.w);
  g.translate(p.h, 0); g.rotate(Math.PI / 2); g.drawImage(p.canvas, 0, 0);
  return { ...p, canvas: c, w: c.width, h: c.height };
}

export async function toFile(c: HTMLCanvasElement, type: "image/jpeg" | "image/png", name: string, q = 0.95, dpi = 300): Promise<File> {
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, type, q));
  if (!blob) throw new PhotoError("사진 파일을 만들지 못했어요. 다시 시도해 주세요.");
  return new File([setDpi(new Uint8Array(await blob.arrayBuffer()), type, dpi)], name, { type });
}

/** 용량(KB) 안에 들어가는 가장 좋은 화질의 JPG를 찾는다. 못 맞추면 fits=false와 원래 화질 파일.
 *  받는 곳마다 1KB를 1000 또는 1024로 세므로 작은 쪽에 맞춘다 */
export async function fitFile(c: HTMLCanvasElement, name: string, kb: number, dpi = 300): Promise<{ file: File; fits: boolean; q: number }> {
  const full = await toFile(c, "image/jpeg", name, 0.95, dpi);
  if (!kb || full.size <= kb * 1000) return { file: full, fits: true, q: 0.95 };
  let lo = 0.2, hi = 0.95, best: File | null = null, q = 0;
  const low = await toFile(c, "image/jpeg", name, lo, dpi);
  if (low.size > kb * 1000) return { file: full, fits: false, q: 0.95 };
  best = low; q = lo;
  for (let i = 0; i < 7; i++) { const m = (lo + hi) / 2, f = await toFile(c, "image/jpeg", name, m, dpi); if (f.size <= kb * 1000) { best = f; q = m; lo = m; } else hi = m; }
  return { file: best, fits: true, q };
}

export async function blobOf(c: HTMLCanvasElement, type = "image/jpeg", q = 0.92): Promise<Blob> {
  const b = await new Promise<Blob | null>((r) => c.toBlob(r, type, q)); if (!b) throw new PhotoError("사진을 보관하지 못했어요."); return b;
}
export async function canvasOf(b: Blob): Promise<HTMLCanvasElement> {
  const i = await decode(b), { c, g } = makeCanvas(i.naturalWidth, i.naturalHeight); g.drawImage(i, 0, 0); return c;
}

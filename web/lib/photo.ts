import { type Box, type Preset } from "./crop.ts";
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

/** 자르고 규격 크기로 줄인다. 크게 줄일 때는 절반씩 나눠 줄여 계단 현상을 막는다. */
export function render(src: HTMLCanvasElement, b: Box, p: Preset): HTMLCanvasElement {
  let cur = src, x = b.x, y = b.y, w = b.w, h = b.h;
  while (w > p.w * 2) {
    const n = makeCanvas(w / 2, h / 2);
    n.g.drawImage(cur, x, y, w, h, 0, 0, n.c.width, n.c.height);
    cur = n.c; x = 0; y = 0; w = n.c.width; h = n.c.height;
  }
  const { c, g } = makeCanvas(p.w, p.h);
  g.drawImage(cur, x, y, w, h, 0, 0, p.w, p.h);
  return c;
}

export async function toFile(c: HTMLCanvasElement, type: "image/jpeg" | "image/png", name: string): Promise<File> {
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, type, 0.95));
  if (!blob) throw new PhotoError("사진 파일을 만들지 못했어요. 다시 시도해 주세요.");
  return new File([setDpi(new Uint8Array(await blob.arrayBuffer()), type)], name, { type });
}

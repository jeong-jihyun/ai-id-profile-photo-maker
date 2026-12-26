/** 저장 파일에 인쇄 밀도(보통 300dpi)를 적는다. 인쇄할 때 3×4cm 같은 실제 크기로 나오게 하기 위함. */

export function setDpi(bytes: Uint8Array, type: "image/jpeg" | "image/png", dpi = 300): Uint8Array<ArrayBuffer> {
  return type === "image/jpeg" ? jpeg(bytes, Math.round(dpi)) : png(bytes, dpi);
}

function jpeg(b: Uint8Array, DPI: number): Uint8Array<ArrayBuffer> {
  const jfif = b[2] === 0xff && b[3] === 0xe0 && b[6] === 0x4a && b[7] === 0x46;
  if (jfif) {
    const o = new Uint8Array(b);
    o.set([1, DPI >> 8, DPI & 255, DPI >> 8, DPI & 255], 13);
    return o;
  }
  const app0 = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, DPI >> 8, DPI & 255, DPI >> 8, DPI & 255, 0, 0];
  const o = new Uint8Array(b.length + app0.length);
  o.set(b.subarray(0, 2)); o.set(app0, 2); o.set(b.subarray(2), 2 + app0.length);
  return o;
}

function png(b: Uint8Array, DPI: number): Uint8Array<ArrayBuffer> {
  const ppm = Math.round(DPI / 0.0254);
  const chunk = new Uint8Array(21);
  const v = new DataView(chunk.buffer);
  v.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4);
  v.setUint32(8, ppm); v.setUint32(12, ppm); chunk[16] = 1;
  v.setUint32(17, crc(chunk.subarray(4, 17)));
  const at = 33; // PNG 머리(8) + IHDR(25)
  const o = new Uint8Array(b.length + 21);
  o.set(b.subarray(0, at)); o.set(chunk, at); o.set(b.subarray(at), at + 21);
  return o;
}

function crc(d: Uint8Array): number {
  let c = ~0;
  for (const x of d) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
  return ~c >>> 0;
}

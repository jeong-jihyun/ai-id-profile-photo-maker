/** 내 작업: 이 기기의 브라우저 저장소(IndexedDB)에만 보관한다. 서버로 보내지 않는다 */
import type { Box, PresetKey } from "./crop.ts";
import type { Look, Pack } from "./look.ts";
import type { Spot } from "./retouch.ts";

export type Work = { id: string; t: number; preset: PresetKey; name: string; thumb: Blob; photo: Blob; photoName: string; look: Look; custom: Box | null; found: boolean; scene: Pack; cuts: ({ scene: Pack; spots: Spot[] } | null)[] };
export const MAX_WORKS = 20;

const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open("portrait-studio", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("works", { keyPath: "id" });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error("blocked"));
});
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((ok, no) => {
      const t = db.transaction("works", mode), r = f(t.objectStore("works"));
      t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error ?? r.error);
    });
  } finally { db.close(); }
}
export const listWorks = async () => (await run<Work[]>("readonly", (s) => s.getAll())).sort((a, b) => b.t - a.t);
export const dropWork = (id: string) => run("readwrite", (s) => s.delete(id));
export const clearWorks = () => run("readwrite", (s) => s.clear());
/** 가득 차면 넣지 않고 false. 이미 있는 작업은 새 모습으로 바꾼다 */
export async function putWork(w: Work): Promise<boolean> {
  const keys = await run("readonly", (s) => s.getAllKeys());
  if (!keys.includes(w.id) && keys.length >= MAX_WORKS) return false;
  await run("readwrite", (s) => s.put(w)); return true;
}

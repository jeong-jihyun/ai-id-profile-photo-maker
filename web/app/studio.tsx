"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bigScale, clampFace, COMP, faceFrom, frame, levelAngle, presetOf, PRESETS, SIDE, sizeOk, spread, startFace, type Box, type Fit, type PresetKey } from "@/lib/crop";
import { AMT, autoFace, compose, cropOf, FIXES, LAYS, moodBg, MOODS, NONE, on, output, pack, paint, prepare, QUICK, thumb, toPhoto, toScene, unpack, zoomBox, type Cut, type FixKey, type Lay, type Look, type Mine, type MoodKey, type Scene } from "@/lib/look";
import Camera from "./camera";
import Comic from "./comic";
import { layout, PAPERS, type PaperKey } from "@/lib/print";
import { clearWorks, dropWork, listWorks, MAX_WORKS, putWork, type Work } from "@/lib/works";
import { snapSpot, type Spot } from "@/lib/retouch";
import { blobOf, fitFile, loadPhoto, makeCanvas, PhotoError, toFile, turn, type Photo } from "@/lib/photo";
import { LIP_V, LIPS } from "@/lib/lips";
import { lookBehind } from "@/lib/quality";

type View = "home" | "camera" | "check" | "edit" | "result" | "print" | "works" | "help";
const VIEWS: View[] = ["home", "camera", "check", "edit", "result", "print", "works", "help"];
const NEEDS_PHOTO: View[] = ["check", "edit", "result", "print"];
const STEPS: [View, string][] = [["check", "사진 확인"], ["edit", "꾸미기"], ["result", "저장"]];
type SampleKey = "w" | "m";
/** 예시 사진은 AI로 만든 가상 인물 */
const SAMPLES: Record<SampleKey, string> = { w: "여성", m: "남성" };
const LOOK: Look = { mood: "sky", bg: moodBg("sky"), dir: 0, cp: COMP, lay: "one", keepBg: false, fix: { ...QUICK.nat.fix }, off: {}, spots: [], amt: AMT };
const isMood = (m: string): m is MoodKey => m in MOODS;
const moodName = (l: Look, mine: Mine[]) => l.keepBg ? "원래 배경" : isMood(l.mood) ? MOODS[l.mood].name : mine[+l.mood.slice(1)]?.name ?? "직접 연출";
const moved = (a: Box, b: Box) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h)) > b.h * 0.02;
const copy = (c: HTMLCanvasElement) => { const m = makeCanvas(c.width, c.height); m.g.drawImage(c, 0, 0); return m.c; };
const putBack = (to: HTMLCanvasElement, from: HTMLCanvasElement) => { const g = to.getContext("2d"); if (!g) return; g.clearRect(0, 0, to.width, to.height); g.drawImage(from, 0, 0); };
type Fmt = "image/jpeg" | "image/png";

export default function Studio() {
  const [view, setView] = useState<View>("home");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [found, setFound] = useState(false);
  const [scene, setScene] = useState<Scene | null>(null);
  const [look, setLook] = useState<Look>(LOOK);
  const [custom, setCustom] = useState<Box | null>(null); // 사용자가 직접 잡은 자를 영역(원본 사진 좌표)
  const [cuts, setCuts] = useState<Cut[]>([null, null]);
  const [mine, setMine] = useState<Mine[]>([]);
  const [shot, setShot] = useState(false); // 앱에서 직접 찍은 사진인지
  const [preset, setPreset] = useState<PresetKey>("r34");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const has = useRef(false);
  const shotId = useRef(""); // 내 작업에서 같은 사진을 알아보는 이름
  const run = useRef(0);

  const go = useCallback((v: View, replace = false) => {
    window.history[replace ? "replaceState" : "pushState"]({ v }, "", v === "home" ? window.location.pathname : `#${v}`);
    setView(v); window.scrollTo(0, 0);
  }, []);

  /** 얼굴 찾기 → 배경 지우기 → 피부 살피기. 모두 이 기기 안에서 한다 */
  const analyse = useCallback(async (p: Photo, box: Box | null, id: number, need?: Box) => {
    const say = (m: string) => { if (id === run.current) setBusy(m); };
    say("얼굴을 찾는 중이에요"); await paint();
    const hit = box ?? (await autoFace(p));
    const sc = await prepare(p, hit ?? startFace(p.w, p.h), !box && !!hit, say, need);
    if (id !== run.current) return false;
    setScene(sc); setFound(!!sc.lm || (!box && !!hit));
    setLook((l) => ({ ...l, spots: sc.spots, keepBg: sc.noMatte || l.keepBg, cp: box ? l.cp : { ...COMP, rot: levelAngle(sc.lm) } }));
    if (sc.noMatte) setError("배경 지우기를 준비하지 못했어요. 인터넷 연결을 확인하고 사진을 다시 골라 주세요. 자르기와 보정은 쓸 수 있어요.");
    return true;
  }, []);

  const open = useCallback(async (file: Blob, name: string, to: View = "check", replace = false) => {
    const id = ++run.current;
    setError(""); setBusy("사진을 여는 중이에요");
    try {
      const p = await loadPhoto(file, name, (m) => id === run.current && setBusy(m));
      if (id !== run.current) return;
      setLook((l) => ({ ...l, keepBg: false })); setCuts([null, null]);
      if (!(await analyse(p, null, id))) return;
      setCustom(null); shotId.current = "";
      has.current = true; setPhoto(p); go(to, replace);
    } catch (e) {
      if (id !== run.current) return;
      setError(e instanceof PhotoError ? e.message : "사진을 여는 중에 문제가 생겼어요. 다른 사진으로 다시 해 주세요.");
      if (!has.current) go("home", true);
    } finally { if (id === run.current) setBusy(""); }
  }, [go, analyse]);

  /** 세 컷의 둘째·셋째 칸에 다른 사진을 넣는다 */
  const addCut = async (i: number, file: Blob, name: string) => {
    const id = ++run.current; setError(""); setBusy("사진을 여는 중이에요");
    const say = (m: string) => { if (id === run.current) setBusy(m); };
    try {
      const p = await loadPhoto(file, name, say); say("얼굴을 찾는 중이에요"); await paint();
      const hit = await autoFace(p);
      if (!hit) throw new PhotoError("이 사진에서 얼굴을 찾지 못했어요. 얼굴이 정면으로 잘 보이는 사진을 골라 주세요.");
      const sc = await prepare(p, hit, true, say);
      if (id === run.current) setCuts((c) => c.map((q, n) => (n === i ? { scene: sc, spots: sc.spots } : q)));
    } catch (e) { if (id === run.current) setMsg(e instanceof PhotoError ? e.message : "사진을 여는 중에 문제가 생겼어요. 다른 사진으로 해 주세요."); }
    finally { if (id === run.current) setBusy(""); }
  };

  /** 얼굴 상자를 옮겼거나 사진을 돌렸을 때 다시 살핀다 */
  const redo = async (p: Photo, box: Box | null, then?: () => void, need?: Box) => {
    const id = ++run.current; setError("");
    try { if (await analyse(p, box, id, need)) { setPhoto(p); then?.(); } }
    catch { setError("사진을 살피는 중에 문제가 생겼어요. 다시 한 번 눌러 주세요."); }
    finally { if (id === run.current) setBusy(""); }
  };

  const sample = useCallback(async (k: SampleKey, to: View = "check", replace = false) => {
    setShot(false);
    try {
      const res = await fetch(`/sample-${k}.jpg`);
      if (!res.ok) throw new Error(String(res.status));
      await open(await res.blob(), "예시 사진", to, replace);
    } catch { setError("예시 사진을 불러오지 못했어요. 인터넷 연결을 확인해 주세요."); }
  }, [open]);

  useEffect(() => {
    const read = () => {
      const v = window.location.hash.slice(1) as View;
      const ok = VIEWS.includes(v) && (has.current || !NEEDS_PHOTO.includes(v));
      if (!ok && v) window.history.replaceState(null, "", window.location.pathname);
      setError(""); setView(ok ? v : "home"); window.scrollTo(0, 0);
    };
    const demo = new URLSearchParams(window.location.search).get("demo") as View | null; // 화면 점검용
    if (demo && NEEDS_PHOTO.includes(demo)) void sample("w", demo, true);
    else if (demo === "help" || demo === "camera" || demo === "works") go(demo, true);
    else read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [go, sample]);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(""), 3200);
    return () => clearTimeout(t);
  }, [msg]);

  // PC: 사진을 끌어다 놓거나 붙여넣기
  useEffect(() => {
    const files = (l?: FileList | null) => { const f = l?.[0]; if (f) { setShot(false); void open(f, f.name); } };
    const paste = (e: ClipboardEvent) => files(e.clipboardData?.files);
    const drag = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); setOver(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); files(e.dataTransfer?.files); };
    window.addEventListener("paste", paste); window.addEventListener("dragover", drag); window.addEventListener("dragleave", leave); window.addEventListener("drop", drop);
    return () => { window.removeEventListener("paste", paste); window.removeEventListener("dragover", drag); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", drop); };
  }, [open]);

  useEffect(() => { try { const v = JSON.parse(localStorage.getItem("mine") ?? "[]"); if (Array.isArray(v)) setMine(v.filter((m) => /^#[0-9a-f]{6}$/i.test(m?.bg?.c) && typeof m.name === "string").slice(0, 8)); } catch { /* 저장이 막힌 브라우저 */ } }, []);
  const keepMine = (m: Mine[]) => { setMine(m); try { localStorage.setItem("mine", JSON.stringify(m)); } catch { setMsg("이 브라우저에서는 저장해 둘 수 없어요. 지금 사진에는 쓸 수 있어요"); } };

  // 고른 보정 정도는 이 기기에 기억해 두고 다음 사진에도 쓴다
  useEffect(() => { try { const n = Number(localStorage.getItem("amt") ?? NaN); if (n >= 0 && n <= 100) setLook((l) => ({ ...l, amt: n })); } catch { /* 저장이 막힌 브라우저 */ } }, []);
  useEffect(() => { try { if (look.amt !== AMT || localStorage.getItem("amt")) localStorage.setItem("amt", String(look.amt)); } catch { /* 저장이 막힌 브라우저 */ } }, [look.amt]);

  // 사진 확인의 상자와 꾸미기·결과가 같은 영역을 쓴다
  const area = useMemo(() => (photo && scene ? cropOf(photo, scene, preset, !look.keepBg, custom, look.cp.rot) : null), [photo, scene, preset, look.keepBg, custom, look.cp.rot]);
  const styled = useMemo<Look>(() => ({ ...look, crop: scene && area ? toScene(scene, area.box) : null }), [look, scene, area]);
  // 꾸미기에서 크기·위치를 바꾸고 돌아오면 상자도 그 모습으로 맞춘다
  useEffect(() => {
    if (view !== "check" || !scene || !styled.crop || (look.cp.zoom === 100 && !look.cp.y)) return;
    const { box } = frame(scene.raw.width, scene.raw.height, scene.face, presetOf(preset), look.cp, !look.keepBg, scene.sideY, styled.crop);
    setCustom(toPhoto(scene, box)); setLook((l) => ({ ...l, cp: { ...l.cp, zoom: 100, y: 0 } }));
  }, [view, scene, styled, look, preset]);
  // 사진 확인으로 돌아오면 손으로 고친 자국을 처음으로 되돌린다. 실수로 돌아온 사람을 위해 되살릴 수 있게 둔다
  const [kept, setKept] = useState<{ spots: Spot[]; mask: HTMLCanvasElement | null } | null>(null);
  const spotsNow = useRef<Spot[]>([]);
  useEffect(() => { spotsNow.current = look.spots; }, [look.spots]);
  useEffect(() => {
    if (view !== "check" || !scene) { setKept(null); return; }
    const spots = spotsNow.current, mask = scene.mask0 ? copy(scene.mask) : null;
    if (!mask && JSON.stringify(spots) === JSON.stringify(scene.spots)) return;
    if (scene.mask0) { putBack(scene.mask, scene.mask0); scene.mask0 = undefined; }
    setLook((l) => ({ ...l, spots: scene.spots })); setKept({ spots, mask });
  }, [view, scene]);
  const revive = () => {
    if (!kept || !scene) return;
    if (kept.mask) { scene.mask0 = copy(scene.mask); putBack(scene.mask, kept.mask); }
    setLook((l) => ({ ...l, spots: kept.spots })); setKept(null); setMsg("손으로 고친 것을 되살렸어요");
  };
  const checked = () => {
    if (!photo || !scene || !area) return;
    const b = area.box, f = scene.found, cx = f.x + f.w / 2, cy = f.y + f.h / 2, { x, y, k } = scene.at;
    const off = !found || cx < b.x || cx > b.x + b.w || cy < b.y || cy > b.y + b.h, guess = off ? clampFace(photo.w, photo.h, faceFrom(b, presetOf(preset).head)) : f;
    const v = spread(b, f, look.cp.rot), short = Math.max(0, v.x) < x - 1 || Math.max(0, v.y) < y - 1 || Math.min(photo.w, v.x + v.w) > x + scene.raw.width / k + 1 || Math.min(photo.h, v.y + v.h) > y + scene.raw.height / k + 1;
    if (!short && !moved(guess, f)) return go("edit");
    setCustom(b); void redo(photo, guess, () => go("edit"), v);
  };

  /** 지금 모습을 내 작업에 넣는다. 같은 사진·규격·마무리는 새 모습으로 바꾼다 */
  const remember = async (out: HTMLCanvasElement) => {
    if (!photo || !scene) return;
    try {
      if (!shotId.current) shotId.current = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const k = Math.min(1, 360 / Math.max(out.width, out.height)), t = makeCanvas(out.width * k, out.height * k); t.g.drawImage(out, 0, 0, t.c.width, t.c.height);
      const [th, ph, sc, cs] = await Promise.all([blobOf(t.c), blobOf(photo.canvas), pack(scene), Promise.all(cuts.map(async (c) => (c ? { scene: await pack(c.scene), spots: c.spots } : null)))]);
      const ok = await putWork({ id: `${shotId.current}|${preset}|${look.lay}`, t: Date.now(), preset, name: moodName(look, mine), thumb: th, photo: ph, photoName: photo.name, look, custom, found, scene: sc, cuts: cs });
      if (!ok) setMsg(`내 작업이 가득 차서(${MAX_WORKS}개) 보관하지 못했어요. 안 쓰는 작업을 지워 주세요`);
    } catch (e) { console.warn("내 작업 보관 실패", e); setMsg("파일은 저장했지만, 이 브라우저의 내 작업에는 넣지 못했어요"); }
  };
  const reopen = async (w: Work) => {
    const id = ++run.current; setError(""); setBusy("작업을 여는 중이에요"); await paint();
    try {
      const [p, sc, cs] = await Promise.all([loadPhoto(w.photo, w.photoName), unpack(w.scene), Promise.all(w.cuts.map(async (c) => (c ? { scene: await unpack(c.scene), spots: c.spots } : null)))]);
      if (id !== run.current) return;
      const l = w.look, saved = /^m\d/.test(l.mood) && JSON.stringify(mine[+l.mood.slice(1)]?.bg) !== JSON.stringify(l.bg);
      setPhoto(p); setScene(sc); setCuts(cs); setCustom(w.custom); setFound(w.found); setPreset(w.preset); setShot(false); setLook({ ...l, fix: { ...NONE, ...l.fix }, ...(saved ? { mood: "my" } : {}) });
      shotId.current = w.id.split("|")[0]; has.current = true; go("edit");
    } catch (e) { console.warn(e); if (id === run.current) setError("이 작업을 열지 못했어요. 브라우저가 보관한 사진을 지웠을 수 있어요."); }
    finally { if (id === run.current) setBusy(""); }
  };

  // 홈 화면 설치와 오프라인. 앱 파일만 기기에 담고 사진은 다루지 않는다
  const [install, setInstall] = useState<(Event & { prompt(): Promise<void>; userChoice: Promise<unknown> }) | null>(null);
  useEffect(() => {
    const ask = (e: Event) => { e.preventDefault(); setInstall(e as never); }, done = () => setInstall(null);
    window.addEventListener("beforeinstallprompt", ask); window.addEventListener("appinstalled", done);
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("오프라인 준비 실패", e));
    return () => { window.removeEventListener("beforeinstallprompt", ask); window.removeEventListener("appinstalled", done); };
  }, []);
  // 배경 지우기까지 한 번 되면 필요한 파일이 다 모인 것이므로 그때 담아 둔다
  useEffect(() => {
    if (!scene || !("serviceWorker" in navigator)) return;
    const t = setTimeout(() => { void navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ keep: [...new Set(performance.getEntriesByType("resource").map((e) => e.name.split("#")[0]).filter((u) => u.startsWith(location.origin + "/")))] })).catch(() => {}); }, 1500);
    return () => clearTimeout(t);
  }, [scene]);

  const choose = () => input.current?.click();

  return <>
    <header><div className="wrap">
      <button className="brand" onClick={() => go("home")} aria-label="portrait.studio 처음으로">portrait<i>.</i>studio</button>
      <nav><button onClick={() => go("works")} aria-current={view === "works" ? "page" : undefined}>내 작업</button><button onClick={() => go("help")} aria-current={view === "help" ? "page" : undefined}>도움말</button></nav>
    </div></header>
    <main className={`wrap${over ? " drop" : ""}`}>
      <input ref={input} className="file" type="file" tabIndex={-1} aria-label="사진 파일" accept="image/*,.heic,.heif"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setShot(false); void open(f, f.name); } }} />
      {error && <div className="warn" role="alert">{error}</div>}
      {view === "camera" && <Camera done={(b) => { setShot(true); void open(b, "촬영한 사진", "check", true); }} pick={choose} />}
      {view === "home" && <Home choose={choose} camera={() => go("camera")} install={install ? () => { void install.prompt(); void install.userChoice.finally(() => setInstall(null)); } : undefined} sample={(k) => void sample(k)} back={photo ? () => go("check") : undefined} />}
      {view === "help" && <Help camera={() => go("camera")} />}
      {view === "works" && <Works open={(w) => void reopen(w)} choose={choose} say={setMsg} />}
      {photo && NEEDS_PHOTO.includes(view) && <>
        <ol className="steps">{STEPS.map(([v, n]) => <li key={v} aria-current={v === (view === "print" ? "result" : view) ? "step" : undefined}>{n}</li>)}</ol>
        {view === "check" && scene && area && <Check revive={kept ? revive : undefined} photo={photo} box={area.box} auto={cropOf(photo, scene, preset, !look.keepBg, null, look.cp.rot).box} face={scene.found} rot={look.cp.rot} level={levelAngle(scene.lm)} setRot={(rot) => setLook((l) => ({ ...l, cp: { ...l.cp, rot } }))} fill={look.bg.c} found={found} shot={shot} preset={preset} setPreset={setPreset} setBox={setCustom} choose={shot ? () => go("camera") : choose}
          next={checked} turn={() => { setCustom(null); void redo(turn(photo), null); }} reset={() => setCustom(null)} />}
        {view === "edit" && scene && <Edit scene={scene} fit={custom ? "none" : area?.fit ?? "none"} look={styled} setLook={setLook} preset={preset} setPreset={setPreset} cuts={cuts} addCut={(i, f) => void addCut(i, f, f.name)} dropCut={(i) => setCuts((c) => c.map((q, n) => (n === i ? null : q)))} mine={mine} keepMine={keepMine} say={setMsg} prev={() => go("check")} next={() => go("result")} />}
        {view === "result" && scene && <Result key={preset} scene={scene} fit={custom ? "none" : area?.fit ?? "none"} look={styled} cuts={cuts} name={moodName(look, mine)} preset={preset} back={() => go("edit")} fresh={choose} say={setMsg} fail={setError} keep={(c) => void remember(c)} print={presetOf(preset).cm && look.lay !== "three" ? () => go("print") : undefined} />}
        {view === "print" && scene && <Print scene={scene} look={styled} preset={preset} back={() => go("result")} say={setMsg} fail={setError} keep={() => void remember(output(scene, styled, preset, false, cuts).c)} />}
      </>}
    </main>
    {busy && <div className="busy" role="status">{busy}</div>}
    {msg && <div className="toast" role="status">{msg}</div>}
  </>;
}

function Home({ choose, camera, sample, back, install }: { install?: () => void; choose(): void; camera(): void; sample(k: SampleKey): void; back?: () => void }) {
  return <div className="two land">
    <div className="hero">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/sample-w-hero.jpg" width={900} height={1200} alt="예시: 배경을 하늘색으로 바꾸고 피부톤을 정리한 사진" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <figure><img src="/sample-w-room.jpg" width={330} height={440} alt="예시: 방에서 찍은 상반신 사진" />찍은 사진</figure>
    </div>
    <div className="sheet">
      <h1>내 얼굴 그대로,<br />사진관에서 찍은 듯이</h1>
      <p className="sub">배경과 피부톤만 정리하고 얼굴은 바꾸지 않아요.</p>
      <button className="btn" onClick={choose}>사진 고르기</button>
      <button className="btn w" onClick={camera}>안내선 보며 촬영하기</button>
      {back && <button className="btn s" onClick={back}>하던 사진 이어서 하기</button>}
      {install && <div className="kept"><span>홈 화면에 두고 앱처럼 쓸 수 있어요.</span><button onClick={install}>설치</button></div>}
      <div className="card tries"><h2>예시 사진으로 먼저 해 보기</h2><div>{(Object.keys(SAMPLES) as SampleKey[]).map((k) =>
        // eslint-disable-next-line @next/next/no-img-element
        <button key={k} onClick={() => sample(k)}><span><img src={`/sample-${k}-thumb.jpg`} width={168} height={224} alt="찍은 사진" /><img src={`/sample-${k}-after.jpg`} width={354} height={472} alt="정리한 사진" /></span>{SAMPLES[k]} 예시</button>)}</div>
        <p className="sm">인물은 AI로 만든 가상 인물이고, 정리한 사진은 이 앱으로 만들었어요.</p></div>
      <div className="card"><ul className="list">
        <li><b>사진은 이 기기 밖으로 나가지 않아요</b><span className="sm">회원 가입도, 서버 저장도 없습니다.</span></li>
        <li><b>여권·신분증 제출용이 아니에요</b><span className="sm">이력서, 사원증, SNS 프로필에 쓰세요.</span></li>
      </ul></div>
    </div>
  </div>;
}

/** 이미 그려 둔 캔버스를 화면에 비춘다 */
function View2({ src, label }: { src: HTMLCanvasElement; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const k = Math.min(1, 1400 / Math.max(src.width, src.height));
    c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    const g = c.getContext("2d"); if (!g) return;
    g.imageSmoothingQuality = "high"; g.drawImage(src, 0, 0, c.width, c.height);
  }, [src]);
  return <canvas ref={ref} role="img" aria-label={label} />;
}

/** 상자로 잡은 부분이 그대로 잘린다. 상자는 언제나 고른 규격의 비율을 지킨다 */
function Check({ revive, photo, face, rot, level, setRot, box, auto, fill, found, shot, preset, setPreset, setBox, choose, next, turn, reset }: { revive?: () => void; photo: Photo; face: Box; rot: number; level: number; setRot(n: number): void; box: Box; auto: Box; fill: string; found: boolean; shot: boolean; preset: PresetKey; setPreset(k: PresetKey): void; setBox(b: Box): void; choose(): void; next(): void; turn(): void; reset(): void }) {
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; f: Box; grip: boolean; id: number } | null>(null);
  const [hold, setHold] = useState<Box | null>(null); // 끄는 동안에는 보이는 범위를 고정한다
  const { w: W, h: H, quality: q } = photo, ratio = presetOf(preset).w / presetOf(preset).h;
  // 보이는 범위: 사진 + 머리 위나 옆이 모자라 배경색으로 채울 자리
  const x0 = Math.min(0, auto.x, box.x), y0 = Math.min(0, auto.y, box.y);
  const V = hold ?? { x: x0, y: y0, w: Math.max(W, auto.x + auto.w, box.x + box.w) - x0, h: Math.max(H, box.y + box.h) - y0 };
  const put = (f: Box, dx: number, dy: number, dw: number) => {
    const min = Math.min(W, H) * 0.15, w = Math.max(min, Math.min(f.w + dw, V.w, V.h * ratio, ...(dw ? [V.x + V.w - f.x, (V.y + V.h - f.y) * ratio] : []))), h = w / ratio;
    setBox({ w, h, x: Math.max(V.x, Math.min(V.x + V.w - w, f.x + dx)), y: Math.max(V.y, Math.min(V.y + V.h - h, f.y + dy)) });
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || d.id !== e.pointerId || !area.current) return;
    const k = V.w / area.current.clientWidth, dx = (e.clientX - d.x) * k, dy = (e.clientY - d.y) * k;
    if (d.grip) put(d.f, 0, 0, (dx + dy * ratio) / 2 || 0.01); else put(d.f, dx, dy, 0);
  };
  const end = () => { drag.current = null; setHold(null); };
  const key = (e: React.KeyboardEvent) => {
    const s = H * 0.01, a = ({ ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] } as Record<string, number[]>)[e.key];
    if (!a) return;
    e.preventDefault();
    if (e.shiftKey) put(box, 0, 0, a[0] + a[1]); else put(box, a[0], a[1], 0);
  };
  const behind = useMemo(() => { const k = Math.min(1, 160 / W), { c, g } = makeCanvas(W * k, H * k); g.drawImage(photo.canvas, 0, 0, c.width, c.height); return lookBehind(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { x: (face.x + face.w / 2) * k, y: (face.y + face.h * 0.62) * k, rx: face.w * 0.39 * k, ry: face.h * 0.4 * k }).behind; }, [photo, face, W, H]);
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const out = box.x < -1 || box.y < -1 || box.x + box.w > W + 1;
  const rows: [string, string, boolean][] = [
    ["크기", q.size === "ok" ? "충분해요" : "작아서 흐릴 수 있어요", q.size === "ok"],
    ["밝기", q.light === "ok" ? "적당해요" : q.light === "dark" ? "너무 어두워요" : "너무 밝아요", q.light === "ok"],
    ["선명도", q.sharp === "ok" ? "또렷해요" : "흐릿해요", q.sharp === "ok"],
    ...(found ? [["머리 뒤", behind === "ok" ? "깔끔해요" : behind === "dark" ? "어두워요" : behind === "side" ? "옆에 어두운 물건" : "복잡해요", behind === "ok"] as [string, string, boolean]] : []),
  ];
  return <div className="two">
    <div className="pick" ref={area} style={{ aspectRatio: `${V.w} / ${V.h}`, width: `min(100%, var(--w-photo), ${((64 * V.w) / V.h).toFixed(2)}vh)`, background: fill }}>
      <div className="shotpic" style={{ left: pct(-V.x, V.w), top: pct(-V.y, V.h), width: pct(W, V.w), height: pct(H, V.h), transform: rot ? `rotate(${rot}deg)` : undefined, transformOrigin: `${pct(face.x + face.w / 2, W)} ${pct(face.y + face.h / 2, H)}` }}><View2 src={photo.canvas} label="고른 사진" /></div>
      <div className="face" tabIndex={0} role="group" aria-label="자를 영역. 화살표 키로 옮기고, 시프트와 화살표로 크기를 바꿉니다" onKeyDown={key}
        style={{ left: pct(box.x - V.x, V.w), top: pct(box.y - V.y, V.h), width: pct(box.w, V.w), height: pct(box.h, V.h) }}
        onPointerDown={(e) => { if (drag.current) return; e.currentTarget.setPointerCapture(e.pointerId); setHold(V); drag.current = { x: e.clientX, y: e.clientY, f: box, grip: (e.target as HTMLElement).className === "grip", id: e.pointerId }; }}
        onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <span>이대로 잘려요</span><i className="grip" />
      </div>
    </div>
    <div>
      {revive && <div className="kept" role="status"><span>손으로 고친 것을 처음으로 되돌렸어요.</span><button onClick={revive}>되살리기</button></div>}
      <h1>{found ? "자를 부분을 확인해 주세요" : "얼굴이 들어오게 맞춰 주세요"}</h1>
      <p className="sub">{found ? "상자 안이 그대로 사진이 됩니다." : "얼굴을 자동으로 찾지 못했어요."} 상자를 끌어 옮기고, 파란 점으로 크기를 바꾸세요.{out && " 사진 밖은 배경색으로 채워요."}</p>
      <Sizes preset={preset} setPreset={setPreset} />
      {(level !== 0 || rot !== 0) && <label className="card keep"><span><b>기울어진 얼굴 바로 세우기</b><small>두 눈이 수평이 되게 사진을 {Math.abs(level || rot)}도 돌려요.</small></span><input type="checkbox" role="switch" checked={rot !== 0} onChange={(e) => setRot(e.target.checked ? level : 0)} /></label>}
      <div className="row" style={{ marginBottom: 14 }}><button className="btn s" onClick={turn}>90도 돌리기</button><button className="btn s" onClick={reset}>상자 처음으로</button></div>
      <div className="card"><h2>사진 상태</h2><ul className="list chk">{rows.map(([n, t, ok]) => <li key={n} className={ok ? "" : "bad"}>{n}<b>{t}</b></li>)}</ul>{found && behind !== "ok" && <p className="sm" style={{ margin: "10px 0 0" }}>이대로도 만들 수 있지만, 밝고 단순한 벽 앞에서 찍으면 머리카락 둘레가 더 깨끗해요.</p>}</div>
      <div className="row"><button className="btn w" onClick={choose}>{shot ? "다시 찍기" : "다른 사진"}</button><button className="btn" onClick={next}>다음</button></div>
    </div>
  </div>;
}

const fitNote = (o: { fit: string; small: boolean }, cp: Look["cp"]) => o.fit === "shrink" ? cp.zoom < 100 || cp.y ? "사진에 담긴 몸이 여기까지라, 고른 구도보다 인물이 조금 크게 나와요." : "사진 둘레에 여유가 적어 얼굴이 규격보다 크게 나와요. 조금 더 멀리서 찍은 사진이면 좋아요."
  : o.fit === "shift" && !cp.y && !cp.rot ? "얼굴이 사진 가장자리에 가까워 한쪽으로 살짝 치우쳤어요."
  : o.small ? "원본이 작아 결과가 조금 흐릴 수 있어요." : "";

type Tab = "mood" | "my" | "fix" | "size";
const TABS: [Tab, string][] = [["mood", "분위기"], ["my", "직접 연출"], ["fix", "보정"], ["size", "규격"]];
type EditProps = { scene: Scene; fit: Fit; look: Look; setLook(f: (l: Look) => Look): void; preset: PresetKey; setPreset(k: PresetKey): void; cuts: Cut[]; addCut(i: number, f: File): void; dropCut(i: number): void; mine: Mine[]; keepMine(m: Mine[]): void; say(m: string): void; prev(): void; next(): void };

function Edit({ scene, fit, look, setLook, preset, setPreset, cuts, addCut, dropCut, mine, keepMine, say, prev, next }: EditProps) {
  const [tab, setTab] = useState<Tab>("mood");
  const [brush, setBrush] = useState(false);
  const [rev, setRev] = useState(0); // 경계를 다듬으면 올라간다
  const [held, setHeld] = useState(false);
  const [marks, setMarks] = useState(true);
  const [out, setOut] = useState<HTMLCanvasElement | null>(null);
  const [note, setNote] = useState("");
  const zoom = tab === "fix";
  useEffect(() => {
    if (brush) return;
    const id = requestAnimationFrame(() => {
      if (!zoom) { const o = output(scene, tab === "size" ? look : { ...look, lay: "one" }, preset, held, cuts); setOut(o.c); setNote(fitNote(o.fit === "none" ? { ...o, fit } : o, look.cp)); return; }
      const b = zoomBox(scene), k = Math.min(2, 760 / b.h), c = compose(scene, look, b, b.w * k, b.h * k, held);
      if (marks && !held) drawMarks(c, look, b.x, b.y, k);
      setOut(c);
    });
    return () => cancelAnimationFrame(id);
  }, [scene, look, preset, tab, zoom, cuts, held, marks, brush, rev]);

  // 보정에서 한 일을 하나씩 취소한다
  type Step = Pick<Look, "spots" | "fix" | "off" | "amt">;
  const [past, setPast] = useState<Step[]>([]);
  const mark = () => setPast((p) => [...p.slice(-19), { spots: look.spots, fix: look.fix, off: look.off, amt: look.amt, lip: look.lip }]);
  const undo = () => { const p = past[past.length - 1]; if (!p) return; setLook((l) => ({ ...l, ...p })); setPast((q) => q.slice(0, -1)); say("한 번 취소했어요"); };
  const fresh = () => { mark(); setLook((l) => ({ ...l, spots: scene.spots, fix: { ...QUICK.nat.fix }, off: {}, amt: AMT, lip: null })); say("보정을 처음으로 되돌렸어요"); };
  const clean = !look.lip && look.amt === AMT && !Object.values(look.off).some(Boolean) && JSON.stringify([look.fix, look.spots]) === JSON.stringify([QUICK.nat.fix, scene.spots]);

  const tap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!zoom || !scene.map) return;
    const c = e.currentTarget.querySelector("canvas"); if (!c) return;
    const q = c.getBoundingClientRect(), b = zoomBox(scene), x = b.x + ((e.clientX - q.left) / q.width) * b.w, y = b.y + ((e.clientY - q.top) / q.height) * b.h;
    if (x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h) return;
    const near = scene.map.fw * 0.02;
    let i = -1, best = Infinity;
    look.spots.forEach((s, n) => { const d = Math.hypot(s.x - x, s.y - y) - s.r; if (d < near && d < best) { best = d; i = n; } });
    const spots: Spot[] = look.spots.slice();
    if (i >= 0) { const s = spots[i]; if (s.mine) spots.splice(i, 1); else spots[i] = { ...s, keep: !s.keep }; say(s.mine || !s.keep ? "되살렸어요" : "지웠어요"); }
    else {
      const g = scene.fg.getContext("2d", { willReadFrequently: true })!, im = g.getImageData(0, 0, scene.fg.width, scene.fg.height), solid = scene.mask.getContext("2d")!.getImageData(Math.floor(x), Math.floor(y), 1, 1).data[3] > 200, s = solid ? snapSpot({ data: im.data, w: im.width, h: im.height }, x, y, scene.map) : null;
      if (!s) return say("피부가 아닌 곳이에요. 얼굴의 잡티를 눌러 주세요");
      spots.push(s); say(look.amt === 0 ? "골라 두었어요. 보정 정도를 올리면 지워져요" : "누른 곳을 지웠어요. 다시 누르면 되살아나요"); }
    mark();
    setLook((l) => ({ ...l, spots, fix: { ...l.fix, spot: 1 }, off: { ...l.off, spot: false } }));
  };
  const hold = { onPointerDown: () => setHeld(true), onPointerUp: () => setHeld(false), onPointerLeave: () => setHeld(false), onPointerCancel: () => setHeld(false), onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === " " || e.key === "Enter") setHeld(true); }, onKeyUp: () => setHeld(false) };

  if (brush) return <Brush scene={scene} color={look.bg.c} say={say} done={() => { setRev((n) => n + 1); setBrush(false); }} />;
  return <div className={`two edit${zoom ? " fixing" : ""}`}>
    <div className="stick"><div className="stage" onClick={tap}>{out && <View2 src={out} label={zoom ? "보정 중인 얼굴. 지울 곳을 누르세요" : "꾸민 결과"} />}</div></div>
    <div>
      <div className="tabs" role="tablist">{TABS.map(([k, n]) => <button key={k} role="tab" aria-selected={k === tab} onClick={() => setTab(k)}>{n}</button>)}</div>
      {(tab === "mood" || zoom) && <Amount v={look.amt} set={(amt) => setLook((l) => ({ ...l, amt }))} />}
      {tab === "mood" && <>
        <Moods scene={scene} look={look} rev={rev} mine={mine}
          pick={(m) => setLook((l) => ({ ...l, mood: m, bg: moodBg(m), dir: 0, keepBg: false, fix: { ...l.fix, face: l.fix.face ? MOODS[m].face : 0 } }))}
          pickMine={(i) => setLook((l) => ({ ...l, mood: `m${i}`, bg: mine[i].bg, dir: mine[i].dir, keepBg: false, fix: { ...l.fix, face: mine[i].face } }))}
          keep={() => setLook((l) => ({ ...l, keepBg: true }))} />
        <p className="sm">{look.keepBg ? "찍은 배경을 그대로 두고 얼굴만 정리해요." : isMood(look.mood) ? MOODS[look.mood].tip : look.mood === "my" ? "지금은 직접 연출한 배경이에요. 위에서 고르면 그 분위기로 바뀝니다." : "내가 저장한 연출이에요."}</p>
        {!look.keepBg && !scene.noMatte && <button className="btn s" style={{ marginBottom: 12 }} onClick={() => setBrush(true)}>배경이 남았으면 직접 지우기</button>}
      </>}
      {zoom && <>
        <div className="opts n4">{Object.entries(QUICK).map(([k, q]) => <button key={k} aria-pressed={!Object.values(look.off).some(Boolean) && JSON.stringify(q.fix) === JSON.stringify(look.fix)} onClick={() => { mark(); setLook((l) => ({ ...l, fix: { ...q.fix }, off: {} })); }}>{q.name}</button>)}</div>
        <p className="sm">{scene.map ? <>사진에서 <b>파란 원은 지운 곳, 자몽색 원은 남긴 곳</b>이에요. 원을 누르면 바뀌고, 다른 곳을 누르면 그 자리도 지웁니다.</> : "얼굴을 찾지 못해 잡티와 다크서클은 고칠 수 없어요. 밝기와 색은 바꿀 수 있어요."}</p>
        <div className="row" style={{ marginBottom: 12 }}><button className="btn s hold" {...hold}>누르는 동안 원본</button><button className="btn s" onClick={() => setMarks(!marks)}>{marks ? "표시 숨기기" : "표시 보이기"}</button></div>
        <div className="row" style={{ marginBottom: 12 }}><button className="btn s" disabled={!past.length} onClick={undo}>한 번 취소</button><button className="btn s" disabled={clean} onClick={fresh}>보정 처음으로</button></div>
        {scene.lm && <Lips look={look} setLook={setLook} mark={mark} />}
        <details className="card more"><summary>세밀 조정<small>그대로 두어도 괜찮아요</small></summary><p className="sm">하나씩 끄거나 세기를 바꿀 수 있어요. 실제 적용은 위의 보정 정도에 맞춰져요.</p><Fixes look={look} setLook={setLook} face={!!scene.map} /></details>
      </>}
      {tab === "my" && <Direct look={look} setLook={setLook} mine={mine} keepMine={keepMine} say={say} brush={() => setBrush(true)} locked={scene.noMatte} />}
      {tab === "size" && <div className="card"><h2>사진 규격</h2><Sizes preset={preset} setPreset={setPreset} /></div>}
      {tab === "size" && <div className="card"><h2>마무리</h2><div className="opts">{(Object.keys(LAYS) as Lay[]).map((k) => <button key={k} aria-pressed={k === look.lay} onClick={() => setLook((l) => ({ ...l, lay: k }))}>{LAYS[k].name}<small>{LAYS[k].note}</small></button>)}</div>
        {look.lay === "border" && <p className="sm" style={{ margin: "10px 0 0" }}>이력서에는 테두리 없는 한 컷을 권해요.</p>}
        {look.lay === "three" && <><p className="sm" style={{ margin: "12px 0 8px" }}>둘째·셋째 칸에 다른 사진을 넣어 보세요. 비워 두면 첫 사진을 크기와 기울기만 바꿔 채웁니다.</p><div className="row">{[0, 1].map((i) => <Slot key={i} n={i + 2} full={!!cuts[i]} add={(f) => addCut(i, f)} drop={() => dropCut(i)} />)}</div></>}</div>}
      {note && (tab === "size" || tab === "my") && <div className="warn" role="status">{note}</div>}
      <div className="row"><button className="btn w" onClick={prev}>이전</button><button className="btn" onClick={next}>결과 보기</button></div>
    </div>
  </div>;
}

const AMTS: [number, string][] = [[0, "원본"], [30, "은은하게"], [50, "보통"], [100, "확실하게"]];
/** 보정 정도: 얼굴 화사함·잡티·다크서클·필터를 한꺼번에 약하게, 강하게 */
function Amount({ v, set }: { v: number; set(n: number): void }) {
  return <div className="card amt"><div className="btw"><label htmlFor="amt"><b>보정 정도</b></label><output htmlFor="amt">{v}%</output></div>
    <input id="amt" type="range" min={0} max={100} step={1} value={v} onChange={(e) => set(+e.target.value)} />
    <div className="ticks">{AMTS.map(([n, t]) => <button key={n} aria-pressed={v === n} onClick={() => set(n)}>{t}</button>)}</div></div>;
}

function drawMarks(c: HTMLCanvasElement, l: Look, x: number, y: number, k: number) {
  const g = c.getContext("2d"); if (!g) return;
  for (const s of l.spots) {
    if (!on(l, s.kind === "scar" ? "scar" : "spot")) continue;
    g.beginPath(); g.arc((s.x - x) * k, (s.y - y) * k, Math.max(9, s.r * k + 4), 0, 7);
    g.setLineDash([]); g.lineWidth = 4; g.strokeStyle = "#ffffffcc"; g.stroke();
    g.setLineDash(s.keep ? [] : [6, 4]); g.lineWidth = 2; g.strokeStyle = s.keep ? "#e0735a" : "#4269d6"; g.stroke();
  }
}

function Moods({ scene, look, rev, mine, pick, pickMine, keep }: { scene: Scene; look: Look; rev: number; mine: Mine[]; pick(m: MoodKey): void; pickMine(i: number): void; keep(): void }) {
  const [pics, setPics] = useState<HTMLCanvasElement[]>([]);
  const { fix, off, spots, amt, crop, cp: { rot } } = look;
  useEffect(() => {
    const id = setTimeout(() => {
      const base: Look = { ...LOOK, cp: { ...COMP, rot }, fix, off, spots, amt, crop };
      setPics([...(Object.keys(MOODS) as MoodKey[]).map((m) => thumb(scene, { ...base, bg: moodBg(m) }, 132)), thumb(scene, { ...base, keepBg: true }, 132), ...mine.map((m) => thumb(scene, { ...base, bg: m.bg, dir: m.dir, fix: { ...fix, face: m.face } }, 132))]);
    }, 30);
    return () => clearTimeout(id);
  }, [scene, fix, off, spots, amt, crop, rot, rev, mine]);
  const pic = (i: number, c: string) => <i style={{ background: c }}>{pics[i] && <View2 src={pics[i]} label="" />}</i>;
  return <div className="opts n4 moods">
    {(Object.keys(MOODS) as MoodKey[]).map((m, i) => <button key={m} aria-pressed={!look.keepBg && look.mood === m} onClick={() => pick(m)}>{pic(i, MOODS[m].c)}{MOODS[m].name}</button>)}
    <button aria-pressed={look.keepBg} onClick={keep}>{pic(7, "#d8d2c8")}원래 배경</button>
    {mine.map((m, i) => <button key={m.name} aria-pressed={!look.keepBg && look.mood === `m${i}`} onClick={() => pickMine(i)}>{pic(8 + i, m.bg.c)}{m.name}</button>)}
  </div>;
}

/** 규격 고르기. 직접 입력은 채용 사이트마다 다른 픽셀 규격을 그대로 넣기 위한 것 */
function Sizes({ preset, setPreset }: { preset: PresetKey; setPreset(k: PresetKey): void }) {
  const own = !(preset in PRESETS), now = presetOf(preset);
  const [open, setOpen] = useState(own);
  const [w, setW] = useState(own ? `${now.w}` : ""), [h, setH] = useState(own ? `${now.h}` : "");
  const ok = sizeOk(+w, +h), use = () => { if (ok) { (document.activeElement as HTMLElement | null)?.blur(); setPreset(`${+w}x${+h}`); } };
  const num = (label: string, v: string, set: (v: string) => void) => <label>{label}<input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={4} value={v} placeholder={label === "가로" ? "160" : "200"} onChange={(e) => set(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => { if (e.key === "Enter") use(); }} /></label>;
  return <><div className="opts" style={{ marginBottom: 12 }}>
    {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((k) => <button key={k} aria-pressed={k === preset} onClick={() => { setOpen(false); setPreset(k); }}>{PRESETS[k].name}<small>{PRESETS[k].note}</small></button>)}
    <button aria-pressed={own} aria-expanded={open} onClick={() => setOpen(true)}>직접 입력<small>{own ? now.note : "픽셀"}</small></button></div>
    {open && <div className="card px"><div>{num("가로", w, setW)}<b>×</b>{num("세로", h, setH)}<button className="btn s" disabled={!ok} onClick={use}>적용</button></div>
      <p className="sm">{w && h && !ok ? `${SIDE.min}~${SIDE.max} 사이로, 가로가 세로의 절반에서 1.5배 사이여야 해요.` : "제출하는 곳에 적힌 픽셀 크기를 그대로 넣으세요."}</p></div>}
    {(preset === "jk" || preset === "sr") && <p className="sm">2026년 7월 안내 기준이에요. 바뀔 수 있으니 올리기 전에 사이트의 안내를 확인하세요.</p>}</>;
}

const CHIPS = ["#fefefe", "#efe6d8", "#c5c6cb", "#62656e", "#b3a9a8", "#97a6bb", "#94bcd5", "#b9aed0", "#df8786", "#c3949a"];
const SIZES: [number, string][] = [[122, "얼굴 크게"], [100, "증명사진"], [68, "상반신"]];

function Slide({ name, v, min, max, step = 1, unit = "", set, off }: { step?: number; name: string; v: number; min: number; max: number; unit?: string; set(n: number): void; off?: boolean }) {
  return <div className="fx"><div className="btw"><label htmlFor={`d-${name}`}>{name}</label><output>{min < 0 && v > 0 ? "+" : ""}{v}{unit}</output></div>
    <input id={`d-${name}`} type="range" min={min} max={max} step={step} value={v} disabled={off} onChange={(e) => set(+e.target.value)} /></div>;
}

/** 직접 연출: 배경·조명·구도를 손수 정한다 */
function Direct({ look, setLook, mine, keepMine, say, brush, locked }: { look: Look; setLook(f: (l: Look) => Look): void; mine: Mine[]; keepMine(m: Mine[]): void; say(m: string): void; brush(): void; locked: boolean }) {
  const base = useRef(look); // 이 화면에 들어올 때의 모습
  const bg = (b: Partial<Look["bg"]>) => setLook((l) => ({ ...l, mood: "my", keepBg: false, bg: { ...l.bg, ...b } }));
  const cp = (c: Partial<Look["cp"]>) => setLook((l) => ({ ...l, cp: { ...l.cp, ...c } }));
  const save = () => {
    if (look.keepBg) return say("배경색을 고른 뒤 저장할 수 있어요");
    if (mine.length >= 8) return say("8개까지 저장할 수 있어요. 안 쓰는 연출을 지워 주세요");
    let n = 1; while (mine.some((m) => m.name === `내 연출 ${n}`)) n++;
    keepMine([...mine, { name: `내 연출 ${n}`, bg: look.bg, dir: look.dir, face: look.fix.face }]);
    setLook((l) => ({ ...l, mood: `m${mine.length}` })); say(`분위기 목록에 '내 연출 ${n}'으로 저장했어요`);
  };
  const own = !look.keepBg && !CHIPS.includes(look.bg.c);
  return <>
    <div className="card"><h2>배경</h2>
      <div className="chips">{CHIPS.map((c) => <button key={c} style={{ background: c }} aria-label={`배경색 ${c}`} disabled={locked} aria-pressed={!look.keepBg && look.bg.c === c} onClick={() => bg({ c })} />)}
        <label className="any" data-on={own || undefined} style={own ? { background: look.bg.c } : undefined}><input type="color" aria-label="원하는 배경색 고르기" disabled={locked} value={look.bg.c} onChange={(e) => bg({ c: e.target.value })} /></label>
        <button className="txt" aria-label="원래 배경" aria-pressed={look.keepBg} onClick={() => setLook((l) => ({ ...l, keepBg: true }))}>원래</button></div>
      <Slide name="아래로 갈수록 밝게" v={look.bg.grad} min={0} max={100} unit="%" off={look.keepBg} set={(grad) => bg({ grad })} />
      <Slide name="인물 뒤 배경 빛" v={look.bg.glow} min={0} max={100} unit="%" off={look.keepBg} set={(glow) => bg({ glow })} />
      {!look.keepBg && <button className="btn s" onClick={brush}>머리카락·어깨 경계 다듬기</button>}</div>
    <div className="card"><h2>조명</h2>
      <Slide name="얼굴 화사하게" v={look.off.face ? 0 : look.fix.face} min={0} max={100} unit="%" set={(face) => setLook((l) => ({ ...l, off: { ...l.off, face: false }, fix: { ...l.fix, face } }))} />
      <Slide name="빛 방향 (왼쪽 – 오른쪽)" v={look.dir} min={-100} max={100} set={(dir) => setLook((l) => ({ ...l, dir }))} /></div>
    <div className="card"><h2>구도</h2>
      <div className="opts" style={{ marginBottom: 10 }}>{SIZES.map(([z, n]) => <button key={z} aria-pressed={look.cp.zoom === z} onClick={() => cp({ zoom: z })}>{n}</button>)}</div>
      <Slide name="인물 크기" v={look.cp.zoom} min={60} max={140} unit="%" set={(zoom) => cp({ zoom })} />
      <Slide name="위아래 위치" v={look.cp.y} min={-15} max={15} set={(y) => cp({ y })} />
      <Slide name="기울기" v={look.cp.rot} min={-12} max={12} step={0.5} unit="°" set={(rot) => cp({ rot })} /></div>
    <div className="row" style={{ marginBottom: 12 }}><button className="btn s" onClick={() => { const b = base.current; setLook((l) => ({ ...l, mood: b.mood, bg: b.bg, dir: b.dir, cp: b.cp, keepBg: b.keepBg, off: { ...l.off, face: b.off.face }, fix: { ...l.fix, face: b.fix.face } })); say("이 화면에 들어오기 전으로 되돌렸어요"); }}>되돌리기</button><button className="btn s" onClick={save}>이 연출 저장</button></div>
    {mine.length > 0 && <div className="card"><h2>저장한 연출</h2><ul className="list saved">{mine.map((m, i) => <li key={m.name}><i style={{ background: m.bg.c }} />{m.name}
      <button aria-label={`${m.name} 지우기`} onClick={() => { keepMine(mine.filter((_, n) => n !== i)); setLook((l) => (/^m\d/.test(l.mood) ? { ...l, mood: "my" } : l)); say(`'${m.name}'을 지웠어요`); }}>지우기</button></li>)}</ul></div>}
  </>;
}

function Slot({ n, full, add, drop }: { n: number; full: boolean; add(f: File): void; drop(): void }) {
  const ref = useRef<HTMLInputElement>(null);
  return <><input ref={ref} className="file" type="file" tabIndex={-1} aria-label={`${n}번째 사진 파일`} accept="image/*,.heic,.heif" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) add(f); }} />
    <button className="btn s" onClick={() => (full ? drop() : ref.current?.click())}>{n}번째 {full ? "비우기" : "사진 넣기"}</button></>;
}

/** 입술 색 고르기. 처음에는 바르지 않은 상태다 */
function Lips({ look, setLook, mark }: { look: Look; setLook(f: (l: Look) => Look): void; mark(): void }) {
  const lip = look.lip, own = !!lip && !LIPS.some((q) => q.c === lip.c), pick = (c: string) => setLook((l) => ({ ...l, lip: { c, v: l.lip?.v || LIP_V } }));
  return <div className="card"><h2>입술 색</h2>
    <div className="opts n4 lips">
      <button aria-pressed={!lip} onClick={() => { mark(); setLook((l) => ({ ...l, lip: null })); }}><i className="none" />안 바름</button>
      {LIPS.map((q) => <button key={q.c} aria-pressed={lip?.c === q.c} onClick={() => { if (lip?.c !== q.c) mark(); pick(q.c); }}><i style={{ background: q.c }} />{q.name}</button>)}
      <label data-on={own || undefined}><i className="any" style={own ? { background: lip!.c } : undefined} />직접<input type="color" aria-label="원하는 입술 색 고르기" onClick={mark} value={lip?.c ?? LIPS[1].c} onChange={(e) => pick(e.target.value)} /></label>
    </div>
    {lip && <Slide name="진하기" v={lip.v} min={10} max={100} unit="%" set={(v) => setLook((l) => (l.lip ? { ...l, lip: { ...l.lip, v } } : l))} />}
    <p className="sm" style={{ margin: "10px 0 0" }}>입술 모양은 바꾸지 않고 색만 입혀요.</p></div>;
}

function Fixes({ look, setLook, face }: { look: Look; setLook(f: (l: Look) => Look): void; face: boolean }) {
  return <>{(Object.keys(FIXES) as FixKey[]).filter((k) => face || !["even", "spot", "scar", "dark"].includes(k)).map((k) => {
    const f = FIXES[k], v = look.fix[k], live = !look.off[k] && (f.unit || f.max ? true : !!v);
    return <div className="fx" key={k}>
      <div className="btw"><label htmlFor={`s-${k}`}>{f.name}</label>
        {f.max !== undefined && <output>{!f.unit && v > 0 ? "+" : ""}{v}{f.unit ?? ""}</output>}
        <input type="checkbox" role="switch" id={`s-${k}`} checked={live} onChange={(e) => { const c = e.target.checked; setLook((l) => f.max !== undefined ? { ...l, off: { ...l.off, [k]: !c } } : { ...l, off: { ...l.off, [k]: false }, fix: { ...l.fix, [k]: c ? 1 : NONE[k] } }); }} /></div>
      {f.max !== undefined && <input type="range" aria-label={`${f.name} 세기`} min={f.min} max={f.max} value={v} disabled={!live} onChange={(e) => { const n = +e.target.value; setLook((l) => ({ ...l, fix: { ...l.fix, [k]: n } })); }} />}
    </div>;
  })}</>;
}

/** 배경이 덜 지워졌거나 잘못 지워진 곳을 손가락으로 고친다 */
function Brush({ scene, color, say, done }: { scene: Scene; color: string; say(m: string): void; done(): void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [back, setBack] = useState(false);
  const [size, setSize] = useState(36);
  const undo = useRef<HTMLCanvasElement[]>([]);
  const last = useRef<{ x: number; y: number } | null>(null);
  const draw = useCallback(() => {
    const c = ref.current, g = c?.getContext("2d"); if (!c || !g) return;
    const { width: w, height: h } = scene.raw;
    if (c.width !== w) { c.width = w; c.height = h; }
    const p = makeCanvas(w, h); p.g.drawImage(scene.mask, 0, 0); p.g.globalCompositeOperation = "source-in"; p.g.drawImage(scene.fg, 0, 0);
    g.globalAlpha = 1; g.fillStyle = color; g.fillRect(0, 0, w, h); g.globalAlpha = 0.25; g.drawImage(scene.raw, 0, 0); g.globalAlpha = 1; g.drawImage(p.c, 0, 0);
  }, [scene, color]);
  useEffect(draw, [draw]);
  const at = (e: React.PointerEvent) => { const c = ref.current!, q = c.getBoundingClientRect(); return { x: ((e.clientX - q.left) * c.width) / q.width, y: ((e.clientY - q.top) * c.height) / q.height }; };
  const dab = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const g = scene.mask.getContext("2d"); if (!g) return;
    g.save(); g.globalCompositeOperation = back ? "source-over" : "destination-out"; g.lineCap = "round"; g.lineWidth = (size / 390) * scene.raw.width; g.shadowBlur = 0;
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x + 0.1, b.y); g.stroke(); g.restore(); draw();
  };
  return <div className="two edit fixing">
    <div className="stick"><div className="stage"><canvas ref={ref} className="paint" role="img" aria-label="경계를 다듬을 사진"
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); scene.mask0 ??= copy(scene.mask); const m = makeCanvas(scene.mask.width, scene.mask.height); m.g.drawImage(scene.mask, 0, 0); undo.current.push(m.c); if (undo.current.length > 6) undo.current.shift(); last.current = at(e); dab(last.current, last.current); }}
      onPointerMove={(e) => { if (!last.current) return; const n = at(e); dab(last.current, n); last.current = n; }}
      onPointerUp={() => { last.current = null; }} onPointerCancel={() => { last.current = null; }} /></div></div>
    <div><h1>경계 다듬기</h1><p className="sub">잘못 지워졌거나 덜 지워진 곳을 손가락으로 문지르세요.</p>
      <div className="opts n2"><button aria-pressed={!back} onClick={() => setBack(false)}>지우기</button><button aria-pressed={back} onClick={() => setBack(true)}>되살리기</button></div>
      <div className="fx" style={{ border: 0 }}><label htmlFor="bs">붓 크기</label><input id="bs" type="range" min={8} max={90} value={size} onChange={(e) => setSize(+e.target.value)} /></div>
      <div className="row"><button className="btn w" onClick={() => { const m = undo.current.pop(); if (!m) return say("취소할 것이 없어요"); const g = scene.mask.getContext("2d")!; g.clearRect(0, 0, m.width, m.height); g.drawImage(m, 0, 0); draw(); }}>한 번 취소</button><button className="btn" onClick={done}>다 했어요</button></div></div>
  </div>;
}

/** 손잡이를 밀어 전후를 비교한다 */
function Compare({ a, b }: { a: HTMLCanvasElement; b: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [v, setV] = useState(35);
  useEffect(() => {
    const c = ref.current, g = c?.getContext("2d"); if (!c || !g) return;
    if (c.width !== b.width || c.height !== b.height) { c.width = b.width; c.height = b.height; }
    const x = Math.round((c.width * v) / 100);
    g.drawImage(b, 0, 0); if (x) g.drawImage(a, 0, 0, x, c.height, 0, 0, x, c.height);
    if (v > 0 && v < 100) { g.fillStyle = "#fff"; g.fillRect(x - 1, 0, 3, c.height); }
  }, [a, b, v]);
  return <div className="cmp"><canvas ref={ref} role="img" aria-label="전후 비교" /><input type="range" min={0} max={100} value={v} aria-label="전후 비교 위치" onChange={(e) => setV(+e.target.value)} /><span>전</span><span>후</span></div>;
}

const LIMITS: [number, string][] = [[0, "제한 없음"], [100, "100KB 이하"], [50, "50KB 이하"], [30, "30KB 이하"]];
const today = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };

/** 저장·보내기 단추. 저장하면 내 작업에도 넣는다(끌 수 있다) */
function SaveBox({ file, label, say, fail, keep }: { file: File | null; label: string; say(m: string): void; fail(m: string): void; keep(): void }) {
  const [share, setShare] = useState(false);
  const [kakao, setKakao] = useState("");
  const [store, setStore] = useState(true);
  useEffect(() => { if (/KAKAOTALK/i.test(navigator.userAgent)) setKakao(`kakaotalk://web/openExternal?url=${encodeURIComponent(window.location.origin)}`); }, []);
  useEffect(() => { try { setStore(localStorage.getItem("keep") !== "0"); } catch { /* 저장이 막힌 브라우저 */ } }, []);
  useEffect(() => { setShare(!!file && !!navigator.canShare?.({ files: [file] })); }, [file]);
  const save = () => {
    if (!file) return;
    const url = URL.createObjectURL(file), l = document.createElement("a");
    l.href = url; l.download = file.name; document.body.append(l); l.click(); l.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    say("저장을 시작했어요. '다운로드' 폴더를 확인해 주세요"); if (store) keep();
  };
  const send = async () => {
    if (!file) return;
    try { await navigator.share({ files: [file] }); if (store) keep(); }
    catch (e) { if ((e as Error).name !== "AbortError") fail("공유하지 못했어요. '이 기기에 저장'을 눌러 주세요."); }
  };
  return <>
    {kakao && <div className="warn">카카오톡 안에서는 저장이 안 될 수 있어요. <a href={kakao}>다른 브라우저로 열기</a></div>}
    <label className="card keep"><span><b>내 작업에도 보관</b><small>이 기기의 브라우저에만 남아요. 함께 쓰는 기기라면 꺼 두세요.</small></span><input type="checkbox" role="switch" checked={store} onChange={(e) => { setStore(e.target.checked); try { localStorage.setItem("keep", e.target.checked ? "1" : "0"); } catch { /* 저장이 막힌 브라우저 */ } }} /></label>
    <button className="btn" onClick={save} disabled={!file}>{label}</button>
    {share && <button className="btn s" onClick={() => void send()}>사진첩·다른 앱으로 보내기</button>}
  </>;
}

function Result({ scene, fit, look, cuts, name, preset, back, fresh, say, fail, keep, print }: { scene: Scene; fit: Fit; look: Look; cuts: Cut[]; name: string; preset: PresetKey; back(): void; fresh(): void; say(m: string): void; fail(m: string): void; keep(c: HTMLCanvasElement): void; print?: () => void }) {
  const zoom = bigScale(presetOf(preset)), [big, setBig] = useState(false), scale = big && zoom ? zoom : 1;
  const res = useMemo(() => ({ o: output(scene, look, preset, false, cuts, scale), a: output(scene, look, preset, true, cuts, scale).c }), [scene, look, preset, cuts, scale]);
  const { o, a } = res, { c: out } = o, p = presetOf(preset), note = fitNote(o.fit === "none" ? { ...o, fit } : o, look.cp);
  const [fmt, setFmt] = useState<Fmt>("image/jpeg");
  const [lim, setLim] = useState(0);
  const [got, setGot] = useState<{ file: File; fits: boolean; q: number } | null>(null);
  useEffect(() => {
    let live = true;
    const f = `프로필_${p.file}${look.lay === "one" ? "" : look.lay === "three" ? "_세컷" : "_테두리"}${scale > 1 ? "_고화질" : ""}_${today()}`;
    setGot(null);
    (fmt === "image/png" ? toFile(out, fmt, `${f}.png`, 1, 300 * scale).then((file) => ({ file, fits: true, q: 1 })) : fitFile(out, `${f}.jpg`, lim, 300 * scale))
      .then((g) => { if (live) setGot(g); })
      .catch((e) => live && fail(e instanceof PhotoError ? e.message : "사진 파일을 만들지 못했어요."));
    return () => { live = false; };
  }, [out, fmt, lim, p, fail, look.lay, scale]);
  return <div className="two">
    <div className="stick"><div className="stage"><Compare a={a} b={out} /></div><p className="sm" style={{ textAlign: "center" }}>사진을 좌우로 밀어 전후를 비교하세요</p></div>
    <div>
      <div className="card"><div className="btw"><h2 style={{ margin: 0 }}>{p.name}{look.lay !== "one" && ` · ${LAYS[look.lay].name}`}</h2><b>{got ? `${Math.ceil(got.file.size / 1024)}KB` : "…"}</b></div>
        <p className="sm" style={{ margin: "4px 0 0" }}>{out.width} × {out.height} 픽셀{p.cm && look.lay !== "three" && ` · 인쇄하면 ${p.cm}cm`} · {name} · 보정 {look.amt}%</p></div>
      {zoom > 0 && <div className="card"><h2>사진 크기</h2><div className="opts n2"><button aria-pressed={!big} onClick={() => setBig(false)}>기본<small>{p.w} × {p.h}</small></button><button aria-pressed={big} onClick={() => setBig(true)}>고화질<small>{Math.round(p.w * zoom)} × {Math.round(p.h * zoom)}</small></button></div>
        <p className="sm" style={{ margin: "10px 0 0" }}>인쇄 크기는 둘 다 {p.cm}cm예요. 제출하는 곳에 픽셀 안내가 없으면 고화질이 더 또렷해요.</p></div>}
      <div className="card"><h2>파일 종류</h2><div className="opts n2">
        <button aria-pressed={fmt === "image/jpeg"} onClick={() => setFmt("image/jpeg")}>JPG<small>대부분 이걸로 충분해요</small></button>
        <button aria-pressed={fmt === "image/png"} onClick={() => { setFmt("image/png"); setLim(0); }}>PNG<small>더 크고 손실 없음</small></button></div></div>
      <div className="card"><h2>파일 용량</h2><div className="opts n2">{LIMITS.map(([k, t]) => <button key={k} aria-pressed={k === lim} onClick={() => { setLim(k); if (k) setFmt("image/jpeg"); }}>{t}</button>)}</div>
        <p className={`sm${got && !got.fits ? " no" : ""}`} role="status" style={{ margin: "10px 0 0" }}>{!lim ? "가장 좋은 화질로 저장해요. 제출하는 곳에 용량 제한이 있으면 골라 주세요." : !got ? "용량을 맞추는 중이에요" : !got.fits ? `이 크기로는 ${lim}KB에 맞출 수 없어요. 한 컷이나 더 작은 규격을 골라 주세요.` : got.q < 0.5 ? "용량은 맞췄지만 화질이 조금 거칠어 보일 수 있어요." : "화질을 최대한 지키면서 용량을 맞췄어요."}</p></div>
      {note && <div className="warn">{note}</div>}
      <div className="warn">여권·신분증 제출용으로는 쓸 수 없어요. 이력서도 보정을 받지 않는 곳이 있으니 제출처 기준을 먼저 확인하세요.</div>
      <SaveBox file={got?.fits ? got.file : null} label="이 기기에 저장" say={say} fail={fail} keep={() => keep(out)} />
      {print && <button className="btn w" onClick={print}>인화지에 여러 장 배치</button>}
      <div className="row" style={{ marginTop: 10 }}><button className="btn w" onClick={back}>다시 꾸미기</button><button className="btn w" onClick={fresh}>새 사진</button></div>
    </div>
  </div>;
}

/** 인화지 한 장에 같은 사진을 여러 장 놓는다 */
function Print({ scene, look, preset, back, say, fail, keep }: { scene: Scene; look: Look; preset: PresetKey; back(): void; say(m: string): void; fail(m: string): void; keep(): void }) {
  const [size, setSize] = useState<PresetKey>(presetOf(preset).cm ? preset : "r34");
  const [cut, setCut] = useState(true);
  const [paper, setPaper] = useState<PaperKey>("p46");
  const [file, setFile] = useState<File | null>(null);
  const p = presetOf(size), one = useMemo(() => output(scene, look.lay === "three" ? { ...look, lay: "one" } : look, size).c, [scene, look, size]);
  const { c, n } = useMemo(() => {
    const s = layout(p.w, p.h, paper), { c, g } = makeCanvas(s.w, s.h);
    g.fillStyle = "#fff"; g.fillRect(0, 0, s.w, s.h);
    for (const q of s.cells) { g.drawImage(one, q.x, q.y); if (cut) { g.strokeStyle = "#9aa3b5"; g.lineWidth = 2; g.setLineDash([12, 8]); g.strokeRect(q.x - 1, q.y - 1, p.w + 2, p.h + 2); } }
    return { c, n: s.n };
  }, [one, p, cut, paper]);
  useEffect(() => {
    let live = true; setFile(null);
    toFile(c, "image/jpeg", `프로필_인화${PAPERS[paper].file}_${p.file}_${n}장_${today()}.jpg`).then((f) => { if (live) setFile(f); }).catch(() => live && fail("인화용 파일을 만들지 못했어요."));
    return () => { live = false; };
  }, [c, n, p, fail, paper]);
  return <div className="two">
    <div className="stick"><div className="stage"><View2 src={c} label={`${PAPERS[paper].name} 인화지에 사진 ${n}장`} /></div></div>
    <div><h1>한 장에 {n}장이 들어가요</h1><p className="sub">{paper === "a4" ? "집에 있는 프린터에 사진용 종이를 넣고 뽑아 자르면 됩니다." : `${paper === "p46" ? "편의점이나 사진관" : "사진관"}에서 ${PAPERS[paper].name} 사진 한 장으로 뽑아 자르면 됩니다.`}</p>
      <div className="card"><h2>인화지</h2><div className="opts">{(Object.keys(PAPERS) as PaperKey[]).map((k) => <button key={k} aria-pressed={k === paper} onClick={() => setPaper(k)}>{PAPERS[k].name}<small>{PAPERS[k].note}</small></button>)}</div></div>
      <div className="card"><h2>사진 크기</h2><div className="opts n2">{(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).filter((k) => PRESETS[k].cm).map((k) => <button key={k} aria-pressed={k === size} onClick={() => setSize(k)}>{PRESETS[k].cm} cm</button>)}</div></div>
      <label className="card keep"><b>자르는 선 표시</b><input type="checkbox" role="switch" checked={cut} onChange={(e) => setCut(e.target.checked)} /></label>
      <div className="warn">인쇄할 때 ‘용지에 맞춤’을 끄고 실제 크기(100%)로 뽑아야 크기가 맞아요. 인화하는 곳에 따라 1~2mm 다를 수 있으니, 중요한 제출용이면 한 장만 먼저 뽑아 재 보세요.</div>
      <SaveBox file={file} label="인화용 파일 저장" say={say} fail={fail} keep={keep} />
      <button className="btn w" onClick={back}>돌아가기</button></div>
  </div>;
}

function Works({ open, choose, say }: { open(w: Work): void; choose(): void; say(m: string): void }) {
  const [list, setList] = useState<(Work & { url: string })[] | null>(null);
  const [bad, setBad] = useState(false);
  const [sure, setSure] = useState(""); // 한 번 더 눌러야 지운다
  const urls = useRef<string[]>([]);
  const read = useCallback(async () => {
    try { const l = (await listWorks()).map((w) => ({ ...w, url: URL.createObjectURL(w.thumb) })); urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = l.map((w) => w.url); setList(l); }
    catch { setBad(true); }
  }, []);
  useEffect(() => { void read(); return () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; }; }, [read]);
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(""), 4000); return () => clearTimeout(t); }, [sure]);
  const del = async (id: string) => {
    if (sure !== id) return setSure(id);
    setSure("");
    try { if (id === "all") await clearWorks(); else await dropWork(id); await read(); say("지웠어요"); } catch { say("지우지 못했어요. 다시 눌러 주세요"); }
  };
  return <><h1>내 작업</h1><p className="sub">이 기기의 브라우저에만 보관돼요. 브라우저 기록을 지우거나 오래 쓰지 않으면 사라질 수 있으니, 필요한 사진은 파일로 저장해 두세요.</p>
    {bad && <div className="warn">이 브라우저에서는 작업을 보관할 수 없어요. 시크릿 모드라면 일반 창에서 열어 주세요.</div>}
    {list && !list.length && <div className="card"><p style={{ marginTop: 0 }}>아직 보관한 작업이 없어요. 사진을 꾸미고 저장하면 여기에 모입니다.</p><button className="btn" onClick={choose}>사진 고르기</button></div>}
    {!!list?.length && <><div className="grid">{list.map((w) => { const d = new Date(w.t); return <div className="card" key={w.id}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={w.url} alt={`${presetOf(w.preset).name} ${w.name}`} /><b>{presetOf(w.preset).name}</b><div className="sm">{w.look.lay !== "one" && `${LAYS[w.look.lay].name} · `}{w.name}<br />{d.getMonth() + 1}월 {d.getDate()}일 {String(d.getHours()).padStart(2, "0")}:{String(d.getMinutes()).padStart(2, "0")}</div>
      <div className="row"><button onClick={() => open(w)}>열기</button><button className="del" onClick={() => void del(w.id)}>{sure === w.id ? "정말요?" : "삭제"}</button></div></div>; })}</div>
      <p className="sm">{list.length}개 보관 중 · {MAX_WORKS}개까지</p>
      <button className="btn w" onClick={() => void del("all")}>{sure === "all" ? "한 번 더 누르면 모두 지워요" : "모두 지우기"}</button></>}
  </>;
}

function Help({ camera }: { camera(): void }) {
  return <><h1>만화로 보는 사용법</h1><Comic camera={camera} /><h1 className="ask">궁금한 점</h1><div className="two">
    <div>
      <details className="card more"><summary>지금 되는 것</summary><p>배경 지우기와 분위기 배경 7종, 얼굴 화사하게, 잡티·흉터·다크서클 정리, 입술 색 입히기, 배경·조명·구도 직접 연출, 세 컷과 흰 테두리, 안내선 촬영, 규격과 용량에 맞춰 저장하기, 인화지(4×6·5×7·A4) 배치, 내 작업 보관이 됩니다.</p></details>
      <details className="card more"><summary>홈 화면에 두고 쓰기</summary><p>안드로이드 크롬은 첫 화면의 ‘설치’나 오른쪽 위 메뉴의 ‘홈 화면에 추가’를, 아이폰 사파리는 공유 단추의 ‘홈 화면에 추가’를 누르세요. 사진을 한 번 꾸민 뒤에는 인터넷이 끊겨도 쓸 수 있습니다.</p></details>
      <details className="card more"><summary>카메라가 안 켜져요</summary><p>주소창 옆 자물쇠(또는 설정) 표시를 눌러 카메라를 허용으로 바꾸고 새로고침하세요. 그래도 안 되면 촬영 화면의 ‘폰 카메라로 찍기’를 누르세요.</p></details>
      <details className="card more"><summary>저장한 사진이 안 보여요</summary><p>안드로이드는 내 파일의 다운로드 폴더에, 아이폰은 파일 앱의 다운로드에 들어갑니다. 사진첩에 넣으려면 ‘사진첩·다른 앱으로 보내기’를 누르세요.</p></details>
    </div>
    <div>
      <details className="card more"><summary>내 사진은 어디로 가나요</summary><p>어디로도 가지 않습니다. 얼굴 찾기, 배경 지우기, 보정을 모두 이 기기의 브라우저에서 처리합니다. 저장할 때 ‘내 작업에도 보관’을 켜 두면 이 기기의 브라우저에 남고, 내 작업에서 언제든 지울 수 있습니다. 꺼 두면 창을 닫을 때 사라집니다. 처음 한 번 AI 파일을 내려받을 뿐, 사진을 보내지는 않습니다.</p></details>
      <details className="card more"><summary>하지 않는 것</summary><p>얼굴형, 눈 크기, 입술 모양, 옷은 바꾸지 않습니다. 입술 색은 직접 고른 때만 입힙니다. 새 얼굴을 만들어 내지도 않습니다. 점은 본인의 특징이라 자동으로 지우지 않고 남겨 둡니다.</p></details>
      <details className="card more"><summary>여권 사진으로 써도 되나요</summary><p>안 됩니다. 이 앱은 여권·신분증 규격을 확인해 주지 않습니다. 3.5×4.5도 연습용입니다.</p></details>
    </div>
  </div></>;
}

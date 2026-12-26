"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { clampFace, PRESETS, startFace, turnFace, type Box, type PresetKey } from "@/lib/crop";
import { AMT, autoFace, compose, FIXES, MOODS, NONE, on, output, paint, prepare, QUICK, thumb, zoomBox, type FixKey, type Look, type MoodKey, type Scene } from "@/lib/look";
import type { Spot } from "@/lib/retouch";
import { loadPhoto, makeCanvas, PhotoError, toFile, turn, type Photo } from "@/lib/photo";

type View = "home" | "check" | "edit" | "result" | "help";
const VIEWS: View[] = ["home", "check", "edit", "result", "help"];
const NEEDS_PHOTO: View[] = ["check", "edit", "result"];
const STEPS: [View, string][] = [["check", "사진 확인"], ["edit", "꾸미기"], ["result", "저장"]];
type SampleKey = "w" | "m";
/** 예시 사진은 AI로 만든 가상 인물 */
const SAMPLES: Record<SampleKey, string> = { w: "여성", m: "남성" };
const LOOK: Look = { mood: "sky", keepBg: false, fix: { ...QUICK.nat.fix }, off: {}, spots: [], amt: AMT };
const moved = (a: Box, b: Box) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h)) > b.h * 0.02;
type Fmt = "image/jpeg" | "image/png";

export default function Studio() {
  const [view, setView] = useState<View>("home");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [face, setFace] = useState<Box>({ x: 0, y: 0, w: 1, h: 1 });
  const [found, setFound] = useState(false);
  const [scene, setScene] = useState<Scene | null>(null);
  const [look, setLook] = useState<Look>(LOOK);
  const [preset, setPreset] = useState<PresetKey>("r34");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const has = useRef(false);
  const run = useRef(0);

  const go = useCallback((v: View, replace = false) => {
    window.history[replace ? "replaceState" : "pushState"]({ v }, "", v === "home" ? window.location.pathname : `#${v}`);
    setView(v); window.scrollTo(0, 0);
  }, []);

  /** 얼굴 찾기 → 배경 지우기 → 피부 살피기. 모두 이 기기 안에서 한다 */
  const analyse = useCallback(async (p: Photo, box: Box | null, id: number) => {
    const say = (m: string) => { if (id === run.current) setBusy(m); };
    say("얼굴을 찾는 중이에요"); await paint();
    const hit = box ?? (await autoFace(p));
    const sc = await prepare(p, hit ?? startFace(p.w, p.h), !box && !!hit, say);
    if (id !== run.current) return false;
    setScene(sc); setFace(sc.found); setFound(!!hit);
    setLook((l) => ({ ...l, spots: sc.spots, keepBg: sc.noMatte || l.keepBg }));
    if (sc.noMatte) setError("배경 지우기를 준비하지 못했어요. 인터넷 연결을 확인하고 사진을 다시 골라 주세요. 자르기와 보정은 쓸 수 있어요.");
    return true;
  }, []);

  const open = useCallback(async (file: Blob, name: string, to: View = "check", replace = false) => {
    const id = ++run.current;
    setError(""); setBusy("사진을 여는 중이에요");
    try {
      const p = await loadPhoto(file, name, (m) => id === run.current && setBusy(m));
      if (id !== run.current) return;
      setLook((l) => ({ ...l, keepBg: false }));
      if (!(await analyse(p, null, id))) return;
      has.current = true; setPhoto(p); go(to, replace);
    } catch (e) {
      if (id !== run.current) return;
      setError(e instanceof PhotoError ? e.message : "사진을 여는 중에 문제가 생겼어요. 다른 사진으로 다시 해 주세요.");
      if (!has.current) go("home", true);
    } finally { if (id === run.current) setBusy(""); }
  }, [go, analyse]);

  /** 얼굴 상자를 옮겼거나 사진을 돌렸을 때 다시 살핀다 */
  const redo = async (p: Photo, box: Box | null, then?: () => void) => {
    const id = ++run.current; setError("");
    try { if (await analyse(p, box, id)) { setPhoto(p); then?.(); } }
    catch { setError("사진을 살피는 중에 문제가 생겼어요. 다시 한 번 눌러 주세요."); }
    finally { if (id === run.current) setBusy(""); }
  };

  const sample = useCallback(async (k: SampleKey, to: View = "check", replace = false) => {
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
    else if (demo === "help") go("help", true);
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
    const files = (l?: FileList | null) => { const f = l?.[0]; if (f) void open(f, f.name); };
    const paste = (e: ClipboardEvent) => files(e.clipboardData?.files);
    const drag = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); setOver(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); files(e.dataTransfer?.files); };
    window.addEventListener("paste", paste); window.addEventListener("dragover", drag); window.addEventListener("dragleave", leave); window.addEventListener("drop", drop);
    return () => { window.removeEventListener("paste", paste); window.removeEventListener("dragover", drag); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", drop); };
  }, [open]);

  // 고른 보정 정도는 이 기기에 기억해 두고 다음 사진에도 쓴다
  useEffect(() => { try { const n = Number(localStorage.getItem("amt") ?? NaN); if (n >= 0 && n <= 100) setLook((l) => ({ ...l, amt: n })); } catch { /* 저장이 막힌 브라우저 */ } }, []);
  useEffect(() => { try { if (look.amt !== AMT || localStorage.getItem("amt")) localStorage.setItem("amt", String(look.amt)); } catch { /* 저장이 막힌 브라우저 */ } }, [look.amt]);

  const choose = () => input.current?.click();

  return <>
    <header><div className="wrap">
      <button className="brand" onClick={() => go("home")} aria-label="portrait.studio 처음으로">portrait<i>.</i>studio</button>
      <nav><button onClick={() => go("help")} aria-current={view === "help" ? "page" : undefined}>도움말</button></nav>
    </div></header>
    <main className={`wrap${over ? " drop" : ""}`}>
      <input ref={input} className="file" type="file" tabIndex={-1} aria-label="사진 파일" accept="image/*,.heic,.heif"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void open(f, f.name); }} />
      {error && <div className="warn" role="alert">{error}</div>}
      {view === "home" && <Home choose={choose} sample={(k) => void sample(k)} back={photo ? () => go("check") : undefined} />}
      {view === "help" && <Help />}
      {photo && NEEDS_PHOTO.includes(view) && <>
        <ol className="steps">{STEPS.map(([v, n]) => <li key={v} aria-current={v === view ? "step" : undefined}>{n}</li>)}</ol>
        {view === "check" && <Check photo={photo} face={face} found={found} setFace={setFace} choose={choose}
          next={() => { if (scene && !moved(face, scene.found)) go("edit"); else void redo(photo, face, () => go("edit")); }}
          turn={() => void redo(turn(photo), null)} reset={() => scene && setFace(scene.found)} />}
        {view === "edit" && scene && <Edit scene={scene} look={look} setLook={setLook} preset={preset} setPreset={setPreset} say={setMsg} prev={() => go("check")} next={() => go("result")} />}
        {view === "result" && scene && <Result key={preset} scene={scene} look={look} preset={preset} back={() => go("edit")} fresh={choose} say={setMsg} fail={setError} />}
      </>}
    </main>
    {busy && <div className="busy" role="status">{busy}</div>}
    {msg && <div className="toast" role="status">{msg}</div>}
  </>;
}

function Home({ choose, sample, back }: { choose(): void; sample(k: SampleKey): void; back?: () => void }) {
  return <div className="two">
    <div className="hero">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <figure><img src="/sample-w.jpg" width={1086} height={1448} alt="예시: 방에서 찍은 상반신 사진" />찍은 사진</figure>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <figure><img src="/sample-w-after.jpg" width={354} height={472} alt="예시: 배경을 하늘색으로 바꾸고 얼굴을 화사하게 정리한 모습" />정리한 사진</figure>
    </div>
    <div>
      <h1>내 얼굴 그대로,<br />사진관에서 찍은 듯이</h1>
      <p className="sub">배경은 원하는 분위기로, 얼굴은 화사하게. 얼굴형과 눈 크기는 바꾸지 않아요.</p>
      <button className="btn" onClick={choose}>사진 고르기</button>
      {back && <button className="btn s" onClick={back}>하던 사진 이어서 하기</button>}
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

function Check({ photo, face, found, setFace, choose, next, turn, reset }: { photo: Photo; face: Box; found: boolean; setFace(b: Box): void; choose(): void; next(): void; turn(): void; reset(): void }) {
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; f: Box; grip: boolean; id: number } | null>(null);
  const { w: W, h: H, quality: q } = photo;
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || d.id !== e.pointerId || !area.current) return;
    const k = W / area.current.clientWidth, dx = (e.clientX - d.x) * k, dy = (e.clientY - d.y) * k;
    if (d.grip) {
      // 크기를 바꿀 때 왼쪽 위 모서리는 그대로 둔다
      const min = Math.min(W, H) * 0.08;
      setFace({ ...d.f, w: Math.max(min, Math.min(W - d.f.x, d.f.w + dx)), h: Math.max(min, Math.min(H - d.f.y, d.f.h + dy)) });
    } else setFace(clampFace(W, H, { ...d.f, x: d.f.x + dx, y: d.f.y + dy }));
  };
  const end = () => { drag.current = null; };
  const key = (e: React.KeyboardEvent) => {
    const s = H * 0.01, a = ({ ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] } as Record<string, number[]>)[e.key];
    if (!a) return;
    e.preventDefault();
    setFace(clampFace(W, H, e.shiftKey ? { ...face, w: face.w + a[0], h: face.h + a[1] } : { ...face, x: face.x + a[0], y: face.y + a[1] }));
  };
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const rows: [string, string, boolean][] = [
    ["크기", q.size === "ok" ? "충분해요" : "작아서 흐릴 수 있어요", q.size === "ok"],
    ["밝기", q.light === "ok" ? "적당해요" : q.light === "dark" ? "너무 어두워요" : "너무 밝아요", q.light === "ok"],
    ["선명도", q.sharp === "ok" ? "또렷해요" : "흐릿해요", q.sharp === "ok"],
  ];
  return <div className="two">
    <div className="pick" ref={area}>
      <View2 src={photo.canvas} label="고른 사진" />
      <div className={`face${face.y / W < 0.12 ? " low" : ""}`} tabIndex={0} role="group" aria-label="얼굴 상자. 화살표 키로 옮기고, 시프트와 화살표로 크기를 바꿉니다" onKeyDown={key}
        style={{ left: pct(face.x, W), top: pct(face.y, H), width: pct(face.w, W), height: pct(face.h, H) }}
        onPointerDown={(e) => { if (drag.current) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, f: face, grip: (e.target as HTMLElement).className === "grip", id: e.pointerId }; }}
        onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <span>머리 끝부터 턱까지</span><i className="grip" />
      </div>
    </div>
    <div>
      <h1>{found ? "얼굴을 찾았어요" : "얼굴에 상자를 맞춰 주세요"}</h1>
      <p className="sub">{found ? "위치가 다르면 상자를 끌어 옮기고, 파란 점으로 크기를 바꾸세요." : "얼굴을 자동으로 찾지 못했어요. 상자를 끌어 머리 끝부터 턱까지 맞춰 주세요."}</p>
      <div className="row" style={{ marginBottom: 14 }}><button className="btn s" onClick={turn}>90도 돌리기</button><button className="btn s" onClick={reset}>상자 처음으로</button></div>
      <div className="card"><h2>사진 상태</h2><ul className="list chk">{rows.map(([n, t, ok]) => <li key={n} className={ok ? "" : "bad"}>{n}<b>{t}</b></li>)}</ul></div>
      <div className="row"><button className="btn w" onClick={choose}>다른 사진</button><button className="btn" onClick={next}>다음</button></div>
    </div>
  </div>;
}

const fitNote = (o: { fit: string; small: boolean }) => o.fit === "shrink" ? "사진 둘레에 여유가 적어 얼굴이 규격보다 크게 나와요. 조금 더 멀리서 찍은 사진이면 좋아요."
  : o.fit === "shift" ? "얼굴이 사진 가장자리에 가까워 한쪽으로 살짝 치우쳤어요."
  : o.small ? "원본이 작아 결과가 조금 흐릴 수 있어요." : "";

type Tab = "mood" | "my" | "fix" | "size";
const TABS: [Tab, string][] = [["mood", "분위기"], ["my", "직접 연출"], ["fix", "보정"], ["size", "규격"]];
type EditProps = { scene: Scene; look: Look; setLook(f: (l: Look) => Look): void; preset: PresetKey; setPreset(k: PresetKey): void; say(m: string): void; prev(): void; next(): void };

function Edit({ scene, look, setLook, preset, setPreset, say, prev, next }: EditProps) {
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
      if (!zoom) { const o = output(scene, look, preset, held); setOut(o.c); setNote(fitNote(o)); return; }
      const b = zoomBox(scene), k = Math.min(2, 760 / b.h), c = compose(scene, look, b, b.w * k, b.h * k, held);
      if (marks && !held) drawMarks(c, look, b.x, b.y, k);
      setOut(c);
    });
    return () => cancelAnimationFrame(id);
  }, [scene, look, preset, zoom, held, marks, brush, rev]);

  const tap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!zoom || !scene.map) return;
    const c = e.currentTarget.querySelector("canvas"); if (!c) return;
    const q = c.getBoundingClientRect(), b = zoomBox(scene), x = b.x + ((e.clientX - q.left) / q.width) * b.w, y = b.y + ((e.clientY - q.top) / q.height) * b.h;
    if (x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h) return;
    const near = scene.map.fw * 0.035;
    let i = -1, best = Infinity;
    look.spots.forEach((s, n) => { const d = Math.hypot(s.x - x, s.y - y) - s.r; if (d < near && d < best) { best = d; i = n; } });
    const spots: Spot[] = look.spots.slice();
    if (i >= 0) { const s = spots[i]; if (s.mine) spots.splice(i, 1); else spots[i] = { ...s, keep: !s.keep }; say(s.mine || !s.keep ? "되살렸어요" : "지웠어요"); }
    else { spots.push({ kind: "spot", x, y, r: scene.map.fw * 0.017, keep: false, mine: true }); say("누른 곳을 지웠어요. 다시 누르면 되살아나요"); }
    setLook((l) => ({ ...l, spots, fix: { ...l.fix, spot: 1 }, off: { ...l.off, spot: false } }));
  };
  const hold = { onPointerDown: () => setHeld(true), onPointerUp: () => setHeld(false), onPointerLeave: () => setHeld(false), onPointerCancel: () => setHeld(false), onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === " " || e.key === "Enter") setHeld(true); }, onKeyUp: () => setHeld(false) };

  if (brush) return <Brush scene={scene} color={MOODS[look.mood].c} say={say} done={() => { setRev((n) => n + 1); setBrush(false); }} />;
  return <div className={`two edit${zoom ? " fixing" : ""}`}>
    <div className="stick"><div className="stage" onClick={tap}>{out && <View2 src={out} label={zoom ? "보정 중인 얼굴. 지울 곳을 누르세요" : "꾸민 결과"} />}</div></div>
    <div>
      <div className="tabs" role="tablist">{TABS.map(([k, n]) => <button key={k} role="tab" aria-selected={k === tab} disabled={k === "my"} onClick={() => setTab(k)}>{n}{k === "my" && <small>준비 중</small>}</button>)}</div>
      {(tab === "mood" || zoom) && <Amount v={look.amt} set={(amt) => setLook((l) => ({ ...l, amt }))} />}
      {tab === "mood" && <>
        <Moods scene={scene} look={look} rev={rev} pick={(m) => setLook((l) => ({ ...l, mood: m, keepBg: false, fix: { ...l.fix, face: l.fix.face ? MOODS[m].face : 0 } }))} keep={() => setLook((l) => ({ ...l, keepBg: true }))} />
        <p className="sm">{look.keepBg ? "찍은 배경을 그대로 두고 얼굴만 정리해요." : MOODS[look.mood].tip}</p>
        {!look.keepBg && <button className="btn s" style={{ marginBottom: 14 }} onClick={() => setBrush(true)}>머리카락·어깨 경계 다듬기</button>}
      </>}
      {zoom && <>
        <div className="opts n4">{Object.entries(QUICK).map(([k, q]) => <button key={k} aria-pressed={!Object.values(look.off).some(Boolean) && JSON.stringify(q.fix) === JSON.stringify(look.fix)} onClick={() => setLook((l) => ({ ...l, fix: { ...q.fix }, off: {} }))}>{q.name}</button>)}</div>
        <p className="sm">{scene.map ? <>사진에서 <b>파란 원은 지운 곳, 자몽색 원은 남긴 곳</b>이에요. 원을 누르면 바뀌고, 다른 곳을 누르면 그 자리도 지웁니다.</> : "얼굴을 찾지 못해 잡티와 다크서클은 고칠 수 없어요. 밝기와 색은 바꿀 수 있어요."}</p>
        <div className="row" style={{ marginBottom: 12 }}><button className="btn s hold" {...hold}>누르는 동안 원본</button><button className="btn s" onClick={() => setMarks(!marks)}>{marks ? "표시 숨기기" : "표시 보이기"}</button></div>
        <div className="card"><p className="sm">아래에서 하나씩 끄거나 세기를 바꿀 수 있어요. 실제 적용은 위의 보정 정도에 맞춰져요.</p><Fixes look={look} setLook={setLook} face={!!scene.map} /></div>
      </>}
      {tab === "size" && <div className="card"><h2>사진 규격</h2><div className="opts">{(Object.keys(PRESETS) as PresetKey[]).map((k) =>
        <button key={k} aria-pressed={k === preset} onClick={() => setPreset(k)}>{PRESETS[k].name}<small>{PRESETS[k].note}</small></button>)}</div></div>}
      {note && tab === "size" && <div className="warn" role="status">{note}</div>}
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

function Moods({ scene, look, rev, pick, keep }: { scene: Scene; look: Look; rev: number; pick(m: MoodKey): void; keep(): void }) {
  const [pics, setPics] = useState<HTMLCanvasElement[]>([]);
  const { fix, off, spots, amt } = look;
  useEffect(() => {
    const id = setTimeout(() => {
      const base = { fix, off, spots, amt, keepBg: false, mood: "pure" as MoodKey };
      setPics([...(Object.keys(MOODS) as MoodKey[]).map((m) => thumb(scene, { ...base, mood: m }, 132)), thumb(scene, { ...base, keepBg: true }, 132)]);
    }, 30);
    return () => clearTimeout(id);
  }, [scene, fix, off, spots, amt, rev]);
  return <div className="opts n4 moods">
    {(Object.keys(MOODS) as MoodKey[]).map((m, i) => <button key={m} aria-pressed={!look.keepBg && look.mood === m} onClick={() => pick(m)}><i style={{ background: MOODS[m].c }}>{pics[i] && <View2 src={pics[i]} label="" />}</i>{MOODS[m].name}</button>)}
    <button aria-pressed={look.keepBg} onClick={keep}><i style={{ background: "#d8d2c8" }}>{pics[7] && <View2 src={pics[7]} label="" />}</i>원래 배경</button>
  </div>;
}

function Fixes({ look, setLook, face }: { look: Look; setLook(f: (l: Look) => Look): void; face: boolean }) {
  return <>{(Object.keys(FIXES) as FixKey[]).filter((k) => face || !["spot", "scar", "dark"].includes(k)).map((k) => {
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
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); const m = makeCanvas(scene.mask.width, scene.mask.height); m.g.drawImage(scene.mask, 0, 0); undo.current.push(m.c); if (undo.current.length > 6) undo.current.shift(); last.current = at(e); dab(last.current, last.current); }}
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

function Result({ scene, look, preset, back, fresh, say, fail }: { scene: Scene; look: Look; preset: PresetKey; back(): void; fresh(): void; say(m: string): void; fail(m: string): void }) {
  const [res] = useState(() => ({ o: output(scene, look, preset), a: output(scene, look, preset, true).c }));
  const { o, a } = res, { c: out, p } = o, note = fitNote(o);
  const [fmt, setFmt] = useState<Fmt>("image/jpeg");
  const [file, setFile] = useState<File | null>(null);
  const [share, setShare] = useState(false);
  const [kakao, setKakao] = useState("");
  useEffect(() => { if (/KAKAOTALK/i.test(navigator.userAgent)) setKakao(`kakaotalk://web/openExternal?url=${encodeURIComponent(window.location.origin)}`); }, []);
  useEffect(() => {
    let live = true;
    const d = new Date(), day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    setFile(null);
    toFile(out, fmt, `프로필_${p.file}_${day}.${fmt === "image/png" ? "png" : "jpg"}`)
      .then((f) => { if (!live) return; setFile(f); setShare(!!navigator.canShare?.({ files: [f] })); })
      .catch((e) => live && fail(e instanceof PhotoError ? e.message : "사진 파일을 만들지 못했어요."));
    return () => { live = false; };
  }, [out, fmt, p, fail]);
  const save = () => {
    if (!file) return;
    const url = URL.createObjectURL(file), l = document.createElement("a");
    l.href = url; l.download = file.name; document.body.append(l); l.click(); l.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    say("저장을 시작했어요. '다운로드' 폴더를 확인해 주세요");
  };
  const send = async () => {
    if (!file) return;
    try { await navigator.share({ files: [file] }); }
    catch (e) { if ((e as Error).name !== "AbortError") fail("공유하지 못했어요. '이 기기에 저장'을 눌러 주세요."); }
  };
  return <div className="two">
    <div className="stick"><div className="stage"><Compare a={a} b={out} /></div><p className="sm" style={{ textAlign: "center" }}>사진을 좌우로 밀어 전후를 비교하세요</p></div>
    <div>
      <div className="card"><div className="btw"><h2 style={{ margin: 0 }}>{p.name}</h2><b>{file ? `${Math.ceil(file.size / 1024)}KB` : "…"}</b></div>
        <p className="sm" style={{ margin: "4px 0 0" }}>{p.w} × {p.h} 픽셀{preset !== "sns" && ` · 인쇄하면 ${preset === "r34" ? "3 × 4" : "3.5 × 4.5"}cm`} · {look.keepBg ? "원래 배경" : MOODS[look.mood].name} · 보정 {look.amt}%</p></div>
      <div className="card"><h2>파일 종류</h2><div className="opts n2">
        <button aria-pressed={fmt === "image/jpeg"} onClick={() => setFmt("image/jpeg")}>JPG<small>대부분 이걸로 충분해요</small></button>
        <button aria-pressed={fmt === "image/png"} onClick={() => setFmt("image/png")}>PNG<small>더 크고 손실 없음</small></button></div></div>
      {note && <div className="warn">{note}</div>}
      {kakao && <div className="warn">카카오톡 안에서는 저장이 안 될 수 있어요. <a href={kakao}>다른 브라우저로 열기</a></div>}
      <div className="warn">여권·신분증 제출용으로는 쓸 수 없어요. 이력서도 보정을 받지 않는 곳이 있으니 제출처 기준을 먼저 확인하세요.</div>
      <button className="btn" onClick={save} disabled={!file}>이 기기에 저장</button>
      {share && <button className="btn s" onClick={() => void send()}>사진첩·다른 앱으로 보내기</button>}
      <div className="row" style={{ marginTop: 10 }}><button className="btn w" onClick={back}>다시 꾸미기</button><button className="btn w" onClick={fresh}>새 사진</button></div>
    </div>
  </div>;
}

function Help() {
  return <><h1>도움말</h1><div className="two">
    <div>
      <div className="card"><h2>잘 나오는 사진</h2><p>밝은 곳에서 정면을 보고, 머리 위와 어깨 옆에 여유를 두고 찍으세요. 벽과 옷 색이 다르면 배경이 더 깔끔하게 지워집니다. 짧은 쪽이 600픽셀보다 큰 사진이 좋습니다.</p></div>
      <div className="card"><h2>지금 되는 것</h2><p>배경 지우기와 분위기 배경 7종, 얼굴 화사하게, 잡티·흉터·다크서클 정리, 규격에 맞춰 저장하기가 됩니다. 직접 연출과 촬영은 준비하고 있습니다.</p></div>
      <div className="card"><h2>저장한 사진이 안 보여요</h2><p>안드로이드는 내 파일의 다운로드 폴더에, 아이폰은 파일 앱의 다운로드에 들어갑니다. 사진첩에 넣으려면 ‘사진첩·다른 앱으로 보내기’를 누르세요.</p></div>
    </div>
    <div>
      <div className="card"><h2>내 사진은 어디로 가나요</h2><p>어디로도 가지 않습니다. 얼굴 찾기, 배경 지우기, 보정을 모두 이 기기의 브라우저에서 처리하고, 창을 닫으면 사진도 사라집니다. 처음 한 번 AI 파일을 내려받을 뿐, 사진을 보내지는 않습니다.</p></div>
      <div className="card"><h2>하지 않는 것</h2><p>얼굴형, 눈 크기, 옷은 바꾸지 않습니다. 새 얼굴을 만들어 내지도 않습니다. 점은 본인의 특징이라 자동으로 지우지 않고 남겨 둡니다.</p></div>
      <div className="card"><h2>여권 사진으로 써도 되나요</h2><p>안 됩니다. 이 앱은 여권·신분증 규격을 확인해 주지 않습니다. 3.5×4.5도 연습용입니다.</p></div>
    </div>
  </div></>;
}

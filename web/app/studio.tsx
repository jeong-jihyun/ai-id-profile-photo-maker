"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { clampFace, cropBox, PRESETS, startFace, turnFace, type Box, type PresetKey } from "@/lib/crop";
import { loadPhoto, PhotoError, render, toFile, turn, type Photo } from "@/lib/photo";

type View = "home" | "check" | "edit" | "result" | "help";
const VIEWS: View[] = ["home", "check", "edit", "result", "help"];
const NEEDS_PHOTO: View[] = ["check", "edit", "result"];
const STEPS: [View, string][] = [["check", "사진 확인"], ["edit", "꾸미기"], ["result", "저장"]];
type SampleKey = "w" | "m";
/** 예시 사진은 AI로 만든 가상 인물. 얼굴 상자는 사진에 맞춰 미리 재 둔 값이다. */
const SAMPLES: Record<SampleKey, { name: string; face: Box }> = {
  w: { name: "여성", face: { x: 315, y: 235, w: 460, h: 600 } },
  m: { name: "남성", face: { x: 310, y: 225, w: 470, h: 640 } },
};
type Fmt = "image/jpeg" | "image/png";

export default function Studio() {
  const [view, setView] = useState<View>("home");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [face, setFace] = useState<Box>({ x: 0, y: 0, w: 1, h: 1 });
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

  const open = useCallback(async (file: Blob, name: string, to: View = "check", replace = false, box?: Box) => {
    const id = ++run.current;
    setError(""); setBusy("사진을 여는 중이에요");
    try {
      const p = await loadPhoto(file, name, (m) => id === run.current && setBusy(m));
      if (id !== run.current) return;
      has.current = true;
      setPhoto(p); setFace(box ?? startFace(p.w, p.h)); go(to, replace);
    } catch (e) {
      if (id !== run.current) return;
      setError(e instanceof PhotoError ? e.message : "사진을 여는 중에 문제가 생겼어요. 다른 사진으로 다시 해 주세요.");
      if (!has.current) go("home", true);
    } finally { if (id === run.current) setBusy(""); }
  }, [go]);

  const sample = useCallback(async (k: SampleKey, to: View = "check", replace = false) => {
    try {
      const res = await fetch(`/sample-${k}.jpg`);
      if (!res.ok) throw new Error(String(res.status));
      await open(await res.blob(), "예시 사진", to, replace, SAMPLES[k].face);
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
        {view === "check" && <Check photo={photo} face={face} setFace={setFace} choose={choose} next={() => go("edit")}
          turn={() => { setFace(turnFace(photo.h, face)); setPhoto(turn(photo)); }}
          reset={() => setFace(startFace(photo.w, photo.h))} />}
        {view === "edit" && <Edit photo={photo} face={face} preset={preset} setPreset={setPreset} prev={() => go("check")} next={() => go("result")} />}
        {view === "result" && <Result key={preset} photo={photo} face={face} preset={preset} back={() => go("edit")} fresh={choose} say={setMsg} fail={setError} />}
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
      <figure><img src="/sample-w-3x4.jpg" width={708} height={944} alt="예시: 이력서 3×4 규격으로 자른 모습" />규격에 맞춘 사진</figure>
    </div>
    <div>
      <h1>내 얼굴 그대로,<br />규격에 딱 맞게</h1>
      <p className="sub">셀카를 이력서와 SNS 크기로 잘라 저장하세요. 배경, 보정, 분위기 연출은 준비하고 있어요.</p>
      <button className="btn" onClick={choose}>사진 고르기</button>
      {back && <button className="btn s" onClick={back}>하던 사진 이어서 하기</button>}
      <div className="card tries"><h2>예시 사진으로 먼저 해 보기</h2><div>{(Object.keys(SAMPLES) as SampleKey[]).map((k) =>
        // eslint-disable-next-line @next/next/no-img-element
        <button key={k} onClick={() => sample(k)}><img src={`/sample-${k}-thumb.jpg`} width={168} height={224} alt="" />{SAMPLES[k].name} 예시</button>)}</div>
        <p className="sm">이 화면의 인물은 모두 AI로 만든 가상 인물이에요.</p></div>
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

function Check({ photo, face, setFace, choose, next, turn, reset }: { photo: Photo; face: Box; setFace(b: Box): void; choose(): void; next(): void; turn(): void; reset(): void }) {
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
      <h1>얼굴에 상자를 맞춰 주세요</h1>
      <p className="sub">상자를 끌어 옮기고, 오른쪽 아래 파란 점으로 크기를 바꾸세요. 머리 끝부터 턱까지 들어오면 됩니다.</p>
      <div className="row" style={{ marginBottom: 14 }}><button className="btn s" onClick={turn}>90도 돌리기</button><button className="btn s" onClick={reset}>상자 처음으로</button></div>
      <div className="card"><h2>사진 상태</h2><ul className="list chk">{rows.map(([n, t, ok]) => <li key={n} className={ok ? "" : "bad"}>{n}<b>{t}</b></li>)}</ul></div>
      <div className="row"><button className="btn w" onClick={choose}>다른 사진</button><button className="btn" onClick={next}>다음</button></div>
    </div>
  </div>;
}

function useOutput(photo: Photo, face: Box, preset: PresetKey) {
  const [out, setOut] = useState<HTMLCanvasElement | null>(null);
  const p = PRESETS[preset], { box, fit } = cropBox(photo.w, photo.h, face, p);
  const { x, y, w, h } = box;
  useEffect(() => { setOut(render(photo.canvas, { x, y, w, h }, p)); }, [photo.canvas, x, y, w, h, p]);
  const note = fit === "shrink" ? "사진 둘레에 여유가 적어 얼굴이 규격보다 크게 나와요. 조금 더 멀리서 찍은 사진이면 좋아요."
    : fit === "shift" ? "얼굴이 사진 가장자리에 가까워 한쪽으로 살짝 치우쳤어요."
    : h < p.h ? "잘라 낸 부분이 작아 결과가 조금 흐릴 수 있어요." : "";
  return { out, note, p };
}

const TABS = ["분위기", "직접 연출", "보정", "규격"];
function Edit({ photo, face, preset, setPreset, prev, next }: { photo: Photo; face: Box; preset: PresetKey; setPreset(k: PresetKey): void; prev(): void; next(): void }) {
  const { out, note } = useOutput(photo, face, preset);
  return <div className="two edit">
    <div className="stick"><div className="stage">{out && <View2 src={out} label="자른 결과" />}</div></div>
    <div>
      <div className="tabs" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={t === "규격"} disabled={t !== "규격"}>{t}{t !== "규격" && <small>준비 중</small>}</button>)}</div>
      <div className="card"><h2>사진 규격</h2><div className="opts">{(Object.keys(PRESETS) as PresetKey[]).map((k) =>
        <button key={k} aria-pressed={k === preset} onClick={() => setPreset(k)}>{PRESETS[k].name}<small>{PRESETS[k].note}</small></button>)}</div></div>
      {note && <div className="warn" role="status">{note}</div>}
      <div className="row"><button className="btn w" onClick={prev}>이전</button><button className="btn" onClick={next}>결과 보기</button></div>
    </div>
  </div>;
}

function Result({ photo, face, preset, back, fresh, say, fail }: { photo: Photo; face: Box; preset: PresetKey; back(): void; fresh(): void; say(m: string): void; fail(m: string): void }) {
  const { out, note, p } = useOutput(photo, face, preset);
  const [fmt, setFmt] = useState<Fmt>("image/jpeg");
  const [file, setFile] = useState<File | null>(null);
  const [share, setShare] = useState(false);
  const [kakao, setKakao] = useState("");
  useEffect(() => { if (/KAKAOTALK/i.test(navigator.userAgent)) setKakao(`kakaotalk://web/openExternal?url=${encodeURIComponent(window.location.origin)}`); }, []);
  useEffect(() => {
    if (!out) return;
    let on = true;
    const d = new Date(), day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    setFile(null);
    toFile(out, fmt, `프로필_${p.file}_${day}.${fmt === "image/png" ? "png" : "jpg"}`)
      .then((f) => { if (!on) return; setFile(f); setShare(!!navigator.canShare?.({ files: [f] })); })
      .catch((e) => on && fail(e instanceof PhotoError ? e.message : "사진 파일을 만들지 못했어요."));
    return () => { on = false; };
  }, [out, fmt, p, fail]);
  const save = () => {
    if (!file) return;
    const url = URL.createObjectURL(file), a = document.createElement("a");
    a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    say("저장을 시작했어요. '다운로드' 폴더를 확인해 주세요");
  };
  const send = async () => {
    if (!file) return;
    try { await navigator.share({ files: [file] }); }
    catch (e) { if ((e as Error).name !== "AbortError") fail("공유하지 못했어요. '이 기기에 저장'을 눌러 주세요."); }
  };
  return <div className="two">
    <div className="stick"><div className="stage">{out && <View2 src={out} label="저장할 사진" />}</div></div>
    <div>
      <div className="card"><div className="btw"><h2 style={{ margin: 0 }}>{p.name}</h2><b>{file ? `${Math.ceil(file.size / 1024)}KB` : "…"}</b></div>
        <p className="sm" style={{ margin: "4px 0 0" }}>{p.w} × {p.h} 픽셀{preset !== "sns" && ` · 인쇄하면 ${preset === "r34" ? "3 × 4" : "3.5 × 4.5"}cm`}</p></div>
      <div className="card"><h2>파일 종류</h2><div className="opts n2">
        <button aria-pressed={fmt === "image/jpeg"} onClick={() => setFmt("image/jpeg")}>JPG<small>대부분 이걸로 충분해요</small></button>
        <button aria-pressed={fmt === "image/png"} onClick={() => setFmt("image/png")}>PNG<small>더 크고 손실 없음</small></button></div></div>
      {note && <div className="warn">{note}</div>}
      {kakao && <div className="warn">카카오톡 안에서는 저장이 안 될 수 있어요. <a href={kakao}>다른 브라우저로 열기</a></div>}
      <div className="warn">여권·신분증 제출용으로는 쓸 수 없어요. 이력서도 제출처의 사진 기준을 먼저 확인하세요.</div>
      <button className="btn" onClick={save} disabled={!file}>이 기기에 저장</button>
      {share && <button className="btn s" onClick={() => void send()}>사진첩·다른 앱으로 보내기</button>}
      <div className="row" style={{ marginTop: 10 }}><button className="btn w" onClick={back}>다시 꾸미기</button><button className="btn w" onClick={fresh}>새 사진</button></div>
    </div>
  </div>;
}

function Help() {
  return <><h1>도움말</h1><div className="two">
    <div>
      <div className="card"><h2>잘 나오는 사진</h2><p>밝은 곳에서 정면을 보고, 머리 위와 어깨 옆에 여유를 두고 찍으세요. 짧은 쪽이 600픽셀보다 큰 사진이 좋습니다.</p></div>
      <div className="card"><h2>지금 되는 것</h2><p>사진을 불러와 이력서 3×4, 3.5×4.5(연습용), SNS 정사각형으로 잘라 저장할 수 있습니다. 배경 지우기, 보정, 분위기 연출은 준비하고 있습니다.</p></div>
      <div className="card"><h2>저장한 사진이 안 보여요</h2><p>안드로이드는 내 파일의 다운로드 폴더에, 아이폰은 파일 앱의 다운로드에 들어갑니다. 사진첩에 넣으려면 ‘사진첩·다른 앱으로 보내기’를 누르세요.</p></div>
    </div>
    <div>
      <div className="card"><h2>내 사진은 어디로 가나요</h2><p>어디로도 가지 않습니다. 자르기와 저장을 모두 이 기기의 브라우저에서 처리하고, 창을 닫으면 사진도 사라집니다.</p></div>
      <div className="card"><h2>하지 않는 것</h2><p>얼굴형, 눈 크기, 옷은 바꾸지 않습니다. 새 얼굴을 만들어 내지도 않습니다.</p></div>
      <div className="card"><h2>여권 사진으로 써도 되나요</h2><p>안 됩니다. 이 앱은 여권·신분증 규격을 확인해 주지 않습니다. 3.5×4.5도 연습용입니다.</p></div>
    </div>
  </div></>;
}

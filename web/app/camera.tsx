"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { lookBehind } from "@/lib/quality";

const HINT = "얼굴을 타원 안에 맞춰 주세요";
type Trouble = { text: string; retry: boolean } | null;

/** 안내선을 보며 앱에서 바로 찍는다. 화면에 보이는 3:4 영역만 원본 화질로 담는다 */
export default function Camera({ done, pick }: { done(b: Blob): void; pick(): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const native = useRef<HTMLInputElement>(null);
  const [front, setFront] = useState(true);
  const [on, setOn] = useState(false);
  const [trouble, setTrouble] = useState<Trouble>(null);
  const [wait, setWait] = useState(0);
  const [left, setLeft] = useState(0);
  const [dim, setDim] = useState("");
  const [again, setAgain] = useState(0);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null, live = true;
    setOn(false); setTrouble(null);
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setTrouble({ text: "이 브라우저에서는 앱 안 촬영이 안 돼요. 아래 ‘폰 카메라로 찍기’를 눌러 주세요.", retry: false }); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: front ? "user" : "environment", width: { ideal: 2560 }, height: { ideal: 1920 } } });
        const v = video.current;
        if (!live || !v) { stream.getTracks().forEach((t) => t.stop()); return; }
        v.srcObject = stream; await v.play(); if (live) setOn(true);
      } catch (e) {
        if (!live) return;
        const n = (e as Error).name;
        setTrouble(n === "NotAllowedError" ? { text: "카메라가 꺼져 있어요. 주소창 옆 표시를 눌러 카메라를 허용한 뒤 다시 시도해 주세요.", retry: true }
          : n === "NotFoundError" || n === "OverconstrainedError" ? { text: "카메라를 찾지 못했어요. 가지고 있는 사진을 골라 주세요.", retry: true }
          : n === "NotReadableError" ? { text: "다른 앱이 카메라를 쓰고 있어요. 그 앱을 닫고 다시 시도해 주세요.", retry: true }
          : { text: "카메라를 켜지 못했어요. 아래 ‘폰 카메라로 찍기’를 눌러 주세요.", retry: true });
      }
    })();
    return () => { live = false; stream?.getTracks().forEach((t) => t.stop()); };
  }, [front, again]);

  /** 화면에 보이는 가운데 3:4 영역 */
  const area = () => { const v = video.current!, W = v.videoWidth, H = v.videoHeight, w = Math.min(W, H * 0.75), h = w / 0.75; return { x: (W - w) / 2, y: (H - h) / 2, w, h }; };

  // 찍기 전에 얼굴이 어둡거나 머리 뒤가 어둡고 복잡한지 알려 준다. 찍는 것은 막지 않는다
  useEffect(() => {
    if (!on) return;
    const c = document.createElement("canvas"); c.width = 90; c.height = 120;
    const g = c.getContext("2d", { willReadFrequently: true }); let last = "", same = 0;
    const id = setInterval(() => {
      if (!g || !video.current?.videoWidth) return;
      const a = area(); g.drawImage(video.current, a.x, a.y, a.w, a.h, 0, 0, 90, 120);
      const { face, behind } = lookBehind(g.getImageData(0, 0, 90, 120).data, 90, 120, { x: 45, y: 43, rx: 18, ry: 23.5 }); // 화면의 안내 타원과 같은 자리
      const m = face < 80 ? "얼굴이 어두워요. 창문이나 불빛을 마주 보세요" : face > 225 ? "너무 밝아요. 빛을 조금 피해 주세요" : behind === "dark" ? "머리 뒤가 어두워요. 밝은 벽 앞이 좋아요" : behind === "busy" ? "머리 뒤가 복잡해요. 단순한 벽 앞이 좋아요"
        : behind === "side" ? "머리 옆에 어두운 물건이 있어요. 조금 비켜 주세요" : "";
      same = m === last ? same + 1 : 0; last = m; if (same) setDim(m); // 두 번 이어질 때만 바꿔 글이 깜빡이지 않게 한다
    }, 800);
    return () => clearInterval(id);
  }, [on]);

  const snap = useCallback(() => {
    const v = video.current; if (!v?.videoWidth) return;
    const a = area(), c = document.createElement("canvas"); c.width = Math.round(a.w); c.height = Math.round(a.h);
    c.getContext("2d")?.drawImage(v, a.x, a.y, a.w, a.h, 0, 0, c.width, c.height); // 거울처럼 뒤집지 않은 실제 모습
    setFlash(true);
    c.toBlob((b) => { setFlash(false); if (b) done(b); }, "image/jpeg", 0.95);
  }, [done]);

  useEffect(() => {
    if (!left) return;
    const id = setTimeout(() => { if (left === 1) snap(); setLeft(left - 1); }, 1000);
    return () => clearTimeout(id);
  }, [left, snap]);

  return <div className="cam">
    <div className="lens">
      <video ref={video} playsInline muted autoPlay style={front ? { transform: "scaleX(-1)" } : undefined} aria-label="카메라 화면" />
      {!trouble && <svg viewBox="0 0 900 1200" fill="none" stroke="#fff" strokeWidth="6" strokeDasharray="22 16" aria-hidden="true"><ellipse cx="450" cy="430" rx="180" ry="235" /><path d="M70 1150C95 890 250 800 345 770M830 1150C805 890 650 800 555 770" /><path d="M215 410H685" stroke="#f2b4a4" strokeWidth="5" /></svg>}
      {trouble ? <div className="no" role="alert"><p>{trouble.text}</p>{trouble.retry && <button className="btn s" onClick={() => setAgain((n) => n + 1)}>다시 시도</button>}</div>
        : <p className={on && !left && dim ? "tip" : undefined} aria-live="polite">{!on ? "카메라를 켜는 중이에요. 허용을 눌러 주세요" : left ? `${left}초 뒤에 찍어요` : dim || HINT}</p>}
      {left > 0 && <b className="count" aria-hidden="true">{left}</b>}
      {flash && <i className="flash" />}
    </div>
    <div className="shut">
      <button onClick={() => setWait(wait === 0 ? 3 : wait === 3 ? 10 : 0)} disabled={left > 0}>{wait ? `타이머 ${wait}초` : "타이머 끔"}</button>
      <button className="o" aria-label={left ? "촬영 취소" : "촬영"} disabled={!on} onClick={() => (left ? setLeft(0) : wait ? setLeft(wait) : snap())}>{left ? "취소" : ""}</button>
      <button onClick={() => setFront(!front)} disabled={left > 0}>{front ? "앞 카메라" : "뒤 카메라"}</button>
    </div>
    <input ref={native} className="file" type="file" tabIndex={-1} accept="image/*" capture="user" aria-label="폰 카메라 사진" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) done(f); }} />
    <div className="row"><button className="btn w" onClick={() => native.current?.click()}>폰 카메라로 찍기</button><button className="btn w" onClick={pick}>사진 고르기</button></div>
  </div>;
}

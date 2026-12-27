"use client";
import { useRef, useState } from "react";
import { CUTS } from "./comic-art";

const Art = ({ art, label }: { art: string; label?: string }) => <svg viewBox="0 0 340 230" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} dangerouslySetInnerHTML={{ __html: art }} />;

/** 도움말 만화. 한 장씩 넘겨 보고, 아래 작은 그림으로 바로 갈 수 있다 */
export default function Comic({ camera }: { camera(): void }) {
  const track = useRef<HTMLDivElement>(null), strip = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(0);
  const show = (i: number) => {
    setNow(i);
    const b = strip.current?.children[i] as HTMLElement | undefined;
    if (b && strip.current) strip.current.scrollTo({ left: b.offsetLeft - (strip.current.clientWidth - b.clientWidth) / 2, behavior: "smooth" });
  };
  const go = (i: number) => { const t = track.current; if (!t || i < 0 || i >= CUTS.length) return; t.scrollTo({ left: i * t.clientWidth, behavior: "smooth" }); };
  return <section className="comic" aria-label="만화로 보는 사용법">
    <div className="track" ref={track} tabIndex={0} aria-label="만화. 좌우 화살표로 넘깁니다"
      onScroll={(e) => { const i = Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)); if (i !== now) show(i); }}
      onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); go(now + (e.key === "ArrowRight" ? 1 : -1)); } }}>
      {CUTS.map((c, i) => <article key={c.title}><Art art={c.art} label={c.title} /><div><h2>{i + 1}. {c.title}</h2><p>{c.text}</p></div></article>)}
    </div>
    <div className="flip"><button onClick={() => go(now - 1)} disabled={!now}>이전 컷</button><span role="status">{now + 1} / {CUTS.length}</span>
      {now < CUTS.length - 1 ? <button onClick={() => go(now + 1)}>다음 컷</button> : <button onClick={camera}>찍으러 가기</button>}</div>
    <div className="strip" ref={strip}>{CUTS.map((c, i) => <button key={c.title} aria-current={i === now} onClick={() => go(i)}><Art art={c.art} />{c.tag}</button>)}</div>
  </section>;
}

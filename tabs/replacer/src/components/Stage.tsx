import { Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { grabFrame, type RenderResult } from "../lib/engine";
import { FPS } from "../lib/manifest";
import { windowFrames, type Project } from "../lib/project";

/** A video limited to a frame range (demo results reuse the source), looping, optionally colour-shifted. */
function WindowVideo({ src, from, to, filter, auto = true, tag, videoRef, onTime }: {
  src: string; from?: number; to?: number; filter?: string; auto?: boolean; tag?: string;
  videoRef?: React.RefObject<HTMLVideoElement | null>; onTime?: (frame: number) => void;
}) {
  const own = useRef<HTMLVideoElement>(null);
  const ref = videoRef ?? own;
  const [paused, setPaused] = useState(!auto);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (from !== undefined) v.currentTime = from / FPS;
    if (auto) v.play().catch(() => {});
  }, [src, from, auto, ref]);
  return (
    <div className="media-wrap">
      <video
        ref={ref}
        className="media"
        src={src}
        muted
        playsInline
        loop={from === undefined}
        style={{ filter }}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onClick={(e) => (e.currentTarget.paused ? e.currentTarget.play() : e.currentTarget.pause())}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          const f = Math.round(v.currentTime * FPS);
          if (to !== undefined && from !== undefined && f >= to) v.currentTime = from / FPS;
          onTime?.(f);
        }}
      />
      {tag && <span className="tag">{tag}</span>}
      {paused && (
        <div className="play-overlay" style={{ opacity: 1, pointerEvents: "none" }}>
          <span>
            <Play size={22} fill="currentColor" />
          </span>
        </div>
      )}
    </div>
  );
}

function BeforeAfter({ before, after }: { before: string; after: string }) {
  const [x, setX] = useState(50);
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.type === "pointermove" && e.buttons !== 1) return;
    const r = e.currentTarget.getBoundingClientRect();
    setX(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)));
  };
  return (
    <div className="compare" onPointerDown={move} onPointerMove={move}>
      <img src={before} alt="Original-Frame" draggable={false} />
      <img className="after" src={after} alt="Bearbeiteter Frame" draggable={false} style={{ clipPath: `inset(0 0 0 ${x}%)` }} />
      <div className="handle" style={{ left: `${x}%` }} />
      <span className="tag lbl l">Original</span>
      <span className="tag lbl r">Bearbeitet</span>
    </div>
  );
}

function Result({ r, p, label }: { r?: RenderResult; p: Project; label: string }) {
  if (!r) return <div className="placeholder">{label} noch nicht gerendert</div>;
  const demo = !!r.demoFilter;
  return <WindowVideo src={r.url} filter={r.demoFilter} from={demo ? p.windowStart : undefined} to={demo ? p.windowStart + windowFrames(p) : undefined} />;
}

export function Stage({ p, onPlayhead, seekTo }: { p: Project; onPlayhead: (f: number) => void; seekTo: number | null }) {
  const video = useRef<HTMLVideoElement>(null);
  const [still, setStill] = useState<string | null>(null);
  const wf = windowFrames(p);

  // the timeline asks to look at a frame: pause and seek the source video
  useEffect(() => {
    const v = video.current;
    if (seekTo === null || !v) return;
    v.pause();
    v.currentTime = seekTo / FPS;
  }, [seekTo]);

  // "Frame" view before an edit: the marked frame as a still
  useEffect(() => {
    if (p.view !== "frame" || p.edited) return;
    let gone = false;
    grabFrame(p.file, (p.windowStart + p.marker) / FPS).then((u) => !gone && setStill(u));
    return () => {
      gone = true;
    };
  }, [p.view, p.edited, p.file, p.windowStart, p.marker]);

  let body: React.ReactNode;
  if (p.view === "original") {
    body = <WindowVideo src={p.url} videoRef={video} auto={false} onTime={onPlayhead} tag="Original" />;
  } else if (p.view === "frame") {
    body = p.edited ? <BeforeAfter before={p.edited.originalUrl ?? still ?? ""} after={p.edited.url} /> : still ? <img className="media" src={still} alt="Markierter Frame" /> : null;
  } else if (p.view === "ripple" || p.view === "viggle") {
    const r = p.results[p.view];
    body = r ? (
      <div className="grid n2">
        <figure>
          <WindowVideo src={p.url} from={p.windowStart} to={p.windowStart + wf} />
          <figcaption>Original</figcaption>
        </figure>
        <figure>
          <Result r={r} p={p} label="" />
          <figcaption>{p.view === "ripple" ? "H3 Ripple" : "Viggle Remake"}</figcaption>
        </figure>
      </div>
    ) : (
      <div className="grid n2"><div /><div className="placeholder">Noch nicht gerendert</div></div>
    );
  } else {
    body = (
      <div className="grid n3">
        <figure>
          <WindowVideo src={p.url} from={p.windowStart} to={p.windowStart + wf} />
          <figcaption>Original</figcaption>
        </figure>
        <figure>
          <Result r={p.results.ripple} p={p} label="H3 Ripple" />
          <figcaption>H3 Ripple</figcaption>
        </figure>
        <figure>
          <Result r={p.results.viggle} p={p} label="Viggle Remake" />
          <figcaption>Viggle Remake</figcaption>
        </figure>
      </div>
    );
  }
  return <div className="stage-frame">{body}</div>;
}

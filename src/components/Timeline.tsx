import { useRef } from "react";
import { fmt, totalFrames, windowFrames, type Project } from "../lib/project";

type Props = {
  p: Project;
  playhead: number; // frame
  onChange: (patch: Partial<Pick<Project, "windowStart" | "marker">>) => void;
  onSeek: (frame: number) => void;
};

/** The clip as a film strip. The framed box is the shot window H3 generates; the dot is the frame you edit.
 * Drag the box to move the window, drag the dot to pick the frame, click elsewhere to look at a frame. */
export function Timeline({ p, playhead, onChange, onSeek }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const total = totalFrames(p);
  const wf = windowFrames(p);
  const pct = (f: number) => `${(f / total) * 100}%`;

  const frameAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.round(((clientX - r.left) / r.width) * total);
  };

  const drag = (kind: "window" | "marker") => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = frameAt(e.clientX);
    const start = { windowStart: p.windowStart, marker: p.marker };
    const move = (ev: PointerEvent) => {
      const f = frameAt(ev.clientX);
      if (kind === "window") {
        const ws = Math.max(0, Math.min(total - wf, start.windowStart + f - startX));
        onChange({ windowStart: ws });
        onSeek(ws + start.marker);
      } else {
        const m = Math.max(0, Math.min(wf - 1, f - p.windowStart));
        onChange({ marker: m });
        onSeek(p.windowStart + m);
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const strip = (
    <div className="strip">
      {p.thumbs.map((t, i) => (
        <img key={i} src={t} alt="" draggable={false} />
      ))}
    </div>
  );

  return (
    <div className="timeline-wrap">
      <div className="timeline" ref={ref} onPointerDown={(e) => onSeek(Math.max(0, Math.min(total - 1, frameAt(e.clientX))))}>
        {strip}
        <div className="shade" style={{ left: 0, width: pct(p.windowStart) }} />
        <div className="shade" style={{ left: pct(p.windowStart + wf), right: 0 }} />
        <div className="window" style={{ left: pct(p.windowStart), width: pct(wf) }} onPointerDown={drag("window")} title="Shot-Fenster verschieben" />
        <div className="playhead" style={{ left: pct(playhead) }} />
        <div className="marker" style={{ left: pct(p.windowStart + p.marker) }} title="Frame zum Bearbeiten" onPointerDown={drag("marker")} />
      </div>
      <div className="timeline-info">
        <span>
          Fenster <b>{fmt(p.windowStart)} – {fmt(p.windowStart + wf)}</b> · {wf} Frames
        </span>
        <span>
          Bearbeiteter Frame <b>{fmt(p.windowStart + p.marker)}</b> (Nr. {p.marker} im Fenster)
        </span>
        <span>{fmt(total)}</span>
      </div>
    </div>
  );
}

// CGUI.replacer: change one frame, the whole clip follows. A built-in special tab: its own timeline,
// stage and composer; the shell gives it the ComfyUI connection and a slot in the sidebar.

import { AlertCircle, Clapperboard, Film, Plus, SlidersHorizontal, Square, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Progress } from "../../../src/comfy/comfy";
import type { TabContext } from "../../../src/shell/tabContext";
import { Mark } from "../../../src/ui/Mark";
import sampleUrl from "./assets/sample.webm";
import { Composer, vigglePromptOf } from "./components/Composer";
import { Stage } from "./components/Stage";
import { TabSetup, type Settings } from "./components/TabSetup";
import { Timeline } from "./components/Timeline";
import { ComfyEngine, DemoEngine, grabFrame, type Engine, type ModelId } from "./lib/engine";
import { FPS, gridFrames } from "./lib/manifest";
import { profileKey } from "../../../src/shell/tabFormat";
import { clamp, shotKey, windowFrames, type Project, type View } from "./lib/project";

const SETTINGS_KEY = "comfgui.replacer";

function loadSettings(): Settings {
  const base: Settings = { gpu: "24gb", fastAttention: false, memoryOptimization: false, sparseAttention: false };
  try {
    // the prototype kept gpu/fastAttention together with the address under comfgui.settings
    const old = JSON.parse(localStorage.getItem("comfgui.settings") ?? "{}");
    const own = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    return { ...base, ...(old.gpu ? { gpu: old.gpu, fastAttention: !!old.fastAttention } : {}), ...own };
  } catch {
    return base;
  }
}

/** ComfyUI went away mid-render: most likely a native crash. Name the experimental speed-ups that were on. */
function connectionLostHint(s: Settings): string {
  const on = [
    s.fastAttention && "Fast INT8 attention",
    s.memoryOptimization && "H3 Memory Optimization",
    s.sparseAttention && "sparse attention",
  ].filter(Boolean);
  return on.length
    ? `ComfyUI stopped while rendering – probably a crash. Turn off ${on.join(", ")} in the tab's setup and try again; the ComfyUI log (Settings) has the details.`
    : "ComfyUI stopped while rendering – probably a crash or out of memory. The ComfyUI log (Settings) has the details.";
}

async function readVideo(file: File): Promise<{ duration: number; thumbs: string[] }> {
  const v = document.createElement("video");
  v.muted = true;
  v.src = URL.createObjectURL(file);
  await new Promise<void>((res, rej) => ((v.onloadedmetadata = () => res()), (v.onerror = () => rej(new Error("The video cannot be read")))));
  const duration = v.duration;
  URL.revokeObjectURL(v.src);
  const n = 14;
  const thumbs: string[] = [];
  for (let i = 0; i < n; i++) thumbs.push(await grabFrame(file, ((i + 0.5) / n) * duration));
  return { duration, thumbs };
}

export default function ReplacerTab({ ctx }: { ctx: TabContext }) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [projects, setProjects] = useState<Project[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [seekTo, setSeekTo] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [over, setOver] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const p = projects.find((x) => x.id === currentId) ?? null;
  const engine: Engine = useMemo(() => (ctx.comfy ? new ComfyEngine(ctx.comfy) : new DemoEngine()), [ctx.comfy]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      localStorage.setItem(profileKey(ctx.tab.manifest.id), settings.gpu); // the shell sets the tab up for this profile
      window.dispatchEvent(new Event("comfgui-profile"));
    } catch {
      /* storage blocked */
    }
  }, [settings]);

  const update = useCallback(
    (patch: Partial<Project>) => setProjects((ps) => ps.map((x) => (x.id === currentId ? clamp({ ...x, ...patch }) : x))),
    [currentId],
  );

  const open = async (file: File) => {
    if (!file.type.startsWith("video/")) return setError("Please choose a video file (mp4, mov, webm).");
    setError(null);
    setLoading(true);
    try {
      const { duration, thumbs } = await readVideo(file);
      // 124 frames (5.17 s): long enough for Viggle (≥ 90) and safe for int8 at 736p on 24 GB
      const seconds = Math.min(124 / FPS, duration);
      const proj: Project = clamp({
        id: crypto.randomUUID(),
        name: file.name.replace(/\.[^.]+$/, ""),
        file,
        url: URL.createObjectURL(file),
        duration,
        thumbs,
        windowStart: 0,
        seconds,
        megapixels: 0.25,
        marker: Math.round(gridFrames(seconds) / 3),
        instruction: "",
        seed: 123456,
        viggleSeed: Math.floor(Math.random() * 2 ** 31),
        results: {},
        choice: "both",
        viggle: { original: "", look: "", action: "" },
        shortEdge: 480,
        step: "edit",
        view: "original",
        createdAt: Date.now(),
      });
      setProjects((ps) => [proj, ...ps]);
      setCurrentId(proj.id);
      setSeekTo(proj.marker);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const openSample = async () => {
    // no fetch(): a hosted page may block fetching data: URLs
    let blob: Blob;
    if (sampleUrl.startsWith("data:")) {
      const [head, b64] = sampleUrl.split(",");
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      blob = new Blob([bytes], { type: head.slice(5).split(";")[0] });
    } else blob = await (await fetch(sampleUrl)).blob();
    open(new File([blob], "Sample – walk.webm", { type: "video/webm" }));
  };

  const shot = (x: Project) => ({ video: "", windowStart: x.windowStart, seconds: windowFrames(x) / FPS, megapixels: x.megapixels, marker: x.marker });

  const runEdit = async () => {
    if (!p) return;
    const id = p.id;
    const key = shotKey(p);
    abort.current = new AbortController();
    setError(null);
    try {
      const r = await engine.editFrame({ file: p.file, shot: shot(p), gpu: settings.gpu, instruction: p.instruction, reference: p.reference?.file, seed: p.seed }, setProgress, abort.current.signal);
      setProjects((ps) => ps.map((x) => (x.id === id ? { ...x, edited: { ...r, key }, results: {}, view: "frame" } : x)));
    } catch (e) {
      if ((e as Error).message !== "Cancelled") setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  const runRender = async () => {
    if (!p?.edited) return;
    const id = p.id;
    const key = shotKey(p);
    const models: ModelId[] = p.choice === "both" ? ["ripple", "viggle"] : [p.choice];
    abort.current = new AbortController();
    setError(null);
    try {
      for (const model of models) {
        const r = await engine.render(
          {
            model,
            file: p.file,
            shot: shot(p),
            gpu: settings.gpu,
            edited: p.edited,
            seed: p.seed,
            viggleSeed: p.viggleSeed,
            fastAttention: settings.fastAttention,
            memoryOptimization: settings.memoryOptimization,
            sparseAttention: settings.sparseAttention,
            viggle: { prompt: vigglePromptOf(p), shortEdge: p.shortEdge },
          },
          setProgress,
          abort.current.signal,
        );
        setProjects((ps) => ps.map((x) => (x.id === id ? { ...x, results: { ...x.results, [model]: { ...r, key } }, view: models.length > 1 ? "compare" : model } : x)));
      }
    } catch (e) {
      const msg = (e as Error).message;
      if (msg !== "Cancelled") setError(msg === "No connection to ComfyUI" ? connectionLostHint(settings) : msg);
    } finally {
      setProgress(null);
    }
  };

  const views: { id: View; label: string; enabled: boolean }[] = p
    ? [
        { id: "original", label: "Original", enabled: true },
        { id: "frame", label: "Frame", enabled: true },
        { id: "ripple", label: "Ripple", enabled: !!p.results.ripple },
        { id: "viggle", label: "Viggle", enabled: !!p.results.viggle },
        { id: "compare", label: "Compare", enabled: !!(p.results.ripple || p.results.viggle) },
      ]
    : [];

  const demo = engine.demo;

  return (
    <div className="tab-body">
      {ctx.active &&
        ctx.sidebar &&
        createPortal(
          <>
            <div className="side-label">Replacer</div>
            <nav className="side-nav">
              <button className={`side-item ${!p ? "on" : ""}`} onClick={() => setCurrentId(null)}>
                <Plus size={17} /> New video
              </button>
            </nav>
            <div className="side-list">
          {projects.length === 0 && <div className="side-empty">No videos yet.</div>}
          {projects.map((x) => (
            <button key={x.id} className={`side-item ${x.id === currentId ? "on" : ""}`} onClick={() => setCurrentId(x.id)}>
              <Film size={16} />
              <span className="grow">{x.name}</span>
              <span className="sub">{x.results.ripple || x.results.viggle ? "✓" : x.edited ? "1/2" : ""}</span>
            </button>
          ))}
              <button className="side-item" onClick={() => setSetupOpen(true)}>
                <SlidersHorizontal size={16} /> Models &amp; nodes
              </button>
            </div>
          </>,
          ctx.sidebar,
        )}

      <main className="workspace">
        <div className="topbar">
          <span className="title">{p ? p.name : "Change one frame – the whole video follows"}</span>
          <span className="spacer" />
          {p && (
            <div className="seg">
              {views.map((v) => (
                <button key={v.id} className={p.view === v.id ? "on" : ""} disabled={!v.enabled} onClick={() => update({ view: v.id })}>
                  {v.label}
                </button>
              ))}
            </div>
          )}
          {demo && <span className="pill demo">Demo – no GPU</span>}
        </div>

        {!p ? (
          <div className="empty">
            <div
              className={`drop ${over ? "over" : ""}`}
              onDragOver={(e) => (e.preventDefault(), setOver(true))}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                if (e.dataTransfer.files[0]) open(e.dataTransfer.files[0]);
              }}
            >
              <Mark size={40} />
              <h1>Drop a video here</h1>
              <p>Edit one frame with Qwen Image 2.1 – H3 Ripple or Viggle Remake carry the change through the whole clip.</p>
              <div className="row">
                <button className="btn primary" onClick={() => fileInput.current?.click()} disabled={loading}>
                  <Upload size={15} /> {loading ? "Loading …" : "Choose video"}
                </button>
                <button className="btn ghost" onClick={openSample} disabled={loading}>
                  <Clapperboard size={15} /> Sample video
                </button>
              </div>
              <input ref={fileInput} type="file" accept="video/*" hidden onChange={(e) => e.target.files?.[0] && open(e.target.files[0])} />
              <div className="how">
                <div>
                  <b>1 · Pick a frame</b>Move the window on the timeline, put the dot on the frame.
                </div>
                <div>
                  <b>2 · Edit the frame</b>Type an instruction, optionally add a reference image. Check it, then go on.
                </div>
                <div>
                  <b>3 · Render the video</b>Ripple, Viggle or both – and compare them side by side.
                </div>
              </div>
              {ctx.openGuide && (
                <button className="linkish" onClick={ctx.openGuide}>
                  Read the full guide
                </button>
              )}
              {error && (
                <div className="error">
                  <AlertCircle size={15} /> {error}
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="stage">
              <Stage p={p} onPlayhead={setPlayhead} seekTo={seekTo} />
              <Timeline
                p={p}
                playhead={playhead}
                onChange={(patch) => update({ ...patch, view: p.view === "frame" && !p.edited ? "frame" : p.view === "compare" || p.view === "ripple" || p.view === "viggle" ? "original" : p.view })}
                onSeek={(f) => {
                  setPlayhead(f);
                  setSeekTo(f);
                  if (p.view !== "original" && p.view !== "frame") update({ view: "original" });
                }}
              />
              <div className="stage-meta">
                {progress ? (
                  <div className="progress">
                    <span className="label">{progress.label}</span>
                    <span className="bar">
                      <i style={{ width: `${(progress.value / Math.max(1, progress.max)) * 100}%` }} />
                    </span>
                    <button className="icon-btn" onClick={() => abort.current?.abort()} title="Cancel">
                      <Square size={13} fill="currentColor" />
                    </button>
                  </div>
                ) : error ? (
                  <div className="error">
                    <AlertCircle size={15} /> {error}
                  </div>
                ) : (
                  <>
                    <b>{p.megapixels} MP</b> · {(windowFrames(p) / FPS).toFixed(2)} s at 24 fps · models: {settings.gpu === "rtx50" ? "RTX 50" : settings.gpu === "12gb" ? "12 GB" : "16–24 GB"}
                  </>
                )}
              </div>
            </div>
            <div className="composer-wrap">
              <Composer p={p} busy={!!progress} update={update} onEdit={runEdit} onRender={runRender} />
            </div>
          </>
        )}
      </main>

      {setupOpen && <TabSetup ctx={ctx} settings={settings} demo={demo} onSettings={setSettings} onClose={() => setSetupOpen(false)} />}
    </div>
  );
}

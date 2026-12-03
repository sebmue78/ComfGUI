import { AlertCircle, Clapperboard, Film, Plus, Settings as Cog, Square, Upload } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import sampleUrl from "./assets/sample.webm";
import { Composer, vigglePromptOf } from "./components/Composer";
import { Mark } from "./components/Mark";
import { Setup, type Conn, type Settings } from "./components/Setup";
import { Stage } from "./components/Stage";
import { Timeline } from "./components/Timeline";
import { Comfy, type Progress } from "./lib/comfy";
import { ComfyEngine, DemoEngine, grabFrame, type Engine, type ModelId } from "./lib/engine";
import { FPS, gridFrames } from "./lib/manifest";
import { clamp, shotKey, windowFrames, type Project, type View } from "./lib/project";

const SETTINGS_KEY = "comfgui.settings";
const FORCE_DEMO = import.meta.env.MODE === "demo";

function loadSettings(): Settings {
  const base: Settings = { url: "http://127.0.0.1:8188", gpu: "24gb", fastAttention: false, theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light" };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") };
  } catch {
    return base;
  }
}

async function readVideo(file: File): Promise<{ duration: number; thumbs: string[] }> {
  const v = document.createElement("video");
  v.muted = true;
  v.src = URL.createObjectURL(file);
  await new Promise<void>((res, rej) => ((v.onloadedmetadata = () => res()), (v.onerror = () => rej(new Error("Video lässt sich nicht lesen")))));
  const duration = v.duration;
  URL.revokeObjectURL(v.src);
  const n = 14;
  const thumbs: string[] = [];
  for (let i = 0; i < n; i++) thumbs.push(await grabFrame(file, ((i + 0.5) / n) * duration));
  return { duration, thumbs };
}

export function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [conn, setConn] = useState<Conn>({ state: FORCE_DEMO ? "off" : "checking" });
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
  const engine: Engine = useMemo(() => (conn.state === "ok" ? new ComfyEngine(new Comfy(settings.url)) : new DemoEngine()), [conn.state, settings.url]);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      localStorage.setItem("comfgui.theme", settings.theme);
    } catch {
      /* storage blocked */
    }
  }, [settings]);

  const connect = useCallback(() => {
    if (FORCE_DEMO) return;
    setConn({ state: "checking" });
    new Comfy(settings.url).ping().then((r) => setConn(r.ok ? { state: "ok", gpu: r.gpu, vramGb: r.vramGb, version: r.version } : { state: "off" }));
  }, [settings.url]);
  useEffect(connect, [connect]);

  const update = useCallback(
    (patch: Partial<Project>) => setProjects((ps) => ps.map((x) => (x.id === currentId ? clamp({ ...x, ...patch }) : x))),
    [currentId],
  );

  const open = async (file: File) => {
    if (!file.type.startsWith("video/")) return setError("Bitte eine Videodatei wählen (mp4, mov, webm).");
    setError(null);
    setLoading(true);
    try {
      const { duration, thumbs } = await readVideo(file);
      // 124 frames (5,17 s): long enough for Viggle (≥ 90) and safe for int8 at 736p on 24 GB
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
    open(new File([blob], "Beispiel – Spaziergang.webm", { type: "video/webm" }));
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
      if ((e as Error).message !== "Abgebrochen") setError((e as Error).message);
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
            viggle: { prompt: vigglePromptOf(p), shortEdge: p.shortEdge },
          },
          setProgress,
          abort.current.signal,
        );
        setProjects((ps) => ps.map((x) => (x.id === id ? { ...x, results: { ...x.results, [model]: { ...r, key } }, view: models.length > 1 ? "compare" : model } : x)));
      }
    } catch (e) {
      if ((e as Error).message !== "Abgebrochen") setError((e as Error).message);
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
        { id: "compare", label: "Vergleich", enabled: !!(p.results.ripple || p.results.viggle) },
      ]
    : [];

  const demo = engine.demo;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="side-head">
          <span className="wordmark">
            <Mark size={18} />
            ComfGUI<small>.replacer</small>
          </span>
        </div>
        <nav className="side-nav">
          <button className={`side-item ${!p ? "on" : ""}`} onClick={() => setCurrentId(null)}>
            <Plus size={17} /> Neues Video
          </button>
        </nav>
        <div className="side-label">Projekte</div>
        <div className="side-list">
          {projects.length === 0 && <div className="side-empty">Noch keine Videos.</div>}
          {projects.map((x) => (
            <button key={x.id} className={`side-item ${x.id === currentId ? "on" : ""}`} onClick={() => setCurrentId(x.id)}>
              <Film size={16} />
              <span className="grow">{x.name}</span>
              <span className="sub">{x.results.ripple || x.results.viggle ? "✓" : x.edited ? "1/2" : ""}</span>
            </button>
          ))}
        </div>
        <div className="side-foot">
          <button className="side-item" onClick={() => setSetupOpen(true)}>
            <span className={`dot ${conn.state === "ok" ? "ok" : conn.state === "off" ? "warn" : ""}`} />
            <span className="grow">{conn.state === "ok" ? "ComfyUI verbunden" : conn.state === "checking" ? "Verbinde …" : "Demo-Modus"}</span>
          </button>
          <button className="side-item" onClick={() => setSetupOpen(true)}>
            <Cog size={17} /> Einrichtung &amp; Modelle
          </button>
        </div>
      </aside>

      <main className="workspace">
        <div className="topbar">
          <span className="title">{p ? p.name : "Ein Frame ändern – das ganze Video folgt"}</span>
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
          {demo && <span className="pill demo">Demo – ohne GPU</span>}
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
              <h1>Video hierher ziehen</h1>
              <p>Einen Frame lokal mit Qwen Image 2.1 bearbeiten – H3 Ripple oder Viggle Remake übertragen die Änderung auf den ganzen Clip.</p>
              <div className="row">
                <button className="btn primary" onClick={() => fileInput.current?.click()} disabled={loading}>
                  <Upload size={15} /> {loading ? "Lade …" : "Video wählen"}
                </button>
                <button className="btn ghost" onClick={openSample} disabled={loading}>
                  <Clapperboard size={15} /> Beispielvideo
                </button>
              </div>
              <input ref={fileInput} type="file" accept="video/*" hidden onChange={(e) => e.target.files?.[0] && open(e.target.files[0])} />
              <div className="how">
                <div>
                  <b>1 · Frame wählen</b>Fenster auf der Timeline schieben, Punkt auf den Frame setzen.
                </div>
                <div>
                  <b>2 · Frame bearbeiten</b>Anweisung tippen, optional ein Referenzbild. Erst prüfen, dann weiter.
                </div>
                <div>
                  <b>3 · Video rendern</b>Ripple, Viggle oder beide – und nebeneinander vergleichen.
                </div>
              </div>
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
                    <button className="icon-btn" onClick={() => abort.current?.abort()} title="Abbrechen">
                      <Square size={13} fill="currentColor" />
                    </button>
                  </div>
                ) : error ? (
                  <div className="error">
                    <AlertCircle size={15} /> {error}
                  </div>
                ) : (
                  <>
                    <b>{p.megapixels.toString().replace(".", ",")} MP</b> · {(windowFrames(p) / FPS).toFixed(2).replace(".", ",")} s bei 24 fps · Modelle: {settings.gpu === "rtx50" ? "RTX 50" : settings.gpu === "12gb" ? "12 GB" : "16–24 GB"}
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

      {setupOpen && <Setup settings={settings} conn={conn} demo={demo} onSettings={setSettings} onReconnect={connect} onClose={() => setSetupOpen(false)} />}
    </div>
  );
}

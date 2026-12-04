// First start: choose the shared resource folder, then where ComfyUI comes from – install our own with uv,
// use one that is already on this computer, or connect to one on another machine.

import { ArrowLeft, ArrowRight, Check, Download, FolderOpen, Globe, HardDrive, Loader2, Plug, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Comfy, type SystemInfo } from "../comfy/comfy";
import { Mark } from "../ui/Mark";
import { defaultConfig, type AppConfig, type BackendConfig } from "./config";
import { host } from "./host";
import { LocalComfyPicker } from "./LocalComfyPicker";

type Step = "folder" | "kind" | "install" | "local" | "remote";
type Torch = "cuda" | "mps" | "cpu";
type InstallStep = { index: number; total: number; label: string };

export function FirstRun({ cfg, onDone }: { cfg: AppConfig; onDone: (c: Partial<AppConfig>) => void }) {
  const [step, setStep] = useState<Step>("folder");
  const [dir, setDir] = useState(cfg.resourceDir ?? "");
  const [existing, setExisting] = useState<{ comfyui: boolean; version?: string | null } | null>(null);
  const [b, setB] = useState<BackendConfig>({ ...defaultConfig().backend, ...cfg.backend });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dir) host.invoke<string>("default_resource_dir").then(setDir, () => {});
  }, [dir]);

  // what is already in the chosen folder (a second app may have installed ComfyUI there)
  useEffect(() => {
    if (!dir) return;
    host.invoke<{ comfyui: boolean; version?: string | null }>("resources_info", { dir }).then(setExisting, () => setExisting(null));
  }, [dir]);

  const next = async () => {
    setError(null);
    try {
      await host.invoke("resources_init", { dir });
      setStep("kind");
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    }
  };

  const finish = (backend: BackendConfig) => onDone({ resourceDir: dir, backend });

  return (
    <div className="firstrun">
      <div className="fr-card">
        <div className="fr-head">
          <Mark size={30} />
          <div>
            <h1>ComfGUI einrichten</h1>
            <p>Einmalig: wo die Daten liegen und welches ComfyUI die Tabs benutzen.</p>
          </div>
        </div>

        {step === "folder" && (
          <section>
            <h3>1 · Ressourcen-Ordner</h3>
            <p className="lead">
              Hier liegen ComfyUI, die Python-Umgebung, Custom Nodes, Modelle und importierte Tabs. Andere Apps können denselben Ordner benutzen. Modelle brauchen viel Platz – am
              besten ein Laufwerk mit einigen hundert GB frei.
            </p>
            <div className="conn">
              <input className="field" value={dir} onChange={(e) => setDir(e.target.value)} />
              <button className="btn ghost small" onClick={async () => setDir((await host.pickFolder("Ressourcen-Ordner wählen", dir || undefined)) ?? dir)}>
                <FolderOpen size={14} /> Wählen
              </button>
            </div>
            {existing?.comfyui && (
              <div className="status-line">
                <Check size={14} color="var(--ok)" /> In diesem Ordner ist schon ein ComfyUI installiert{existing.version ? ` (${existing.version})` : ""}. Es wird weiterverwendet.
              </div>
            )}
            <Footer error={error}>
              <span />
              <button className="btn primary" disabled={!dir} onClick={next}>
                Weiter <ArrowRight size={15} />
              </button>
            </Footer>
          </section>
        )}

        {step === "kind" && (
          <section>
            <h3>2 · ComfyUI</h3>
            <div className="choices">
              <button className="choice" onClick={() => (existing?.comfyui ? finish({ ...b, kind: "managed" }) : setStep("install"))}>
                <Download size={20} />
                <b>{existing?.comfyui ? "ComfyUI aus dem Ressourcen-Ordner" : "ComfyUI installieren"}</b>
                <span>{existing?.comfyui ? "Ist schon da – die App startet es selbst." : "Die App lädt ComfyUI, Python und PyTorch in den Ressourcen-Ordner und startet es selbst."}</span>
              </button>
              <button className="choice" onClick={() => setStep("local")}>
                <HardDrive size={20} />
                <b>Vorhandenes ComfyUI</b>
                <span>Ein ComfyUI, das schon auf diesem Rechner installiert ist. Die App startet es mit seinem eigenen Python.</span>
              </button>
              <button className="choice" onClick={() => setStep("remote")}>
                <Globe size={20} />
                <b>Anderer Rechner</b>
                <span>Ein ComfyUI im Netz, zum Beispiel ein Rechner mit großer NVIDIA-Karte. Nur die Adresse angeben.</span>
              </button>
            </div>
            <Footer>
              <button className="btn ghost" onClick={() => setStep("folder")}>
                <ArrowLeft size={15} /> Zurück
              </button>
            </Footer>
          </section>
        )}

        {step === "install" && <Install dir={dir} onBack={() => setStep("kind")} onDone={() => finish({ ...b, kind: "managed" })} />}

        {step === "local" && (
          <section>
            <h3>2 · Vorhandenes ComfyUI</h3>
            <LocalComfyPicker value={{ ...b, kind: "local" }} onChange={setB} />
            <div className="fields">
              <label>
                Port
                <input className="field" type="number" value={b.port} onChange={(e) => setB({ ...b, port: Number(e.target.value) || 8188 })} />
              </label>
              <label>
                Weitere Argumente
                <input className="field" value={b.extraArgs} onChange={(e) => setB({ ...b, extraArgs: e.target.value })} placeholder="optional" />
              </label>
            </div>
            <div className="status-line">
              Die Modelle bleiben, wo sie sind. Die App startet dieses ComfyUI mit <code>--enable-cors-header</code> auf Port {b.port}.
            </div>
            <Footer>
              <button className="btn ghost" onClick={() => setStep("kind")}>
                <ArrowLeft size={15} /> Zurück
              </button>
              <button className="btn primary" disabled={!b.comfyDir} onClick={() => finish({ ...b, kind: "local" })}>
                Fertig <Check size={15} />
              </button>
            </Footer>
          </section>
        )}

        {step === "remote" && <Remote b={b} setB={setB} onBack={() => setStep("kind")} onDone={() => finish({ ...b, kind: "remote" })} />}
      </div>
    </div>
  );
}

function Footer({ children, error }: { children: React.ReactNode; error?: string | null }) {
  return (
    <>
      {error && (
        <div className="error">
          <X size={15} /> {error}
        </div>
      )}
      <div className="fr-foot">{children}</div>
    </>
  );
}

function Remote({ b, setB, onBack, onDone }: { b: BackendConfig; setB: (b: BackendConfig) => void; onBack: () => void; onDone: () => void }) {
  const [test, setTest] = useState<SystemInfo | "busy" | null>(null);
  return (
    <section>
      <h3>2 · ComfyUI auf einem anderen Rechner</h3>
      <div className="conn">
        <input className="field" value={b.url} onChange={(e) => (setB({ ...b, url: e.target.value }), setTest(null))} placeholder="http://192.168.1.20:8188" />
        <button className="btn ghost small" disabled={test === "busy"} onClick={async () => (setTest("busy"), setTest(await new Comfy(b.url).ping()))}>
          {test === "busy" ? <Loader2 size={14} className="spin" /> : <Plug size={14} />} Testen
        </button>
      </div>
      <div className="status-line">
        {test && test !== "busy" ? (
          test.ok ? (
            <>
              <Check size={14} color="var(--ok)" /> Erreichbar · {[test.gpu, test.vramGb && `${test.vramGb} GB VRAM`, test.version && `ComfyUI ${test.version}`].filter(Boolean).join(" · ")}
            </>
          ) : (
            <>
              <X size={14} color="var(--warn)" /> Nicht erreichbar. Läuft ComfyUI dort mit <code>--listen</code>, und ist der Port in der Firewall offen?
            </>
          )
        ) : (
          <>Auf dem anderen Rechner ComfyUI mit <code>--listen</code> starten. Später lässt sich die Adresse in den Einstellungen ändern.</>
        )}
      </div>
      <Footer>
        <button className="btn ghost" onClick={onBack}>
          <ArrowLeft size={15} /> Zurück
        </button>
        <button className="btn primary" disabled={!/^https?:\/\/.+/.test(b.url)} onClick={onDone}>
          Fertig <Check size={15} />
        </button>
      </Footer>
    </section>
  );
}

function Install({ dir, onBack, onDone }: { dir: string; onBack: () => void; onDone: () => void }) {
  const [torch, setTorch] = useState<Torch>(host.platform === "macos" ? "mps" : "cuda");
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [cur, setCur] = useState<InstallStep | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const offs = [
      host.listen<string>("install-log", (l) => setLog((x) => (x.length > 1500 ? [...x.slice(-1000), l] : [...x, l]))),
      host.listen<InstallStep>("install-step", setCur),
    ];
    return () => offs.forEach((p) => p.then((off) => off()));
  }, []);
  // scrollIntoView returns a promise in newer WebView2/Chromium, which React would take for a cleanup function
  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: "end" });
  }, [log.length]);

  const run = async () => {
    setState("running");
    setError(null);
    setLog([]);
    try {
      await host.invoke("install_comfy", { resourceDir: dir, torch });
      setState("done");
    } catch (e) {
      setState("error");
      setError(String((e as Error)?.message ?? e));
    }
  };

  return (
    <section>
      <h3>2 · ComfyUI installieren</h3>
      {state === "idle" && (
        <>
          <ul className="plan">
            <li>
              <b>uv</b> – verwaltet Python und Pakete, liegt danach in <code>python/uv</code>
            </li>
            <li>
              <b>ComfyUI</b> – aktuelles Release als Git-Checkout in <code>comfyui/</code> (ohne Git: als ZIP)
            </li>
            <li>
              <b>Python 3.13</b> und <b>PyTorch</b> in <code>python/venv</code>
            </li>
          </ul>
          <div className="seg" style={{ alignSelf: "flex-start" }}>
            {(host.platform === "macos" ? (["mps", "cpu"] as Torch[]) : (["cuda", "cpu"] as Torch[])).map((t) => (
              <button key={t} className={torch === t ? "on" : ""} onClick={() => setTorch(t)}>
                {t === "cuda" ? "NVIDIA (CUDA 13.0)" : t === "mps" ? "Apple Silicon (MPS)" : "Nur CPU"}
              </button>
            ))}
          </div>
          <div className="status-line">
            {torch === "cuda" ? "Download etwa 4 GB. Braucht einen aktuellen NVIDIA-Treiber." : torch === "mps" ? "Download etwa 1 GB." : "Langsam – nur zum Ausprobieren."} Dauert je nach Leitung 5–20 Minuten.
          </div>
        </>
      )}
      {state !== "idle" && (
        <>
          <div className="progress" style={{ maxWidth: "none" }}>
            <span className="label">{state === "done" ? "Fertig" : cur ? `${cur.index}/${cur.total} · ${cur.label}` : "Starte …"}</span>
            <span className="bar">
              <i style={{ width: `${state === "done" ? 100 : cur ? ((cur.index - 1) / cur.total) * 100 : 2}%` }} />
            </span>
            {state === "running" && (
              <button className="icon-btn" title="Abbrechen" onClick={() => host.invoke("install_cancel")}>
                <X size={14} />
              </button>
            )}
          </div>
          <pre className="log">
            {log.join("\n")}
            <div ref={logEnd} />
          </pre>
        </>
      )}
      <Footer error={error}>
        <button className="btn ghost" disabled={state === "running"} onClick={onBack}>
          <ArrowLeft size={15} /> Zurück
        </button>
        {state === "done" ? (
          <button className="btn primary" onClick={onDone}>
            ComfyUI starten <ArrowRight size={15} />
          </button>
        ) : (
          <button className="btn primary" disabled={state === "running"} onClick={run}>
            {state === "running" ? <Loader2 size={15} className="spin" /> : <Download size={15} />} {state === "error" ? "Erneut versuchen" : "Installieren"}
          </button>
        )}
      </Footer>
    </section>
  );
}

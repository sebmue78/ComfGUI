// App settings: which ComfyUI to use (own, existing local, remote), start/stop and its log, the resource
// folder and the look.

import { FolderOpen, Loader2, Play, Plug, RotateCcw, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ExtLink } from "../ui/ExtLink";
import type { Backend } from "./backend";
import { BACKEND_LABEL, type AppConfig, type BackendConfig, type BackendKind } from "./config";
import { host } from "./host";
import { ComfyUpdate } from "./ComfyUpdate";
import { LocalComfyPicker } from "./LocalComfyPicker";

type Props = {
  cfg: AppConfig;
  backend: Backend;
  onChange: (patch: Partial<AppConfig>) => void;
  onRerunSetup: () => void;
  onClose: () => void;
};

export function SettingsDialog({ cfg, backend, onChange, onRerunSetup, onClose }: Props) {
  const [b, setB] = useState<BackendConfig>(cfg.backend);
  const dirty = JSON.stringify(b) !== JSON.stringify(cfg.backend);
  const kinds: BackendKind[] = host.desktop ? ["managed", "local", "remote"] : ["remote"];
  const logEnd = useRef<HTMLDivElement>(null);
  const [showLog, setShowLog] = useState(false);
  const i = backend.info;

  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: "end" });
  }, [backend.log.length, showLog]);

  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Settings">
        <div className="head">
          <h2>Settings</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <section>
          <h3>ComfyUI</h3>
          {kinds.length > 1 && (
            <div className="seg" style={{ alignSelf: "flex-start" }}>
              {kinds.map((k) => (
                <button key={k} className={b.kind === k ? "on" : ""} onClick={() => setB({ ...b, kind: k })}>
                  {k === "managed" ? "Own" : k === "local" ? "Existing" : "Remote"}
                </button>
              ))}
            </div>
          )}
          <div className="status-line">{BACKEND_LABEL[b.kind]}</div>

          {b.kind === "remote" && (
            <>
              <input className="field" value={b.url} onChange={(e) => setB({ ...b, url: e.target.value })} placeholder="http://192.168.1.20:8188" />
              <div className="status-line">
                {host.desktop ? (
                  <>Start ComfyUI on the other computer with <code>--listen</code> so it can be reached over the network.</>
                ) : (
                  <>In the browser, ComfyUI has to run with <code>--enable-cors-header</code>.</>
                )}
              </div>
            </>
          )}
          {b.kind === "managed" && (
            <div className="status-line">
              ComfyUI from <code>{cfg.resourceDir ?? "—"}</code>, models and custom nodes from the same folder.
            </div>
          )}
          {b.kind === "local" && <LocalComfyPicker value={b} onChange={setB} />}
          {b.kind !== "remote" && (
            <div className="fields">
              <label>
                Port
                <input className="field" type="number" value={b.port} onChange={(e) => setB({ ...b, port: Number(e.target.value) || 8188 })} />
              </label>
              <label>
                Extra arguments for main.py
                <input className="field" value={b.extraArgs} onChange={(e) => setB({ ...b, extraArgs: e.target.value })} placeholder="e.g. --reserve-vram 8" />
              </label>
              <label className="check wide">
                <input type="checkbox" checked={b.autostart} onChange={(e) => setB({ ...b, autostart: e.target.checked })} />
                Start ComfyUI together with the app
              </label>
            </div>
          )}

          <div className="row">
            {dirty && (
              <button className="btn primary small" onClick={() => onChange({ backend: b })}>
                Apply
              </button>
            )}
            {!dirty && backend.canManage && (backend.running || backend.state === "starting" ? (
              <button className="btn ghost small" onClick={backend.stop}>
                <Square size={13} /> Stop ComfyUI
              </button>
            ) : (
              <button className="btn ghost small" onClick={backend.start}>
                <Play size={14} /> Start ComfyUI
              </button>
            ))}
            {!dirty && (
              <button className="btn ghost small" onClick={backend.reconnect}>
                <Plug size={14} /> Reconnect
              </button>
            )}
          </div>

          <div className="status-line">
            {backend.state === "checking" || backend.state === "starting" ? <Loader2 size={14} className="spin" /> : <span className={`dot ${backend.state === "ok" ? "ok" : backend.state === "error" ? "err" : "warn"}`} />}
            <span>
              {backend.state === "ok" && (
                <>
                  Connected to {backend.url} · {[i.gpu, i.vramGb && `${i.vramGb} GB VRAM`, i.version && `ComfyUI ${i.version}`, i.torch && `PyTorch ${i.torch}`].filter(Boolean).join(" · ")}
                </>
              )}
              {backend.state === "starting" && "ComfyUI is starting – the first time this can take a while."}
              {backend.state === "checking" && "Connecting …"}
              {backend.state === "off" && `No ComfyUI reachable at ${backend.url}. Tabs that have a demo mode run in it.`}
              {backend.state === "error" && (backend.error ?? "ComfyUI is not running.")}
            </span>
          </div>

          {host.desktop && !dirty && cfg.backend.kind === "managed" && cfg.resourceDir && <ComfyUpdate resourceDir={cfg.resourceDir} backend={backend} />}

          {backend.canManage && (
            <>
              <button className="linkish" onClick={() => setShowLog(!showLog)}>
                {showLog ? "Hide log" : `Show log (${backend.log.length} lines)`}
              </button>
              {showLog && (
                <pre className="log">
                  {backend.log.join("\n") || "No output yet."}
                  <div ref={logEnd} />
                </pre>
              )}
            </>
          )}
        </section>

        {host.desktop && (
          <section>
            <h3>Resource folder</h3>
            <div className="status-line">
              <code>{cfg.resourceDir ?? "not chosen"}</code>
            </div>
            <div className="row">
              {cfg.resourceDir && (
                <button className="btn ghost small" onClick={() => host.openPath(cfg.resourceDir!)}>
                  <FolderOpen size={14} /> Open
                </button>
              )}
              <button className="btn ghost small" onClick={onRerunSetup}>
                <RotateCcw size={14} /> Run setup again
              </button>
            </div>
          </section>
        )}

        <section>
          <h3>Appearance</h3>
          <div className="seg" style={{ alignSelf: "flex-start" }}>
            {(["light", "dark"] as const).map((t) => (
              <button key={t} className={cfg.theme === t ? "on" : ""} onClick={() => onChange({ theme: t })}>
                {t === "light" ? "Light" : "Dark"}
              </button>
            ))}
          </div>
        </section>

        <p className="based">
          ComfGUI {__APP_VERSION__} · AGPL-3.0 · <ExtLink href="https://github.com/sebmue78/ComfGUI">Source code</ExtLink>. ComfyUI is a separate project (GPL-3.0); models and
          custom nodes have their own licences.
        </p>
      </div>
    </div>
  );
}

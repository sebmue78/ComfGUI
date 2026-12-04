// App settings: which ComfyUI to use (own, existing local, remote), start/stop and its log, the resource
// folder and the look.

import { FolderOpen, Loader2, Play, Plug, RotateCcw, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ExtLink } from "../ui/ExtLink";
import type { Backend } from "./backend";
import { BACKEND_LABEL, type AppConfig, type BackendConfig, type BackendKind } from "./config";
import { host } from "./host";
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
      <div className="dialog" role="dialog" aria-label="Einstellungen">
        <div className="head">
          <h2>Einstellungen</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Schließen">
            <X size={16} />
          </button>
        </div>

        <section>
          <h3>ComfyUI</h3>
          {kinds.length > 1 && (
            <div className="seg" style={{ alignSelf: "flex-start" }}>
              {kinds.map((k) => (
                <button key={k} className={b.kind === k ? "on" : ""} onClick={() => setB({ ...b, kind: k })}>
                  {k === "managed" ? "Eigenes" : k === "local" ? "Vorhandenes" : "Entfernt"}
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
                  <>Auf dem anderen Rechner ComfyUI mit <code>--listen</code> starten, damit es im Netz erreichbar ist.</>
                ) : (
                  <>Im Browser muss ComfyUI mit <code>--enable-cors-header</code> laufen.</>
                )}
              </div>
            </>
          )}
          {b.kind === "managed" && (
            <div className="status-line">
              ComfyUI aus <code>{cfg.resourceDir ?? "—"}</code>, Modelle und Custom Nodes aus demselben Ordner.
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
                Weitere Argumente für main.py
                <input className="field" value={b.extraArgs} onChange={(e) => setB({ ...b, extraArgs: e.target.value })} placeholder="z. B. --reserve-vram 8" />
              </label>
              <label className="check wide">
                <input type="checkbox" checked={b.autostart} onChange={(e) => setB({ ...b, autostart: e.target.checked })} />
                ComfyUI beim Start der App mitstarten
              </label>
            </div>
          )}

          <div className="row">
            {dirty && (
              <button className="btn primary small" onClick={() => onChange({ backend: b })}>
                Übernehmen
              </button>
            )}
            {!dirty && backend.canManage && (backend.running || backend.state === "starting" ? (
              <button className="btn ghost small" onClick={backend.stop}>
                <Square size={13} /> ComfyUI beenden
              </button>
            ) : (
              <button className="btn ghost small" onClick={backend.start}>
                <Play size={14} /> ComfyUI starten
              </button>
            ))}
            {!dirty && (
              <button className="btn ghost small" onClick={backend.reconnect}>
                <Plug size={14} /> Neu verbinden
              </button>
            )}
          </div>

          <div className="status-line">
            {backend.state === "checking" || backend.state === "starting" ? <Loader2 size={14} className="spin" /> : <span className={`dot ${backend.state === "ok" ? "ok" : backend.state === "error" ? "err" : "warn"}`} />}
            <span>
              {backend.state === "ok" && (
                <>
                  Verbunden mit {backend.url} · {[i.gpu, i.vramGb && `${i.vramGb} GB VRAM`, i.version && `ComfyUI ${i.version}`, i.torch && `PyTorch ${i.torch}`].filter(Boolean).join(" · ")}
                </>
              )}
              {backend.state === "starting" && "ComfyUI startet – beim ersten Mal kann das eine Weile dauern."}
              {backend.state === "checking" && "Verbinde …"}
              {backend.state === "off" && `Kein ComfyUI unter ${backend.url} erreichbar. Tabs laufen dann im Demo-Modus, wenn sie einen haben.`}
              {backend.state === "error" && (backend.error ?? "ComfyUI ist nicht gestartet.")}
            </span>
          </div>

          {backend.canManage && (
            <>
              <button className="linkish" onClick={() => setShowLog(!showLog)}>
                {showLog ? "Protokoll ausblenden" : `Protokoll anzeigen (${backend.log.length} Zeilen)`}
              </button>
              {showLog && (
                <pre className="log">
                  {backend.log.join("\n") || "Noch keine Ausgabe."}
                  <div ref={logEnd} />
                </pre>
              )}
            </>
          )}
        </section>

        {host.desktop && (
          <section>
            <h3>Ressourcen-Ordner</h3>
            <div className="status-line">
              <code>{cfg.resourceDir ?? "nicht gewählt"}</code>
            </div>
            <div className="row">
              {cfg.resourceDir && (
                <button className="btn ghost small" onClick={() => host.openPath(cfg.resourceDir!)}>
                  <FolderOpen size={14} /> Öffnen
                </button>
              )}
              <button className="btn ghost small" onClick={onRerunSetup}>
                <RotateCcw size={14} /> Einrichtung erneut ausführen
              </button>
            </div>
          </section>
        )}

        <section>
          <h3>Darstellung</h3>
          <div className="seg" style={{ alignSelf: "flex-start" }}>
            {(["light", "dark"] as const).map((t) => (
              <button key={t} className={cfg.theme === t ? "on" : ""} onClick={() => onChange({ theme: t })}>
                {t === "light" ? "Hell" : "Dunkel"}
              </button>
            ))}
          </div>
        </section>

        <p className="based">
          ComfGUI {__APP_VERSION__} · AGPL-3.0 · <ExtLink href="https://github.com/sebmue78/ComfGUI">Quellcode</ExtLink>. ComfyUI ist ein eigenes Projekt (GPL-3.0), Modelle und
          Custom Nodes haben eigene Lizenzen.
        </p>
      </div>
    </div>
  );
}

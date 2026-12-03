// Import a tab: pick a folder, see what it is and what it brings (node packs with their source, models,
// licences), then copy it into <resources>/tabs/<id>/. Nothing is installed into ComfyUI here.

import { AlertCircle, AlertTriangle, FolderOpen, PackagePlus, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import type { AppConfig } from "./config";
import { host } from "./host";
import { Requirements } from "./Requirements";
import type { InstalledTab } from "./tabFormat";
import { inspectFiles, inspectFolder, installTab, removeTab, type Inspected } from "./tabs";

type Props = {
  cfg: AppConfig;
  tabs: InstalledTab[];
  onClose: () => void;
  onInstalled: (id: string) => void;
  onRemoved: () => void;
};

export function ImportDialog({ cfg, tabs, onClose, onInstalled, onRemoved }: Props) {
  const [ins, setIns] = useState<Inspected | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trusted, setTrusted] = useState(false);
  const dirInput = useRef<HTMLInputElement>(null);

  const existing = ins?.manifest && tabs.find((t) => t.manifest.id === ins.manifest!.id);
  const clashesBuiltin = existing?.source === "builtin";
  const builtinUiMissing = ins?.manifest?.ui.startsWith("builtin:") && !tabs.some((t) => t.source === "builtin" && t.manifest.ui === ins.manifest!.ui);
  const hasNodes = (ins?.manifest?.nodePacks?.length ?? 0) > 0;
  const imported = tabs.filter((t) => t.source === "imported");

  const choose = async () => {
    setError(null);
    if (!host.desktop) return dirInput.current?.click();
    const dir = await host.pickFolder("Tab-Ordner wählen (mit tab.json)");
    if (!dir) return;
    setBusy(true);
    try {
      setIns(await inspectFolder(dir));
      setTrusted(false);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    if (!ins?.manifest) return;
    setBusy(true);
    setError(null);
    try {
      await installTab(ins, cfg.resourceDir);
      onInstalled(ins.manifest.id);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Tab importieren">
        <div className="head">
          <h2>Tab importieren</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Schließen">
            <X size={16} />
          </button>
        </div>

        <section>
          <p className="lead">
            Ein Tab ist ein Ordner mit <code>tab.json</code> und seinen Graphen. Er wird nach{" "}
            <code>{cfg.resourceDir ? `${cfg.resourceDir}/tabs/` : "tabs/"}</code> kopiert.
          </p>
          <div>
            <button className="btn ghost small" onClick={choose} disabled={busy}>
              <FolderOpen size={14} /> Ordner wählen …
            </button>
          </div>
          <input
            ref={dirInput}
            type="file"
            hidden
            multiple
            webkitdirectory=""
            onChange={async (e) => e.target.files?.length && (setIns(await inspectFiles(e.target.files)), setTrusted(false))}
          />
        </section>

        {ins && ins.problems.length > 0 && (
          <div className="error">
            <AlertCircle size={15} />
            <div>
              Dieser Ordner lässt sich nicht als Tab importieren:
              <ul>
                {ins.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {ins?.manifest && (
          <section>
            <div className="tab-preview">
              <b>
                {ins.manifest.name} <span className="muted">{ins.manifest.version}</span>
              </b>
              <span className="muted">
                {ins.manifest.id}
                {ins.manifest.author ? ` · ${ins.manifest.author}` : ""}
                {ins.manifest.licence ? ` · ${ins.manifest.licence}` : ""}
                {` · ${ins.manifest.ui === "simple" ? `einfacher Tab, ${ins.manifest.workflows?.length ?? 0} Workflow(s)` : "eigene Oberfläche"}`}
              </span>
              {ins.manifest.description && <span>{ins.manifest.description}</span>}
            </div>
            {existing && !clashesBuiltin && (
              <div className="status-line">
                <AlertTriangle size={14} color="var(--warn)" /> Schon installiert in Version {existing.manifest.version} – wird ersetzt.
              </div>
            )}
            {clashesBuiltin && (
              <div className="error">
                <AlertCircle size={15} /> {ins.manifest.id} ist ein eingebauter Tab und kann nicht ersetzt werden.
              </div>
            )}
            {builtinUiMissing && (
              <div className="error">
                <AlertCircle size={15} /> Der Tab verlangt die eingebaute Oberfläche „{ins.manifest.ui}“, die es in dieser Version nicht gibt.
              </div>
            )}
            <Requirements m={ins.manifest} comfy={null} />
            {hasNodes && (
              <div className="licence warn">
                <b>Custom Nodes sind ausführbarer Python-Code.</b> Dieser Tab nennt die Quellen oben. ComfGUI installiert sie hier noch nicht – prüfe die Quellen, bevor du sie
                in ComfyUI installierst.
                <label className="check" style={{ marginTop: 8 }}>
                  <input type="checkbox" checked={trusted} onChange={(e) => setTrusted(e.target.checked)} />
                  Ich habe die Quellen gesehen und vertraue diesem Tab.
                </label>
              </div>
            )}
            <div>
              <button className="btn primary small" disabled={busy || clashesBuiltin || !!builtinUiMissing || (hasNodes && !trusted)} onClick={install}>
                <PackagePlus size={14} /> {existing ? "Ersetzen" : "Importieren"}
              </button>
            </div>
          </section>
        )}

        {error && (
          <div className="error">
            <AlertCircle size={15} /> {error}
          </div>
        )}

        {imported.length > 0 && (
          <section>
            <h3>Importierte Tabs</h3>
            <div className="models">
              {imported.map((t) => (
                <div className="model" key={t.manifest.id}>
                  <span />
                  <div>
                    <div>{t.manifest.name}</div>
                    <div className="sub">
                      {t.manifest.id} · {t.manifest.version}
                    </div>
                  </div>
                  <button
                    className="icon-btn"
                    title="Entfernen"
                    onClick={async () => {
                      await removeTab(t, cfg.resourceDir).catch((e) => setError(String(e)));
                      onRemoved();
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

// The replacer's own setup: GPU profile, models, licences and node packs. The ComfyUI connection itself
// is the shell's (Einstellungen).

import { Server, X } from "lucide-react";
import type { TabContext } from "../../../../src/shell/tabContext";
import { Requirements } from "../../../../src/shell/Requirements";
import { ExtLink } from "../../../../src/ui/ExtLink";
import { GPU_PROFILES, MANIFEST, type GpuProfile } from "../lib/manifest";

export type Settings = { gpu: GpuProfile; fastAttention: boolean };

type Props = {
  ctx: TabContext;
  settings: Settings;
  demo: boolean;
  onSettings: (s: Settings) => void;
  onClose: () => void;
};

export function TabSetup({ ctx, settings, demo, onSettings, onClose }: Props) {
  const conn = ctx.backend.info;
  const suggested: GpuProfile | null = conn.gpu ? (/RTX 50/i.test(conn.gpu) ? "rtx50" : (conn.vramGb ?? 0) >= 16 ? "24gb" : "12gb") : null;

  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Einrichtung">
        <div className="head">
          <h2>Replacer · Modelle &amp; Nodes</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Schließen">
            <X size={16} />
          </button>
        </div>

        <section>
          <h3>ComfyUI</h3>
          <div className="status-line">
            <span className={`dot ${ctx.comfy ? "ok" : "warn"}`} />
            <span style={{ flex: 1 }}>
              {ctx.comfy ? (
                <>
                  Verbunden · {conn.gpu ?? "GPU"}
                  {conn.vramGb ? ` · ${conn.vramGb} GB VRAM` : ""}
                  {conn.version ? ` · ComfyUI ${conn.version}` : ""}
                </>
              ) : (
                "Kein ComfyUI erreichbar – der Tab läuft im Demo-Modus."
              )}
            </span>
            <button className="btn ghost small" onClick={ctx.openSettings}>
              <Server size={14} /> Verbindung
            </button>
          </div>
          {MANIFEST.requires?.note && <div className="status-line">{MANIFEST.requires.note}</div>}
        </section>

        <section>
          <h3>Grafikkarte</h3>
          <div className="seg" style={{ alignSelf: "flex-start" }}>
            {GPU_PROFILES.map((g) => (
              <button key={g.id} className={settings.gpu === g.id ? "on" : ""} onClick={() => onSettings({ ...settings, gpu: g.id })}>
                {g.label}
                {suggested === g.id && " ✓"}
              </button>
            ))}
          </div>
          <div className="status-line">{GPU_PROFILES.find((g) => g.id === settings.gpu)?.hint}</div>
          <label className="check">
            <input type="checkbox" checked={settings.fastAttention} onChange={(e) => onSettings({ ...settings, fastAttention: e.target.checked })} />
            Schnelle INT8-Attention für Ripple und Viggle (ComfyUI „comfy kitchen attention“, experimentell – auf der 3090 noch ungetestet)
          </label>
        </section>

        <section>
          <Requirements m={MANIFEST} comfy={ctx.comfy} info={conn} gpu={settings.gpu} setup={ctx.setup} />
        </section>

        <p className="based">
          Workflow-Idee: AmberNova Studio („Ripple vs Viggle“). Graph nach dem MIT-Beispiel von{" "}
          <ExtLink href="https://github.com/WepeNerd/ComfyUI-WepeNerd">WepeNerd</ExtLink> und den Workflows von{" "}
          <ExtLink href="https://huggingface.co/Viggle/Viggle-Remake">Viggle Remake</ExtLink>.
        </p>
      </div>
    </div>
  );
}

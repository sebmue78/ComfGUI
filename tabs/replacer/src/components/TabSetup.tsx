// The replacer's own setup: GPU profile, models, licences and node packs. The ComfyUI connection itself
// is the shell's (Settings).

import { Server, X } from "lucide-react";
import type { TabContext } from "../../../../src/shell/tabContext";
import { Requirements } from "../../../../src/shell/Requirements";
import { ExtLink } from "../../../../src/ui/ExtLink";
import { GPU_PROFILES, MANIFEST, type GpuProfile } from "../lib/manifest";

export type Settings = { gpu: GpuProfile; fastAttention: boolean; memoryOptimization: boolean; sparseAttention: boolean };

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
      <div className="dialog" role="dialog" aria-label="Setup">
        <div className="head">
          <h2>Replacer · Models &amp; nodes</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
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
                  Connected · {conn.gpu ?? "GPU"}
                  {conn.vramGb ? ` · ${conn.vramGb} GB VRAM` : ""}
                  {conn.version ? ` · ComfyUI ${conn.version}` : ""}
                </>
              ) : (
                "No ComfyUI reachable – the tab runs in demo mode."
              )}
            </span>
            <button className="btn ghost small" onClick={ctx.openSettings}>
              <Server size={14} /> Connection
            </button>
          </div>
          {MANIFEST.requires?.note && <div className="status-line">{MANIFEST.requires.note}</div>}
        </section>

        <section>
          <h3>GPU</h3>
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
            Fast INT8 attention for Ripple and Viggle (ComfyUI "comfy kitchen attention", experimental – not yet tested on a 3090)
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.memoryOptimization} onChange={(e) => onSettings({ ...settings, memoryOptimization: e.target.checked })} />
            Lower VRAM with H3 Memory Optimization (H3-Optimizations, experimental – crashed ComfyUI on a 3090 under Windows)
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.sparseAttention} onChange={(e) => onSettings({ ...settings, sparseAttention: e.target.checked })} />
            Faster rendering with sparse attention (H3-Optimizations, 15 %) – saves time, may change the result slightly
          </label>
        </section>

        <section>
          <Requirements m={MANIFEST} comfy={ctx.comfy} info={conn} gpu={settings.gpu} setup={ctx.setup} />
        </section>

        <p className="based">
          Workflow idea: AmberNova Studio ("Ripple vs Viggle"). Graphs based on the MIT example from{" "}
          <ExtLink href="https://github.com/WepeNerd/ComfyUI-WepeNerd">WepeNerd</ExtLink> and the workflows from{" "}
          <ExtLink href="https://huggingface.co/Viggle/Viggle-Remake">Viggle Remake</ExtLink>.
        </p>
      </div>
    </div>
  );
}

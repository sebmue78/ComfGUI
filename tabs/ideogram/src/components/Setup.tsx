// The Ideogram tab's own setup: model size, models, licences and the one node pack. The ComfyUI connection itself
// is the shell's (Settings).

import { Server, X } from "lucide-react";
import type { TabContext } from "../../../../src/shell/tabContext";
import { Requirements } from "../../../../src/shell/Requirements";
import { MANIFEST, PROFILES, type Profile } from "../lib/engine";

type Props = { ctx: TabContext; profile: Profile; onProfile: (p: Profile) => void; onClose: () => void };

export function Setup({ ctx, profile, onProfile, onClose }: Props) {
  const conn = ctx.backend.info;
  const suggested: Profile | null = conn.vramGb ? (conn.vramGb >= 40 ? "bf16" : "int8") : null;
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Setup">
        <div className="head">
          <h2>Ideogram · Models &amp; nodes</h2>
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
        </section>

        <section>
          <h3>Model size</h3>
          <div className="seg" style={{ alignSelf: "flex-start" }}>
            {PROFILES.map((g) => (
              <button key={g.id} className={profile === g.id ? "on" : ""} onClick={() => onProfile(g.id)}>
                {g.label}
                {suggested === g.id && " ✓"}
              </button>
            ))}
          </div>
          <div className="status-line">{PROFILES.find((g) => g.id === profile)?.hint}</div>
          <div className="status-line">
            The Ideogram files sit in a gated Hugging Face repository: accept the licence there once with your account, and start the
            app with your Hugging Face token in the environment variable HF_TOKEN – or download the two files yourself.
          </div>
        </section>

        <section>
          <Requirements m={MANIFEST} comfy={ctx.comfy} info={conn} gpu={profile} setup={ctx.setup} />
        </section>

        <p className="based">{MANIFEST.credits}</p>
      </div>
    </div>
  );
}

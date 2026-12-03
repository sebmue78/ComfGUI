// The replacer's own setup: GPU profile, models, licences and node packs. The ComfyUI connection itself
// is the shell's (Einstellungen).

import { Check, Copy, Download, Minus, Server, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { TabContext } from "../../../../src/shell/tabContext";
import { requirementsOf } from "../../../../src/shell/tabFormat";
import { ExtLink } from "../../../../src/ui/ExtLink";
import { GPU_PROFILES, LICENCES, MANIFEST, NODE_PACKS, modelsFor, type GpuProfile, type LicenceId } from "../lib/manifest";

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
  const [present, setPresent] = useState<{ missing: Set<string>; classes: string[] } | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [dl, setDl] = useState<Record<string, number>>({}); // demo download progress 0..1
  const [copied, setCopied] = useState(false);
  const models = useMemo(() => modelsFor(settings.gpu), [settings.gpu]);
  const total = models.reduce((s, m) => s + m.gb, 0);
  const licences = [...new Set(models.map((m) => m.licence))] as LicenceId[];

  // real backend: which files and node classes ComfyUI already has
  useEffect(() => {
    if (!ctx.comfy) return setPresent(null);
    ctx.comfy
      .preflight(requirementsOf(MANIFEST, settings.gpu))
      .then((r) => setPresent({ missing: new Set(r.missingModels), classes: r.missingClasses }), () => setPresent(null));
  }, [ctx.comfy, settings.gpu]);

  const suggested: GpuProfile | null = conn.gpu ? (/RTX 50/i.test(conn.gpu) ? "rtx50" : (conn.vramGb ?? 0) >= 16 ? "24gb" : "12gb") : null;

  const fakeDownload = () => {
    for (const m of models) {
      let v = 0;
      const step = 0.02 + Math.random() * 0.05;
      const t = setInterval(() => {
        v = Math.min(1, v + step * (1 / Math.sqrt(m.gb + 1)) * 3);
        setDl((d) => ({ ...d, [m.file]: v }));
        if (v >= 1) clearInterval(t);
      }, 120);
    }
  };

  const commands = [
    'pip install -U "huggingface_hub>=1.0"',
    ...models.map((m) => {
      const [, repo, path] = m.url.match(/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/main\/(.+)$/) ?? [];
      return `hf download ${repo} ${path} --local-dir hf_tmp && mv hf_tmp/${path} ComfyUI/models/${m.folder}/`;
    }),
  ].join("\n");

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
          <h3>Modelle</h3>
          <div className="models">
            {models.map((m) => {
              const p = dl[m.file];
              const have = present ? !present.missing.has(m.file) : demo ? p === 1 : undefined;
              return (
                <div className="model" key={m.file}>
                  {have === undefined ? <Minus size={14} color="var(--text-3)" /> : have ? <Check size={14} color="var(--ok)" /> : <Download size={14} color="var(--text-3)" />}
                  <div>
                    <div>{m.label}</div>
                    <div className="name">
                      {m.folder}/{m.file}
                    </div>
                    <div className="sub">für {m.usedBy.map((u) => (u === "qwen" ? "Frame-Bearbeitung" : u === "ripple" ? "Ripple" : "Viggle")).join(" + ")}</div>
                  </div>
                  <span className="gb">{m.gb.toFixed(1).replace(".", ",")} GB</span>
                  {p !== undefined && p < 1 && (
                    <div className="bar">
                      <i style={{ width: `${p * 100}%` }} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="total">
            <span>{models.length} Dateien</span>
            <span>zusammen {total.toFixed(1).replace(".", ",")} GB</span>
          </div>
        </section>

        <section>
          <h3>Lizenzen</h3>
          {licences.map((l) => (
            <div className="licence" key={l}>
              <b>{LICENCES[l].name}.</b> {LICENCES[l].note}{" "}
              <ExtLink href={LICENCES[l].url}>Bedingungen lesen</ExtLink>
            </div>
          ))}
          <label className="check">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            Ich habe die Lizenzbedingungen gelesen und bin für die Nutzung selbst verantwortlich.
          </label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn primary small" disabled={!accepted || !demo} onClick={fakeDownload} title={demo ? "" : "Den Download übernimmt später die Desktop-App"}>
              <Download size={14} /> Alle herunterladen{demo ? " (Demo)" : ""}
            </button>
            <button
              className="btn ghost small"
              disabled={!accepted}
              onClick={() => navigator.clipboard.writeText(commands).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1600)))}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />} Download-Befehle kopieren
            </button>
          </div>
        </section>

        <section>
          <h3>Custom Nodes</h3>
          <div className="models">
            {NODE_PACKS.filter((n) => !n.gpu || n.gpu.includes(settings.gpu)).map((n) => {
              const missing = present ? n.classes.some((c) => present.classes.includes(c)) : undefined;
              return (
                <div className="model" key={n.name}>
                  {missing === undefined ? <Minus size={14} color="var(--text-3)" /> : missing ? <X size={14} color="var(--warn)" /> : <Check size={14} color="var(--ok)" />}
                  <div>
                    <div>{n.name}</div>
                    <div className="sub">
                      {n.licence} · Mindestversion {n.minVersion ?? "noch offen"} ·{" "}
                      <ExtLink href={n.source}>Quelle</ExtLink>
                      {"note" in n && n.note ? ` · ${n.note}` : ""}
                    </div>
                  </div>
                  <span className="gb">{n.classes.length} Nodes</span>
                </div>
              );
            })}
          </div>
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

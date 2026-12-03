// A simple tab: one or more ComfyUI graphs from the tab folder, with the inputs that tab.json marks as
// visible turned into a form. Everything else in the graph stays as the author saved it.

import { AlertCircle, Dices, ImagePlus, Info, Play, Square, X } from "lucide-react";
import { useRef, useState } from "react";
import type { Graph, Progress } from "../comfy/comfy";
import { Requirements, useRequirementCheck } from "./Requirements";
import type { TabContext } from "./tabContext";
import type { TabInput } from "./tabFormat";
import { readTabFile } from "./tabs";

type Value = string | number | boolean | File | undefined;
type Result = { url: string; kind: "image" | "video" | "audio" | "file"; name: string };

const kindOf = (name: string): Result["kind"] =>
  /\.(png|jpe?g|webp|gif)$/i.test(name) ? "image" : /\.(mp4|webm|mov)$/i.test(name) ? "video" : /\.(wav|mp3|flac|ogg)$/i.test(name) ? "audio" : "file";

const initial = (i: TabInput): Value => (i.kind === "seed" ? Number(i.default ?? Math.floor(Math.random() * 2 ** 31)) : i.default);

export function SimpleTab({ ctx }: { ctx: TabContext }) {
  const m = ctx.tab.manifest;
  const workflows = m.workflows ?? [];
  const [wi, setWi] = useState(0);
  const wf = workflows[wi];
  const [values, setValues] = useState<Record<string, Value>>(() => Object.fromEntries((wf?.inputs ?? []).map((i) => [i.id, initial(i)])));
  const [progress, setProgress] = useState<Progress | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const check = useRequirementCheck(m, ctx.comfy);
  const missing = check ? check.missingClasses.size + check.missingModels.size : 0;

  const pickWorkflow = (i: number) => {
    setWi(i);
    setValues(Object.fromEntries((workflows[i]?.inputs ?? []).map((x) => [x.id, initial(x)])));
  };
  const set = (id: string, v: Value) => setValues((s) => ({ ...s, [id]: v }));

  const run = async () => {
    if (!ctx.comfy || !wf) return;
    setError(null);
    abort.current = new AbortController();
    try {
      const graph = JSON.parse(await readTabFile(ctx.tab, wf.graph)) as Graph;
      for (const i of wf.inputs) {
        const node = graph[i.node];
        if (!node) throw new Error(`Der Graph hat keinen Node ${i.node} (Eingabe „${i.label}“).`);
        let v = values[i.id];
        if (i.kind === "image") {
          if (!(v instanceof File)) {
            if (node.inputs[i.field] !== undefined) continue; // keep the graph's own image
            throw new Error(`Bitte ein Bild für „${i.label}“ wählen.`);
          }
          v = await ctx.comfy.upload(v, `comfgui_${Date.now()}_${v.name.replace(/[^\w.-]/g, "_")}`);
        }
        if (i.kind === "number" || i.kind === "seed") v = Number(v);
        if (v !== undefined) node.inputs[i.field] = v;
      }
      const files = await ctx.comfy.run(graph, wf.label || m.name, setProgress, abort.current.signal);
      const out = await Promise.all(files.filter((f) => f.type === "output").map(async (f) => ({ url: await ctx.comfy!.mediaUrl(f), kind: kindOf(f.filename), name: f.filename })));
      setResults(out);
      if (!out.length) setError("Der Workflow ist durchgelaufen, hat aber nichts gespeichert (fehlt ein Save-Node?).");
      // a fresh seed for the next run, like ComfyUI's "randomize"
      for (const i of wf.inputs) if (i.kind === "seed" && i.default === undefined) set(i.id, Math.floor(Math.random() * 2 ** 31));
    } catch (e) {
      if ((e as Error).message !== "Abgebrochen") setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="tab-body">
      <div className="topbar">
        <span className="title">{m.name}</span>
        {workflows.length > 1 && (
          <div className="seg">
            {workflows.map((w, i) => (
              <button key={w.id} className={i === wi ? "on" : ""} onClick={() => pickWorkflow(i)}>
                {w.label}
              </button>
            ))}
          </div>
        )}
        <span className="spacer" />
        {!ctx.comfy && <span className="pill demo">Nicht verbunden</span>}
        {ctx.comfy && missing > 0 && <span className="pill warn">{missing} fehlt</span>}
        <button className="icon-btn" title="Was der Tab braucht" onClick={() => setInfoOpen(true)}>
          <Info size={16} />
        </button>
      </div>

      <div className="stage">
        <div className="stage-frame">
          {results.length === 0 ? (
            <div className="hint-card">
              <b>{m.name}</b>
              <span>{m.description ?? "Eingaben ausfüllen und ausführen."}</span>
            </div>
          ) : (
            <div className={`grid n${Math.min(3, results.length)}`}>
              {results.map((r) => (
                <figure key={r.url}>
                  {r.kind === "image" ? (
                    <img className="media" src={r.url} alt={r.name} />
                  ) : r.kind === "video" ? (
                    <video className="media" src={r.url} controls loop autoPlay muted />
                  ) : r.kind === "audio" ? (
                    <audio src={r.url} controls />
                  ) : (
                    <div className="placeholder">{r.name}</div>
                  )}
                  <figcaption>{r.name}</figcaption>
                </figure>
              ))}
            </div>
          )}
        </div>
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
          ) : (
            error && (
              <div className="error">
                <AlertCircle size={15} /> {error}
              </div>
            )
          )}
        </div>
      </div>

      <div className="composer-wrap">
        <div className="composer">
          <div className="fields">
            {(wf?.inputs ?? []).map((i) => (
              <Field key={i.id} input={i} value={values[i.id]} onChange={(v) => set(i.id, v)} />
            ))}
          </div>
          <div className="composer-row">
            <span className="hint">{ctx.comfy ? (missing ? "In ComfyUI fehlt noch etwas – siehe Info." : "") : "Verbindung zu ComfyUI in den Einstellungen herstellen."}</span>
            <span className="spacer" />
            <button className="btn primary" disabled={!ctx.comfy || !!progress} onClick={run}>
              <Play size={15} /> Ausführen
            </button>
          </div>
        </div>
      </div>

      {infoOpen && (
        <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && setInfoOpen(false)}>
          <div className="dialog" role="dialog" aria-label={m.name}>
            <div className="head">
              <h2>
                {m.name} <small className="muted">{m.version}</small>
              </h2>
              <button className="icon-btn" onClick={() => setInfoOpen(false)} aria-label="Schließen">
                <X size={16} />
              </button>
            </div>
            {m.description && <p className="lead">{m.description}</p>}
            <Requirements m={m} comfy={ctx.comfy} info={ctx.backend.info} setup={ctx.setup} />
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ input: i, value, onChange }: { input: TabInput; value: Value; onChange: (v: Value) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const wide = i.kind === "textarea" || i.kind === "image";
  return (
    <label className={wide ? "wide" : ""} title={i.hint}>
      {i.label}
      {i.kind === "textarea" ? (
        <textarea className="field plain" rows={3} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />
      ) : i.kind === "select" ? (
        <select className="field" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
          {(i.options ?? []).map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      ) : i.kind === "toggle" ? (
        <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
      ) : i.kind === "image" ? (
        <span className="row">
          <button type="button" className="chip" onClick={() => file.current?.click()}>
            {value instanceof File ? (
              <>
                <img src={URL.createObjectURL(value)} alt="" /> {value.name}
              </>
            ) : (
              <>
                <ImagePlus size={14} /> Bild wählen
              </>
            )}
          </button>
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && onChange(e.target.files[0])} />
        </span>
      ) : i.kind === "seed" ? (
        <span className="row">
          <input className="field" type="number" value={Number(value ?? 0)} onChange={(e) => onChange(Number(e.target.value))} />
          <button type="button" className="icon-btn" title="Neuer Seed" onClick={() => onChange(Math.floor(Math.random() * 2 ** 31))}>
            <Dices size={15} />
          </button>
        </span>
      ) : i.kind === "number" ? (
        <input className="field" type="number" min={i.min} max={i.max} step={i.step} value={Number(value ?? 0)} onChange={(e) => onChange(Number(e.target.value))} />
      ) : (
        <input className="field" type="text" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

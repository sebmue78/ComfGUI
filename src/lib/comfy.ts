// A small client for ComfyUI's HTTP and WebSocket API: upload, queue, progress, results, preflight.
// In the browser ComfyUI must run with --enable-cors-header; inside the desktop app (later) it is the
// app's own ComfyUI on localhost.

import type { Graph } from "./graphs";
import { CORE_CLASSES, NODE_PACKS, modelsFor, type GpuProfile, type Names } from "./manifest";

export type Progress = { label: string; value: number; max: number };
export type OutputFile = { filename: string; subfolder: string; type: string };

export class Comfy {
  readonly clientId = crypto.randomUUID();
  constructor(public base: string) {
    this.base = base.replace(/\/+$/, "");
  }

  async ping(): Promise<{ ok: boolean; gpu?: string; vramGb?: number; version?: string }> {
    try {
      const r = await fetch(`${this.base}/system_stats`, { signal: AbortSignal.timeout(2500) });
      if (!r.ok) return { ok: false };
      const s = await r.json();
      const dev = s.devices?.[0];
      return { ok: true, gpu: dev?.name, vramGb: dev ? Math.round(dev.vram_total / 1e9) : undefined, version: s.system?.comfyui_version };
    } catch {
      return { ok: false };
    }
  }

  /** Which node classes and model files are missing for this GPU profile. */
  async preflight(gpu: GpuProfile): Promise<{ missingClasses: string[]; missingModels: string[]; names: Names }> {
    const info = await (await fetch(`${this.base}/object_info`)).json();
    const needed = [...CORE_CLASSES, ...NODE_PACKS.filter((p) => !p.gpu || p.gpu.includes(gpu)).flatMap((p) => p.classes)];
    const missingClasses = needed.filter((c) => !info[c]);
    const folders = new Map<string, Map<string, string>>();
    const missingModels: string[] = [];
    const names: Names = {};
    for (const m of modelsFor(gpu)) {
      if (!folders.has(m.folder)) {
        const list: string[] = await fetch(`${this.base}/models/${m.folder}`).then((r) => (r.ok ? r.json() : []), () => []);
        // ComfyUI lists sub-folder files as "sub/name" (or "sub\\name"): match the base name, keep the full one
        folders.set(m.folder, new Map(list.map((f) => [f.split(/[\\/]/).pop()!, f])));
      }
      const found = folders.get(m.folder)!.get(m.file);
      if (found) names[m.file] = found;
      else missingModels.push(m.file);
    }
    return { missingClasses, missingModels, names };
  }

  async upload(file: Blob, name: string): Promise<string> {
    const form = new FormData();
    form.append("image", file, name);
    form.append("overwrite", "true");
    const r = await fetch(`${this.base}/upload/image`, { method: "POST", body: form });
    if (!r.ok) throw new Error(`Upload fehlgeschlagen (${r.status})`);
    const j = await r.json();
    return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
  }

  viewUrl(f: OutputFile): string {
    const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder, type: f.type });
    return `${this.base}/view?${q}`;
  }

  /** An output of one run, uploaded again as an input (the edited frame for the video step). */
  async reuse(f: OutputFile, name: string): Promise<string> {
    const blob = await (await fetch(this.viewUrl(f))).blob();
    return this.upload(blob, name);
  }

  /** Queue a graph and resolve with its output files once it has run. */
  run(graph: Graph, label: string, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<OutputFile[]> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${this.base.replace(/^http/, "ws")}/ws?clientId=${this.clientId}`);
      let promptId: string | null = null;
      const nodes = Object.keys(graph).length;
      let done = 0;
      const fail = (e: unknown) => {
        ws.close();
        reject(e instanceof Error ? e : new Error(String(e)));
      };
      signal?.addEventListener("abort", () => {
        fetch(`${this.base}/interrupt`, { method: "POST" }).catch(() => {});
        fail(new Error("Abgebrochen"));
      });
      ws.onerror = () => fail(new Error("Keine Verbindung zu ComfyUI"));
      ws.onmessage = async (ev) => {
        if (typeof ev.data !== "string") return; // binary preview frames
        const msg = JSON.parse(ev.data);
        const d = msg.data ?? {};
        if (!promptId || d.prompt_id !== promptId) return;
        if (msg.type === "progress") onProgress({ label, value: d.value, max: d.max });
        else if (msg.type === "executing" && d.node) onProgress({ label: `${label} · Schritt ${++done}/${nodes}`, value: done, max: nodes });
        else if (msg.type === "execution_error") fail(new Error(d.exception_message ?? "ComfyUI meldet einen Fehler"));
        else if (msg.type === "execution_success" || (msg.type === "executing" && d.node === null)) {
          ws.close();
          try {
            const h = await (await fetch(`${this.base}/history/${promptId}`)).json();
            resolve(collectOutputs(h[promptId]?.outputs ?? {}));
          } catch (e) {
            reject(e);
          }
        }
      };
      ws.onopen = async () => {
        try {
          const r = await fetch(`${this.base}/prompt`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prompt: graph, client_id: this.clientId }),
          });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error?.message ?? `ComfyUI lehnt den Workflow ab (${r.status})`);
          promptId = j.prompt_id;
          onProgress({ label, value: 0, max: 1 });
        } catch (e) {
          fail(e);
        }
      };
    });
  }
}

/** Every file in a history entry, whatever key the node used (images, gifs, videos, animated…). */
function collectOutputs(outputs: Record<string, Record<string, unknown>>): OutputFile[] {
  const files: OutputFile[] = [];
  for (const out of Object.values(outputs))
    for (const v of Object.values(out))
      if (Array.isArray(v)) for (const f of v) if (f && typeof f === "object" && "filename" in f) files.push(f as OutputFile);
  return files;
}

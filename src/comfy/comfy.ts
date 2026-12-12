// A small client for ComfyUI's HTTP and WebSocket API: upload, queue, progress, results, preflight.
// It knows nothing about tabs. How requests travel is up to the host: in the browser plain fetch and
// WebSocket (ComfyUI needs --enable-cors-header), in the desktop app through Rust, which needs no CORS
// and also reaches a plain-http ComfyUI on another machine from the macOS webview.

import { host } from "../shell/host";

export type Progress = { label: string; value: number; max: number };
export type OutputFile = { filename: string; subfolder: string; type: string };
export type Graph = Record<string, { class_type: string; inputs: Record<string, unknown>; _meta?: { title: string } }>;
export type SystemInfo = { ok: boolean; gpu?: string; vramGb?: number; version?: string; os?: string; python?: string; torch?: string };

/** File name → the name ComfyUI lists it under (e.g. "minimax\\pika_….safetensors" in a sub-folder). */
export type Names = Record<string, string>;
export type Preflight = { missingClasses: string[]; missingModels: string[]; names: Names };

export class Comfy {
  readonly clientId = crypto.randomUUID();
  readonly base: string;
  constructor(base: string) {
    this.base = base.replace(/\/+$/, "");
  }

  private fetch(path: string, init?: RequestInit & { timeoutMs?: number }) {
    return host.fetch(`${this.base}${path}`, init);
  }

  async ping(): Promise<SystemInfo> {
    try {
      const r = await this.fetch("/system_stats", { timeoutMs: 2500 });
      if (!r.ok) return { ok: false };
      const s = await r.json();
      const dev = s.devices?.[0];
      return {
        ok: true,
        gpu: dev?.name,
        vramGb: dev ? Math.round(dev.vram_total / 1e9) : undefined,
        version: s.system?.comfyui_version,
        os: s.system?.os,
        python: s.system?.python_version?.split(" ")[0],
        torch: s.system?.pytorch_version,
      };
    } catch {
      return { ok: false };
    }
  }

  /** Which node classes and model files ComfyUI does not have. */
  async preflight(need: { classes: string[]; models: { folder: string; file: string }[] }): Promise<Preflight> {
    const info = await (await this.fetch("/object_info")).json();
    const missingClasses = [...new Set(need.classes)].filter((c) => !info[c]);
    const folders = new Map<string, Map<string, string>>();
    const missingModels: string[] = [];
    const names: Names = {};
    for (const m of need.models) {
      if (!folders.has(m.folder)) {
        const list: string[] = await this.fetch(`/models/${m.folder}`).then((r) => (r.ok ? r.json() : []), () => []);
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
    const r = await this.fetch("/upload/image", { method: "POST", body: form });
    if (!r.ok) throw new Error(`Upload failed (${r.status})`);
    const j = await r.json();
    return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
  }

  viewPath(f: OutputFile): string {
    return `/view?${new URLSearchParams({ filename: f.filename, subfolder: f.subfolder, type: f.type })}`;
  }

  /** A URL the page can show in <img>/<video>: direct in the browser, a local blob in the desktop app. */
  async mediaUrl(f: OutputFile): Promise<string> {
    if (!host.desktop) return `${this.base}${this.viewPath(f)}`;
    return URL.createObjectURL(await (await this.fetch(this.viewPath(f))).blob());
  }

  /** An output of one run, uploaded again as an input (the edited frame for the video step). */
  async reuse(f: OutputFile, name: string): Promise<string> {
    const blob = await (await this.fetch(this.viewPath(f))).blob();
    return this.upload(blob, name);
  }

  /** Queue a graph and resolve with its output files once it has run. */
  async run(graph: Graph, label: string, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<OutputFile[]> {
    return collectOutputs(await this.execute(graph, label, onProgress, signal));
  }

  /** Like run, plus the text that nodes such as PreviewAny show, by node id. */
  async runWithText(graph: Graph, label: string, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<{ files: OutputFile[]; texts: Record<string, string> }> {
    const outputs = await this.execute(graph, label, onProgress, signal);
    const texts: Record<string, string> = {};
    for (const [id, out] of Object.entries(outputs)) if (Array.isArray(out.text)) texts[id] = out.text.join("\n");
    return { files: collectOutputs(outputs), texts };
  }

  private async execute(graph: Graph, label: string, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<Outputs> {
    let promptId: string | null = null;
    const nodes = Object.keys(graph).length;
    let done = 0;
    let settle!: { resolve: (o: Outputs) => void; reject: (e: Error) => void };
    const result = new Promise<Outputs>((resolve, reject) => (settle = { resolve, reject }));

    const early: string[] = []; // messages that arrive before /prompt has answered with the id
    const handle = async (text: string) => {
        if (!promptId) return void early.push(text);
        const msg = JSON.parse(text);
        const d = msg.data ?? {};
        if (d.prompt_id !== promptId) return;
        if (msg.type === "progress") onProgress({ label, value: d.value, max: d.max });
        else if (msg.type === "executing" && d.node) onProgress({ label: `${label} · step ${++done}/${nodes}`, value: done, max: nodes });
        else if (msg.type === "execution_error") settle.reject(new Error(d.exception_message ?? "ComfyUI reports an error"));
        else if (msg.type === "execution_success" || (msg.type === "executing" && d.node === null)) {
          try {
            const h = await (await this.fetch(`/history/${promptId}`)).json();
            settle.resolve(h[promptId]?.outputs ?? {});
          } catch (e) {
            settle.reject(e as Error);
          }
        }
    };
    const ws = await host.socket(`${this.base.replace(/^http/, "ws")}/ws?clientId=${this.clientId}`, {
      onError: () => settle.reject(new Error("No connection to ComfyUI")),
      onText: handle,
    });
    signal?.addEventListener("abort", () => {
      this.fetch("/interrupt", { method: "POST" }).catch(() => {});
      settle.reject(new Error("Cancelled"));
    });
    try {
      const r = await this.fetch("/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: graph, client_id: this.clientId }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(describeRejection(j, `ComfyUI rejected the workflow (${r.status})`));
      // ComfyUI runs the outputs that passed validation and only lists the others here: that is not a success
      if (j.node_errors && Object.keys(j.node_errors).length) {
        this.fetch("/queue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ delete: [j.prompt_id] }) }).catch(() => {});
        this.fetch("/interrupt", { method: "POST" }).catch(() => {});
        throw new Error(describeRejection(j, "ComfyUI could not run part of the workflow"));
      }
      promptId = j.prompt_id;
      onProgress({ label, value: 0, max: 1 });
      for (const t of early.splice(0)) await handle(t);
      return await result;
    } finally {
      ws.close();
    }
  }
}

type NodeErrors = Record<string, { class_type?: string; errors?: { message?: string; details?: string }[] }>;

/** ComfyUI's validation answer as one readable line: "UNETLoader: Value not in list: unet_name: 'x' not in [...]". */
export function describeRejection(j: { error?: { message?: string }; node_errors?: NodeErrors }, fallback: string): string {
  const parts: string[] = [];
  for (const n of Object.values(j.node_errors ?? {}))
    for (const e of n.errors ?? []) {
      const d = (e.details ?? "").replace(/ not in \[.*$/s, " is not there");
      const line = `${n.class_type ?? "Node"}: ${e.message ?? "error"}${d ? ` (${d})` : ""}`;
      if (!parts.includes(line)) parts.push(line);
    }
  const head = j.error?.message ?? fallback;
  return parts.length ? `${head} – ${parts.slice(0, 4).join("; ")}${parts.length > 4 ? " …" : ""}` : head;
}

type Outputs = Record<string, Record<string, unknown>>;

/** Every file in a history entry, whatever key the node used (images, gifs, videos, animated…). */
function collectOutputs(outputs: Outputs): OutputFile[] {
  const files: OutputFile[] = [];
  for (const out of Object.values(outputs))
    for (const v of Object.values(out))
      if (Array.isArray(v)) for (const f of v) if (f && typeof f === "object" && "filename" in f) files.push(f as OutputFile);
  return files;
}

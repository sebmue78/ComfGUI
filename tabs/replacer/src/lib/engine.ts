// What the UI calls. Two implementations: the real one runs the graphs on ComfyUI; the demo one fakes
// the GPU work in the browser so the app can be clicked through without a backend.

import type { Comfy, Progress } from "../../../../src/comfy/comfy";
import { requirementsOf } from "../../../../src/shell/tabFormat";
import { editFrameGraph, rippleGraph, viggleGraph, type Shot } from "./graphs";
import { MANIFEST, modelsFor, type GpuProfile, type Names } from "./manifest";

export type ModelId = "ripple" | "viggle";

export type EditInput = { file: File; shot: Shot; gpu: GpuProfile; instruction: string; reference?: File; seed: number };
export type EditResult = { url: string; originalUrl?: string; handle?: unknown };
export type RenderInput = {
  model: ModelId;
  file: File;
  shot: Shot;
  gpu: GpuProfile;
  edited: EditResult;
  seed: number;
  viggleSeed: number;
  fastAttention: boolean;
  memoryOptimization: boolean;
  sparseAttention: boolean;
  viggle?: { prompt: string; shortEdge: 480 | 736 };
};
export type RenderResult = { url: string; compareUrl?: string; demoFilter?: string };

export interface Engine {
  readonly demo: boolean;
  editFrame(i: EditInput, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<EditResult>;
  render(i: RenderInput, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<RenderResult>;
}

export class ComfyEngine implements Engine {
  readonly demo = false;
  private uploaded = new WeakMap<File, string>();
  private checked = new Map<GpuProfile, Names>();
  constructor(private comfy: Comfy) {}

  /** Before a step: stop early with a clear message if nodes or the step's models are missing; learn sub-folder names.
   *  A profile that passed once is not asked again, unless the step needs a model that was missing then. */
  private async names(gpu: GpuProfile, step: "qwen" | ModelId): Promise<Names> {
    const used = modelsFor(gpu).filter((m) => m.usedBy.includes(step)).map((m) => m.file);
    const cached = this.checked.get(gpu);
    if (cached && used.every((f) => f in cached)) return cached;
    const r = await this.comfy.preflight(requirementsOf(MANIFEST, gpu));
    if (r.missingClasses.length) throw new Error(`ComfyUI is missing nodes: ${r.missingClasses.join(", ")} – see the tab's setup`);
    const missing = r.missingModels.filter((f) => used.includes(f));
    if (missing.length) throw new Error(`ComfyUI is missing models: ${missing.join(", ")} – see the tab's setup`);
    this.checked.set(gpu, r.names);
    return r.names;
  }

  private async video(file: File): Promise<string> {
    let name = this.uploaded.get(file);
    if (!name) {
      name = await this.comfy.upload(file, `comfgui_${file.name.replace(/[^\w.-]/g, "_")}`);
      this.uploaded.set(file, name);
    }
    return name;
  }

  async editFrame(i: EditInput, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<EditResult> {
    onProgress({ label: "Uploading video", value: 0, max: 1 });
    const shot = { ...i.shot, video: await this.video(i.file) };
    const reference = i.reference ? await this.comfy.upload(i.reference, `comfgui_ref_${Date.now()}.png`) : undefined;
    const names = await this.names(i.gpu, "qwen");
    const files = await this.comfy.run(editFrameGraph({ shot, gpu: i.gpu, names, instruction: i.instruction, reference, seed: i.seed }), "Editing frame (Qwen Image 2.1)", onProgress, signal);
    const edited = files.find((f) => f.filename.startsWith("frame_") && !f.filename.includes("original"));
    const original = files.find((f) => f.filename.includes("frame_original"));
    if (!edited) throw new Error("ComfyUI finished without the edited image – the ComfyUI log (Settings) says why");
    return { url: await this.comfy.mediaUrl(edited), originalUrl: original && (await this.comfy.mediaUrl(original)), handle: edited };
  }

  async render(i: RenderInput, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<RenderResult> {
    const shot = { ...i.shot, video: await this.video(i.file) };
    const edited = await this.comfy.reuse(i.edited.handle as never, `comfgui_edited_${Date.now()}.png`);
    const label = i.model === "ripple" ? "H3 Ripple rendering" : "Viggle Remake rendering";
    const names = await this.names(i.gpu, i.model);
    const common = { shot, gpu: i.gpu, names, edited, fastAttention: i.fastAttention, memoryOptimization: i.memoryOptimization, sparseAttention: i.sparseAttention };
    const graph = i.model === "ripple" ? rippleGraph({ ...common, seed: i.seed }) : viggleGraph({ ...common, seed: i.viggleSeed, ...i.viggle! });
    const files = (await this.comfy.run(graph, label, onProgress, signal)).filter((f) => /\.(mp4|webm)$/i.test(f.filename));
    const shotFile = files.find((f) => !f.filename.includes("compare"));
    const compare = files.find((f) => f.filename.includes("compare"));
    if (!shotFile) throw new Error("ComfyUI finished without a video – the ComfyUI log (Settings) says why");
    return { url: await this.comfy.mediaUrl(shotFile), compareUrl: compare && (await this.comfy.mediaUrl(compare)) };
  }
}

// ---------- demo ----------

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), rej(new Error("Cancelled"))));
  });

async function fakeSteps(label: string, steps: number, ms: number, onProgress: (p: Progress) => void, signal?: AbortSignal) {
  for (let s = 0; s <= steps; s++) {
    onProgress({ label, value: s, max: steps });
    if (s < steps) await wait(ms, signal);
  }
}

/** The frame at `seconds`, drawn from the file into a canvas. */
export async function grabFrame(file: File, seconds: number, filter = "none"): Promise<string> {
  const v = document.createElement("video");
  v.muted = true;
  v.src = URL.createObjectURL(file);
  await new Promise((r) => (v.onloadeddata = r));
  v.currentTime = Math.min(seconds, Math.max(0, v.duration - 0.05));
  await new Promise((r) => (v.onseeked = r));
  const c = document.createElement("canvas");
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  const ctx = c.getContext("2d")!;
  ctx.filter = filter;
  ctx.drawImage(v, 0, 0);
  URL.revokeObjectURL(v.src);
  return c.toDataURL("image/jpeg", 0.9);
}

// the demo "edit": a colour shift, so before/after and the rendered videos visibly differ
export const DEMO_FILTER = "hue-rotate(150deg) saturate(1.35) contrast(1.05)";

export class DemoEngine implements Engine {
  readonly demo = true;
  async editFrame(i: EditInput, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<EditResult> {
    await fakeSteps("Editing frame (Qwen Image 2.1) · demo", 25, 70, onProgress, signal);
    const at = (i.shot.windowStart + i.shot.marker) / 24;
    const [url, originalUrl] = await Promise.all([grabFrame(i.file, at, DEMO_FILTER), grabFrame(i.file, at)]);
    return { url, originalUrl };
  }
  async render(i: RenderInput, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<RenderResult> {
    await fakeSteps(`${i.model === "ripple" ? "H3 Ripple" : "Viggle Remake"} rendering · demo`, 6, 450, onProgress, signal);
    return { url: URL.createObjectURL(i.file), demoFilter: i.model === "ripple" ? DEMO_FILTER : "hue-rotate(150deg) saturate(1.1) brightness(1.05)" };
  }
}

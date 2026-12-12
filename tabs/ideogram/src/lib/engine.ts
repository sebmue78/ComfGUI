// What the Ideogram tab calls. The real engine runs the graph on ComfyUI; the demo engine fakes the GPU work in
// the browser so the tab can be clicked through without a backend.

import type { Comfy, Progress } from "../../../../src/comfy/comfy";
import { requirementsOf, type TabManifest, type TabModel } from "../../../../src/shell/tabFormat";
import tab from "../../tab.json";
import { CAPTION_NODE, ideogramGraph, type Job, type ModelNames } from "./graphs";

export const MANIFEST = tab as unknown as TabManifest;
export type Profile = "int8" | "bf16";
export const PROFILES = MANIFEST.gpuProfiles as { id: Profile; label: string; hint: string }[];

export type Mode = "create" | "edit" | "canvas";

/** A picture ready to send: scaled in the browser, with its final size. */
export type Picture = { blob: Blob; url: string; width: number; height: number; name: string };

export type RunInput = {
  mode: Mode;
  profile: Profile;
  prompt: string;
  magic: boolean;
  seed: number;
  width: number; // output size (edit: the size of image 1)
  height: number;
  images: Picture[]; // edit / canvas: image 1 is the one being changed
  snapback: boolean;
  mask?: string; // edit: a word for SAM3
};
export type RunResult = { url: string; caption?: string; maskUrl?: string; width: number; height: number; demoFilter?: string };

export interface Engine {
  readonly demo: boolean;
  run(i: RunInput, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<RunResult>;
}

const pick = (profile: Profile, role: string): TabModel => {
  const m = (MANIFEST.models ?? []).find((x) => x.role === role && (!x.gpu || x.gpu.includes(profile)));
  if (!m) throw new Error(`No model for ${role} (${profile})`);
  return m;
};

/** Scale an image file to about `megapixels` (1 MP = 1024 × 1024) with both sides on a `grid` px grid. */
export async function fitPicture(file: Blob, megapixels: number, grid = 32, name = "image.png"): Promise<Picture> {
  const bmp = await createImageBitmap(file);
  const scale = Math.sqrt((megapixels * 1024 * 1024) / (bmp.width * bmp.height));
  const width = Math.max(grid, Math.round((bmp.width * scale) / grid) * grid);
  const height = Math.max(grid, Math.round((bmp.height * scale) / grid) * grid);
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("The image cannot be scaled"))), "image/png"));
  return { blob, url: URL.createObjectURL(blob), width, height, name };
}

/** Output size for an aspect ratio "W:H" and a pixel budget, on the 32 px grid. */
export function sizeFor(aspect: string, megapixels: number): { width: number; height: number } {
  const [a, b] = aspect.split(":").map(Number);
  const px = megapixels * 1024 * 1024;
  const width = Math.round(Math.sqrt((px * a) / b) / 32) * 32;
  const height = Math.round(Math.sqrt((px * b) / a) / 32) * 32;
  return { width: Math.min(8192, Math.max(256, width)), height: Math.min(8192, Math.max(256, height)) };
}

export class ComfyEngine implements Engine {
  readonly demo = false;
  private uploaded = new WeakMap<Blob, string>();
  constructor(private comfy: Comfy) {}

  private async names(i: RunInput): Promise<ModelNames> {
    const req = requirementsOf(MANIFEST, i.profile);
    const r = await this.comfy.preflight(req);
    const core = r.missingClasses.filter((c) => (MANIFEST.coreClasses ?? []).includes(c));
    if (core.length) throw new Error(`This ComfyUI lacks the Ideogram 4.6 nodes (${core.join(", ")}) – update ComfyUI to 0.48 or newer`);
    if (i.mask && r.missingClasses.includes("SAM3Segment")) throw new Error("\"Only change\" needs the ComfyUI-RMBG nodes – see the tab's setup, or leave the field empty");
    const wanted = ["model", "text_encoder", "vae", ...(i.magic ? ["magic_lora"] : [])].map((role) => pick(i.profile, role));
    const missing = wanted.filter((m) => r.missingModels.includes(m.file)).map((m) => m.file);
    if (missing.length) throw new Error(`ComfyUI is missing models: ${missing.join(", ")} – see the tab's setup`);
    const n = (role: string) => {
      const f = pick(i.profile, role).file;
      return r.names[f] ?? f;
    };
    return { model: n("model"), textEncoder: n("text_encoder"), lora: n("magic_lora"), vae: n("vae") };
  }

  private async upload(p: Picture): Promise<string> {
    let name = this.uploaded.get(p.blob);
    if (!name) {
      name = await this.comfy.upload(p.blob, `comfgui_ideogram_${Date.now()}_${p.name.replace(/[^\w.-]/g, "_").replace(/\.\w+$/, "")}.png`);
      this.uploaded.set(p.blob, name);
    }
    return name;
  }

  async run(i: RunInput, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<RunResult> {
    onProgress({ label: "Checking ComfyUI", value: 0, max: 1 });
    const names = await this.names(i);
    const images: string[] = [];
    for (const p of i.mode === "create" ? [] : i.images) {
      onProgress({ label: `Uploading image ${images.length + 1}`, value: images.length, max: i.images.length });
      images.push(await this.upload(p));
    }
    const common = { names, prompt: i.prompt, magic: i.magic, seed: i.seed };
    const job: Job =
      i.mode === "create"
        ? { mode: "create", width: i.width, height: i.height }
        : i.mode === "canvas"
          ? { mode: "canvas", images, width: i.width, height: i.height }
          : { mode: "edit", images, width: i.width, height: i.height, snapback: i.snapback, mask: i.mask?.trim() || undefined };
    const label = i.mode === "create" ? "Creating image (Ideogram 4.6)" : "Editing image (Ideogram 4.6)";
    const { files, texts } = await this.comfy.runWithText(ideogramGraph({ ...common, ...job }), label, onProgress, signal);
    const out = files.find((f) => f.filename.startsWith("ideogram_") && !f.filename.startsWith("ideogram_mask"));
    const mask = files.find((f) => f.filename.startsWith("ideogram_mask"));
    if (!out) throw new Error("ComfyUI finished without an image – the ComfyUI log (Settings) says why");
    return {
      url: await this.comfy.mediaUrl(out),
      maskUrl: mask && (await this.comfy.mediaUrl(mask)),
      caption: texts[CAPTION_NODE],
      width: i.width,
      height: i.height,
    };
  }
}

// ---------- demo ----------

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), rej(new Error("Cancelled"))));
  });

/** A placeholder picture for "create" in demo mode: a soft gradient with the prompt's first words. */
function demoCanvas(width: number, height: number, text: string): string {
  const scale = Math.min(1, 1024 / Math.max(width, height));
  const c = document.createElement("canvas");
  c.width = Math.round(width * scale);
  c.height = Math.round(height * scale);
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, c.width, c.height);
  g.addColorStop(0, "#2b3a55");
  g.addColorStop(1, "#c86b4a");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = `600 ${Math.round(c.width / 18)}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "center";
  const words = text.trim().split(/\s+/).slice(0, 8).join(" ") || "Demo";
  ctx.fillText(words.length > 40 ? `${words.slice(0, 40)}…` : words, c.width / 2, c.height / 2);
  return c.toDataURL("image/jpeg", 0.9);
}

export const DEMO_FILTER = "hue-rotate(150deg) saturate(1.35) contrast(1.05)";

export class DemoEngine implements Engine {
  readonly demo = true;
  async run(i: RunInput, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<RunResult> {
    for (let s = 0; s <= 12; s++) {
      onProgress({ label: `${i.mode === "create" ? "Creating" : "Editing"} image · demo`, value: s, max: 12 });
      if (s < 12) await wait(120, signal);
    }
    const caption = i.magic ? JSON.stringify({ demo: true, note: "In demo mode there is no magic prompt – this is where the caption the model reads appears.", prompt: i.prompt }, null, 2) : undefined;
    if (i.mode === "edit") return { url: i.images[0].url, caption, width: i.width, height: i.height, demoFilter: DEMO_FILTER };
    return { url: demoCanvas(i.width, i.height, i.prompt), caption, width: i.width, height: i.height };
  }
}

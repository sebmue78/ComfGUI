// The replacer's manifest: tab.json typed for this tab, plus the timing rules of its models.
//   models  – what to download, from where, into which ComfyUI folder, for which GPU
//   nodes   – the custom node packs and the node classes the graphs use (checked against /object_info)
//   licence – what to show the user before they download

import tab from "../../tab.json";
import type { TabManifest } from "../../../../src/shell/tabFormat";

export const MANIFEST = tab as TabManifest;

export type GpuProfile = "rtx50" | "24gb" | "12gb";

export const GPU_PROFILES = MANIFEST.gpuProfiles as { id: GpuProfile; label: string; hint: string }[];

export type Role =
  | "h3_text_encoder"
  | "h3_video_vae"
  | "h3_audio_vae"
  | "ripple_base"
  | "ripple_flex_lora"
  | "ripple_lora"
  | "viggle_swap"
  | "viggle_edit"
  | "qwen_model"
  | "qwen_text_encoder"
  | "qwen_vae";

export type ModelFile = {
  role: Role;
  label: string;
  file: string; // name as ComfyUI lists it in its folder
  folder: "diffusion_models" | "text_encoders" | "vae" | "loras";
  url: string;
  gb: number;
  usedBy: ("qwen" | "ripple" | "viggle")[];
  licence: LicenceId;
  gpu?: GpuProfile[]; // only for these profiles; omitted = every profile
  loader?: "gguf"; // needs ComfyUI-GGUF's UnetLoaderGGUF instead of UNETLoader
};

export type LicenceId = "minimax-h3" | "qwen" | "ripple";

export const LICENCES = MANIFEST.licences as Record<LicenceId, { name: string; note: string; url: string }>;

// The data lives in tab.json, so built-in and imported tabs share one format.
export const MODELS = MANIFEST.models as ModelFile[];

export function modelsFor(gpu: GpuProfile): ModelFile[] {
  return MODELS.filter((m) => !m.gpu || m.gpu.includes(gpu));
}

export function pick(gpu: GpuProfile, role: Role): ModelFile {
  const m = modelsFor(gpu).find((x) => x.role === role);
  if (!m) throw new Error(`Kein Modell für ${role} (${gpu})`);
  return m;
}

/** File name → the name ComfyUI lists it under (e.g. "minimax\\pika_….safetensors" in a sub-folder). */
export type Names = Record<string, string>;
export const nameOf = (names: Names | undefined, m: ModelFile) => names?.[m.file] ?? m.file;

// Custom node packs with minimum versions (null = not fixed until the first real run).
export const NODE_PACKS = MANIFEST.nodePacks!.map((n) => ({ ...n, gpu: n.gpu as GpuProfile[] | undefined }));

// ComfyUI ≥ 0.43 (AmberNova's workflow was saved with 0.43/0.44; Viggle tested 0.42).
export const MIN_COMFYUI = MANIFEST.requires!.comfyui!;
export const CORE_CLASSES = MANIFEST.coreClasses!;

// H3 works on a 24 fps grid with 17n+5 frames (ripple_core.duration_frames).
export const FPS = 24;
export function gridFrames(seconds: number): number {
  return Math.max(5, 5 + 17 * Math.floor((seconds * FPS - 5) / 17 + 0.5));
}
export const VIGGLE_MIN_FRAMES = 90; // 17n+5 from 90 to 345 → first valid is 90
export const VIGGLE_MAX_FRAMES = 345;

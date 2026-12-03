// The workflow manifest: everything ComfGUI needs to know about one ComfyUI workflow, kept apart from
// the UI so a second workflow is a second manifest, not a second app.
//   models  – what to download, from where, into which ComfyUI folder, for which GPU
//   nodes   – the custom node packs and the node classes the graphs use (checked against /object_info)
//   licence – what to show the user before they download

export type GpuProfile = "rtx50" | "24gb" | "12gb";

export const GPU_PROFILES: { id: GpuProfile; label: string; hint: string }[] = [
  { id: "24gb", label: "16–24 GB", hint: "RTX 3090 / 4090 und ähnliche: int8-Dateien" },
  { id: "rtx50", label: "RTX 50", hint: "Blackwell: kleinerer NVFP4-Text-Encoder" },
  { id: "12gb", label: "12 GB", hint: "GGUF Q4 für Viggle, ComfyUI mit --reserve-vram 8" },
];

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

export const LICENCES: Record<LicenceId, { name: string; note: string; url: string }> = {
  "minimax-h3": {
    name: "MiniMax H3 Community License",
    note: "Gilt für alle H3-Dateien, Viggle Remake und H3 Ripple. Vor kommerzieller Nutzung die Bedingungen prüfen (u. a. regionale Ausschlüsse).",
    url: "https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE",
  },
  ripple: {
    name: "H3 Ripple – ohne eigene Lizenzangabe",
    note: "Das Model Card nennt keine eigene Lizenz und verweist auf die MiniMax H3 Community License des Basismodells.",
    url: "https://huggingface.co/WepeNerd/H3_Ripple",
  },
  qwen: {
    name: "Qwen Image 2.1 (Comfy-Org-Repack)",
    note: "Lizenzbedingungen im Original-Repository von Qwen prüfen.",
    url: "https://huggingface.co/Comfy-Org/Qwen-Image-2.1",
  },
};

const HF = "https://huggingface.co";
const H3 = `${HF}/Comfy-Org/MiniMax-H3/resolve/main`;
const VIG = `${HF}/Viggle/Viggle-Remake/resolve/main`;
const QW = `${HF}/Comfy-Org/Qwen-Image-2.1/resolve/main`;

export const MODELS: ModelFile[] = [
  // shared H3 parts
  { role: "h3_text_encoder", file: "qwen3vl_32b_minimax_h3_int8_convrot.safetensors", folder: "text_encoders", url: `${H3}/text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors`, gb: 27.14, usedBy: ["ripple", "viggle"], licence: "minimax-h3", gpu: ["24gb", "12gb"] },
  { role: "h3_text_encoder", file: "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors", folder: "text_encoders", url: `${H3}/text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors`, gb: 15.69, usedBy: ["ripple", "viggle"], licence: "minimax-h3", gpu: ["rtx50"] },
  { role: "h3_video_vae", file: "minimax_h3_video_vae_fp16.safetensors", folder: "vae", url: `${H3}/vae/minimax_h3_video_vae_fp16.safetensors`, gb: 5.21, usedBy: ["ripple", "viggle"], licence: "minimax-h3" },
  { role: "h3_audio_vae", file: "minimax_h3_audio_vae_fp32.safetensors", folder: "vae", url: `${H3}/vae/minimax_h3_audio_vae_fp32.safetensors`, gb: 0.61, usedBy: ["viggle"], licence: "minimax-h3" },
  // H3 Ripple
  { role: "ripple_base", file: "minimax_h3_fl2va_pruned_int8_convrot.safetensors", folder: "diffusion_models", url: `${H3}/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors`, gb: 20.97, usedBy: ["ripple"], licence: "minimax-h3" },
  { role: "ripple_flex_lora", file: "pika_h3_flex_fl2va_v1_bf16.safetensors", folder: "loras", url: `${H3}/loras/pika_h3_flex_fl2va_v1_bf16.safetensors`, gb: 1.96, usedBy: ["ripple"], licence: "minimax-h3" },
  { role: "ripple_lora", file: "minimax_H3_Ripple-v1.safetensors", folder: "loras", url: `${HF}/WepeNerd/H3_Ripple/resolve/main/minimax_H3_Ripple-v1.safetensors`, gb: 0.3, usedBy: ["ripple"], licence: "ripple" },
  // Viggle Remake (LoRA already merged in)
  { role: "viggle_swap", file: "viggle_remake_swap_pruned_int8_convrot.safetensors", folder: "diffusion_models", url: `${VIG}/int8/viggle_remake_swap_pruned_int8_convrot.safetensors`, gb: 20.97, usedBy: ["viggle"], licence: "minimax-h3", gpu: ["24gb", "rtx50"] },
  { role: "viggle_swap", file: "viggle_remake_swap-Q4_K_M.gguf", folder: "diffusion_models", url: `${VIG}/gguf/viggle_remake_swap-Q4_K_M.gguf`, gb: 14.33, usedBy: ["viggle"], licence: "minimax-h3", gpu: ["12gb"], loader: "gguf" },
  // Qwen Image 2.1 – the local frame editor
  // bf16 as in AmberNova's tested workflow where it fits; int8 for small cards
  { role: "qwen_model", file: "qwen_image_2.1_bf16.safetensors", folder: "diffusion_models", url: `${QW}/diffusion_models/qwen_image_2.1_bf16.safetensors`, gb: 14.23, usedBy: ["qwen"], licence: "qwen", gpu: ["24gb", "rtx50"] },
  { role: "qwen_model", file: "qwen_image_2.1_int8_convrot.safetensors", folder: "diffusion_models", url: `${QW}/diffusion_models/qwen_image_2.1_int8_convrot.safetensors`, gb: 7.26, usedBy: ["qwen"], licence: "qwen", gpu: ["12gb"] },
  { role: "qwen_text_encoder", file: "qwen3vl_8b_int8_convrot.safetensors", folder: "text_encoders", url: `${QW}/text_encoders/qwen3vl_8b_int8_convrot.safetensors`, gb: 9.35, usedBy: ["qwen"], licence: "qwen" },
  { role: "qwen_vae", file: "qwen_image_2.1_vae_bf16.safetensors", folder: "vae", url: `${QW}/vae/qwen_image_2.1_vae_bf16.safetensors`, gb: 0.68, usedBy: ["qwen"], licence: "qwen" },
];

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

// Custom node packs, pinned. A commit of "TODO" is filled in when a version has been tested end to end;
// the app must install exactly these commits into its own ComfyUI, never "latest".
export const NODE_PACKS = [
  { name: "ComfyUI-WepeNerd", source: "https://github.com/WepeNerd/ComfyUI-WepeNerd", commit: "TODO", licence: "MIT", classes: ["WN_RippleClip", "WN_RippleApply", "WN_RippleOutput", "WN_VAEDeGrid"] },
  { name: "ComfyUI-Viggle-Remake", source: "https://huggingface.co/Viggle/Viggle-Remake/tree/main/comfyui/ComfyUI-Viggle-Remake", commit: "TODO", licence: "MiniMax H3 Community License", classes: ["RemakeConditioning", "RemakeNoise", "RemakeKeyframeUntil"], note: "Nur den Ordner laden – das Repo nie klonen (≈210 GB)." },
  { name: "ComfyUI-GGUF", source: "https://github.com/city96/ComfyUI-GGUF", commit: "TODO", licence: "Apache-2.0", classes: ["UnetLoaderGGUF"], gpu: ["12gb"] as GpuProfile[] },
];

// Core classes. ComfyUI ≥ 0.43 (AmberNova's workflow was saved with 0.43/0.44; Viggle tested 0.42).
export const MIN_COMFYUI = "0.43.0";
export const CORE_CLASSES = ["TextEncodeQwenImage21", "CreateVideo", "SaveVideo", "ManualSigmas", "VAEDecodeAudio", "SamplerCustomAdvanced", "GetImageSize", "ImageScale"];

// H3 works on a 24 fps grid with 17n+5 frames (ripple_core.duration_frames).
export const FPS = 24;
export function gridFrames(seconds: number): number {
  return Math.max(5, 5 + 17 * Math.floor((seconds * FPS - 5) / 17 + 0.5));
}
export const VIGGLE_MIN_FRAMES = 90; // 17n+5 from 90 to 345 → first valid is 90
export const VIGGLE_MAX_FRAMES = 345;

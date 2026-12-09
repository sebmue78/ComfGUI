// ComfyUI graphs in API format, built from the job's settings.
// Ripple: after WepeNerd's MIT example "H3_Ripple_Local_Editor.json".
// Viggle: after Viggle's "remake_swap_api.json", with the int8/GGUF file in place of base + LoRA (COMFYUI.md).
// Checked against AmberNova Studio's "Ripple × Viggle Video Editor" (same structure); taken over from it:
// VAE de-grid on the edited frame, Viggle scaled back to the Ripple canvas, frames from the window itself.
// Both read the same shot window from WN_RippleClip, so the edited frame, the window and the audio are
// identical for the two models and their results can be compared frame for frame.

import { nameOf, pick, type GpuProfile, type Names, type Role } from "./manifest";

type Link = [string, number];
type Common = { gpu: GpuProfile; names?: Names };
const file = (o: Common, role: Role) => nameOf(o.names, pick(o.gpu, role));
type Node = { class_type: string; inputs: Record<string, unknown>; _meta?: { title: string } };
export type Graph = Record<string, Node>;

export type Shot = {
  video: string; // file name in ComfyUI's input folder
  windowStart: number; // first frame on the 24 fps timeline
  seconds: number; // window length, snapped to 17n+5 frames by the node
  megapixels: number;
  marker: number; // edited frame, counted inside the window
};

const RIPPLE_DEFAULT_PROMPT =
  "Edit propagation: each edited frame shows exactly how that moment of the video should look after the edit. Apply the same changes to every frame of the clip, before, between and after the edited frames, so the edit stays consistent through the whole video. Keep the guide video's motion, timing, camera movement, composition and all unedited content unchanged.";

const SWAP_SIGMAS = "1.0, 0.990476, 0.965243, 0.923077, 0.8, 0.631579, 0.0";
export const EDIT_SIGMAS = "1.0, 0.983607, 0.96, 0.923077, 0.857143, 0.705882, 0.0";

function clip(shot: Shot): Node {
  return {
    class_type: "WN_RippleClip",
    inputs: {
      video: shot.video,
      duration: shot.seconds,
      megapixels: shot.megapixels,
      window_start: shot.windowStart,
      markers: JSON.stringify([{ id: 1, frame: shot.marker, edited: "", edited_at: null }]),
    },
    _meta: { title: "Shot window" },
  };
}
// WN_RippleClip outputs: 0 frames_to_edit, 1 ripple, 2 source_window, 3 audio, 4 anchor_1 …
const CLIP_RIPPLE: Link = ["clip", 1];
const CLIP_WINDOW: Link = ["clip", 2];
const CLIP_AUDIO: Link = ["clip", 3];
const CLIP_ANCHOR1: Link = ["clip", 4];

/** Step 2: the marked frame, edited by Qwen Image 2.1 (optionally with a reference image). */
export function editFrameGraph(o: Common & { shot: Shot; instruction: string; reference?: string; seed: number }): Graph {
  const images: Record<string, Link> = { "images.image_1": CLIP_ANCHOR1 };
  const g: Graph = {
    clip: clip(o.shot),
    qwen: { class_type: "UNETLoader", inputs: { unet_name: file(o, "qwen_model"), weight_dtype: "default" } },
    qwen_te: { class_type: "CLIPLoader", inputs: { clip_name: file(o, "qwen_text_encoder"), type: "qwen_image", device: "default" } },
    qwen_vae: { class_type: "VAELoader", inputs: { vae_name: file(o, "qwen_vae") } },
  };
  if (o.reference) {
    g.ref = { class_type: "LoadImage", inputs: { image: o.reference } };
    images["images.image_2"] = ["ref", 0];
  }
  Object.assign(g, {
    encode: {
      class_type: "TextEncodeQwenImage21",
      inputs: { clip: ["qwen_te", 0], vae: ["qwen_vae", 0], prompt: o.instruction, negative_prompt: "", resolution: 0, ...images },
    },
    sample: {
      class_type: "KSampler",
      inputs: { model: ["qwen", 0], positive: ["encode", 0], negative: ["encode", 1], latent_image: ["encode", 2], seed: o.seed, steps: 25, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: 1 },
    },
    decode: { class_type: "VAEDecode", inputs: { samples: ["sample", 0], vae: ["qwen_vae", 0] } },
    // removes the faint VAE grid pattern before the frame becomes H3's anchor (as in AmberNova's workflow)
    degrid: { class_type: "WN_VAEDeGrid", inputs: { image: ["decode", 0], strength: 1, window: 8, skip_when_clean: true, preview: "strength map" } },
    save: { class_type: "SaveImage", inputs: { images: ["degrid", 0], filename_prefix: "comfgui/frame" } },
    original: { class_type: "SaveImage", inputs: { images: CLIP_ANCHOR1, filename_prefix: "comfgui/frame_original" } },
  } satisfies Graph);
  return g;
}

function h3Shared(o: Common): Graph {
  return {
    te: { class_type: "CLIPLoader", inputs: { clip_name: file(o, "h3_text_encoder"), type: "minimax", device: "default" } },
    vvae: { class_type: "VAELoader", inputs: { vae_name: file(o, "h3_video_vae") } },
  };
}

export type Speed = { fastAttention?: boolean; memoryOptimization?: boolean; sparseAttention?: boolean };

/**
 * Model patches before sampling, in the order NoiraDEVILNodes' INT8 workflow uses:
 *   1. optional: ComfyUI's INT8 "comfy kitchen" attention (experimental, Nvidia/AMD) – AmberNova's file uses it
 *   2. optional: Zironic's H3 Memory Optimization – same computation in smaller pieces, lower peak VRAM.
 *      Off by default since 0.4.2: on a 3090 (Windows, H3-Optimizations 0.4.0) its native INT8 streamed-QKV path
 *      aborted the whole ComfyUI process on the first step ("Fatal Python error: Aborted" in qkv/int8.py
 *      _carrier). A native abort cannot be caught, so the stock ComfyUI path is the safe default.
 *   3. optional: H3 Sparse Attention – skips part of the video-to-video attention (default 15 % budget with a
 *      denser start); faster, but can change the result. Text, reference and audio attention stay dense.
 * H3-Optimizations works with standard LoRA patches (LoraLoaderModelOnly) and pruned checkpoints and passes
 * through models it does not recognise. NoiraDEVIL's own cache/staging nodes are not used: they require an exact
 * ComfyUI commit, the unpruned 50-step checkpoint and no LoRAs, none of which fits Ripple or Viggle.
 */
function speedUp(g: Graph, from: Link, s: Speed): Link {
  let m = from;
  if (s.fastAttention) {
    g.attn = { class_type: "ModelAttentionBackend", inputs: { model: m, attention: "comfy kitchen attention" } };
    m = ["attn", 0];
  }
  if (s.memoryOptimization) {
    g.h3_memory = {
      class_type: "H3MemoryOptimization",
      inputs: {
        model: m,
        fused_qkv: "auto",
        mlp_memory: "auto",
        chunk_rows: 4096,
        preserve_precision: true,
        precision_mode: "Auto",
        qkv_streaming_mode: "Auto",
        embedding_memory_mode: "Auto",
        kitchen_v_memory_mode: "Standard",
      },
    };
    m = ["h3_memory", 0];
  }
  if (s.sparseAttention) {
    g.h3_sparse = { class_type: "H3SparseAttention", inputs: { model: m, video_budget: 0.15, denser_early_late_steps: true } };
    m = ["h3_sparse", 0];
  }
  return m;
}

/** Step 3a: H3 Ripple propagates the edited frame through the window. */
export function rippleGraph(o: Common & Speed & { shot: Shot; edited: string; seed: number }): Graph {
  const g: Graph = {
    clip: clip(o.shot),
    ...h3Shared(o),
    base: { class_type: "UNETLoader", inputs: { unet_name: file(o, "ripple_base"), weight_dtype: "default" } },
    flex: { class_type: "LoraLoaderModelOnly", inputs: { model: ["base", 0], lora_name: file(o, "ripple_flex_lora"), strength_model: 1 } },
    ripple_lora: { class_type: "LoraLoaderModelOnly", inputs: { model: ["flex", 0], lora_name: file(o, "ripple_lora"), strength_model: 1 } },
  };
  const model = speedUp(g, ["ripple_lora", 0], o);
  Object.assign(g, {
    edited: { class_type: "LoadImage", inputs: { image: o.edited } },
    apply: {
      class_type: "WN_RippleApply",
      inputs: { clip: ["te", 0], vae: ["vvae", 0], ripple: CLIP_RIPPLE, prompt: RIPPLE_DEFAULT_PROMPT, edited_anchor_1: ["edited", 0] },
    },
    noise: { class_type: "RandomNoise", inputs: { noise_seed: o.seed } },
    sampler: { class_type: "KSamplerSelect", inputs: { sampler_name: "lcm" } },
    sigmas: { class_type: "BasicScheduler", inputs: { model, scheduler: "simple", steps: 6, denoise: 1 } },
    guider: { class_type: "BasicGuider", inputs: { model, conditioning: ["apply", 0] } },
    run: { class_type: "SamplerCustomAdvanced", inputs: { noise: ["noise", 0], guider: ["guider", 0], sampler: ["sampler", 0], sigmas: ["sigmas", 0], latent_image: ["apply", 1] } },
    decode: { class_type: "VAEDecode", inputs: { samples: ["run", 0], vae: ["vvae", 0] } },
    out: { class_type: "WN_RippleOutput", inputs: { images: ["decode", 0], ripple: CLIP_RIPPLE, save: "shot + comparison", filename_prefix: "comfgui/ripple" } },
  } satisfies Graph);
  return g;
}

/** Step 3b: Viggle Remake renders the window again with the edited frame pinned as keyframe. */
export function viggleGraph(o: Common & Speed & { shot: Shot; edited: string; seed: number; prompt: string; shortEdge: 480 | 736 }): Graph {
  const model = pick(o.gpu, "viggle_swap");
  const g: Graph = {
    clip: clip(o.shot),
    ...h3Shared(o),
    avae: { class_type: "VAELoader", inputs: { vae_name: file(o, "h3_audio_vae") } },
    model:
      model.loader === "gguf"
        ? { class_type: "UnetLoaderGGUF", inputs: { unet_name: nameOf(o.names, model) } }
        : { class_type: "UNETLoader", inputs: { unet_name: nameOf(o.names, model), weight_dtype: "default" } },
    keyframe: { class_type: "RemakeKeyframeUntil", inputs: { model: ["model", 0], keyframe_until: 0.9 } },
    // the window's own size and frame count, so frames and canvas always match what Ripple Clip loaded
    size: { class_type: "GetImageSize", inputs: { image: CLIP_WINDOW } },
  };
  const m = speedUp(g, ["keyframe", 0], o);
  Object.assign(g, {
    edited: { class_type: "LoadImage", inputs: { image: o.edited } },
    cond: {
      class_type: "RemakeConditioning",
      inputs: {
        clip: ["te", 0], vae: ["vvae", 0], audio_vae: ["avae", 0],
        source: CLIP_WINDOW, audio: CLIP_AUDIO, ref_1: ["edited", 0],
        pins: String(o.shot.marker), frames: ["size", 2], short_edge: o.shortEdge, prompt: o.prompt,
      },
    },
    noise: { class_type: "RemakeNoise", inputs: { positive: ["cond", 0], seed: o.seed } },
    guider: { class_type: "BasicGuider", inputs: { model: m, conditioning: ["cond", 0] } },
    sampler: { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } },
    sigmas: { class_type: "ManualSigmas", inputs: { sigmas: SWAP_SIGMAS } },
    run: { class_type: "SamplerCustomAdvanced", inputs: { noise: ["noise", 0], guider: ["guider", 0], sampler: ["sampler", 0], sigmas: ["sigmas", 0], latent_image: ["cond", 1] } },
    decode: { class_type: "VAEDecode", inputs: { samples: ["run", 0], vae: ["vvae", 0] } },
    // Viggle renders on its own canvas (832×480 / 1280×736): back to the window's size for a fair comparison
    fit: { class_type: "ImageScale", inputs: { image: ["decode", 0], upscale_method: "lanczos", width: ["size", 0], height: ["size", 1], crop: "disabled" } },
    decode_audio: { class_type: "VAEDecodeAudio", inputs: { samples: ["run", 0], vae: ["avae", 0] } },
    video: { class_type: "CreateVideo", inputs: { images: ["fit", 0], audio: ["decode_audio", 0], fps: 24 } },
    save: { class_type: "SaveVideo", inputs: { video: ["video", 0], filename_prefix: "comfgui/viggle", format: "mp4", codec: "h264" } },
  } satisfies Graph);
  return g;
}

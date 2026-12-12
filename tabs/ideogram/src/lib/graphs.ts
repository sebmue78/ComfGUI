// ComfyUI graphs (API format) for Ideogram 4.6 Dev, built from the job's settings.
// After Ideogram's official ComfyUI templates (Text to Image / Image Edit), ComfyUI 0.48:
//   - 12 steps, euler, no CFG (BasicGuider); Ideogram4Scheduler with the 4.6 profile mu 1.25, std 2.25, alpha 0.25
//   - the magic prompt LoRA goes on the text encoder only (strength_model 0); the caption it writes is encoded
//     with the text encoder *without* the LoRA
//   - edit: the reference images go into ReferenceMultiLatent; image 1 is the one being edited and its latent
//     (times zero) is the canvas, so the result has exactly its size. Snapback restores what did not change.
//   - new canvas: same references, but an empty latent of the chosen size and no snapback (sizes differ)
//   - mask: SAM3 finds the area from a word; snapback with change_threshold 255 keeps the edit only there
// Images arrive already sized (image 1 on the 32 px grid) – the tab scales them in the browser before upload.

export type ModelNames = { model: string; textEncoder: string; lora: string; vae: string };

type Link = [string, number];
type Node = { class_type: string; inputs: Record<string, unknown>; _meta?: { title: string } };
export type Graph = Record<string, Node>;

export const STEPS = 12;
const SCHEDULE = { mu: 1.25, std: 2.25, alpha: 0.25 };

export type Job =
  | { mode: "create"; width: number; height: number }
  | { mode: "edit"; images: string[]; width: number; height: number; snapback: boolean; mask?: string }
  | { mode: "canvas"; images: string[]; width: number; height: number };

export type Common = { names: ModelNames; prompt: string; magic: boolean; seed: number };

/** Node ids the tab reads results from. */
export const CAPTION_NODE = "caption_preview";

export function ideogramGraph(o: Common & Job): Graph {
  const g: Graph = {
    unet: { class_type: "UNETLoader", inputs: { unet_name: o.names.model, weight_dtype: "default" } },
    te: { class_type: "CLIPLoader", inputs: { clip_name: o.names.textEncoder, type: "ideogram4", device: "default" } },
    vae: { class_type: "VAELoader", inputs: { vae_name: o.names.vae } },
    sampler: { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } },
    noise: { class_type: "RandomNoise", inputs: { noise_seed: o.seed } },
  };

  const images = o.mode === "create" ? [] : o.images;
  images.forEach((name, i) => (g[`img${i + 1}`] = { class_type: "LoadImage", inputs: { image: name }, _meta: { title: `Image ${i + 1}` } }));

  // what the model reads: the magic prompt's JSON caption, or the user's text word for word
  let text: string | Link = o.prompt;
  if (o.magic) {
    g.lora = {
      class_type: "LoraLoader",
      inputs: { model: ["unet", 0], clip: ["te", 0], lora_name: o.names.lora, strength_model: 0, strength_clip: 1 },
      _meta: { title: "Magic prompt LoRA (text encoder only)" },
    };
    const refs: Record<string, Link> = {};
    images.forEach((_, i) => (refs[`images.image${i + 1}`] = [`img${i + 1}`, 0]));
    g.magic = {
      class_type: "Ideogram46MagicPrompt",
      inputs: {
        clip: ["lora", 1],
        prompt: o.prompt,
        seed: o.seed,
        max_length: 2048,
        temperature: 0.7,
        top_k: 20,
        top_p: 0.8,
        // only read without reference images: the framing for text to image
        ...(o.mode === "create" ? { width: o.width, height: o.height } : {}),
        ...refs,
      },
    };
    text = ["magic", 0];
    g[CAPTION_NODE] = { class_type: "PreviewAny", inputs: { source: ["magic", 0] }, _meta: { title: "Caption the model reads" } };
  }
  g.encode = { class_type: "CLIPTextEncode", inputs: { text, clip: ["te", 0] }, _meta: { title: "Encode (no LoRA)" } };

  let conditioning: Link = ["encode", 0];
  let latent: Link;
  if (o.mode === "create") {
    g.latent = { class_type: "EmptyFlux2LatentImage", inputs: { width: o.width, height: o.height, batch_size: 1 } };
    latent = ["latent", 0];
  } else {
    const refs: Record<string, Link> = {};
    images.forEach((_, i) => (refs[`images.image${i}`] = [`img${i + 1}`, 0]));
    g.refs = { class_type: "ReferenceMultiLatent", inputs: { positive: ["encode", 0], vae: ["vae", 0], resolution: "keep resolution", ...refs } };
    conditioning = ["refs", 0];
    if (o.mode === "canvas") {
      g.latent = { class_type: "EmptyFlux2LatentImage", inputs: { width: o.width, height: o.height, batch_size: 1 } };
      latent = ["latent", 0];
    } else latent = ["refs", 2];
  }

  Object.assign(g, {
    sigmas: { class_type: "Ideogram4Scheduler", inputs: { steps: STEPS, width: o.width, height: o.height, ...SCHEDULE } },
    guider: { class_type: "BasicGuider", inputs: { model: ["unet", 0], conditioning } },
    sample: { class_type: "SamplerCustomAdvanced", inputs: { noise: ["noise", 0], guider: ["guider", 0], sampler: ["sampler", 0], sigmas: ["sigmas", 0], latent_image: latent } },
    decode: { class_type: "VAEDecode", inputs: { samples: ["sample", 0], vae: ["vae", 0] } },
  } satisfies Graph);

  let out: Link = ["decode", 0];
  if (o.mode === "edit" && (o.snapback || o.mask)) {
    const snap: Record<string, unknown> = { image: out, reference: ["img1", 0], change_threshold: 15, blur: 8, feather: 60, shade_match: true };
    if (o.mask) {
      g.mask = {
        class_type: "SAM3Segment",
        inputs: {
          image: ["img1", 0],
          model_name: "sam3.1_multiplex_fp16",
          prompt: o.mask,
          output_mode: "Merged",
          confidence_threshold: 0.5,
          max_segments: 0,
          segment_pick: 0,
          mask_blur: 0,
          mask_offset: 0, // grows the mask at SAM's low resolution into a block – keep 0
          device: "Auto",
          invert_output: false,
          unload_model: true, // leave the VRAM to Ideogram
          background: "Alpha",
          background_color: "#222222",
        },
        _meta: { title: "Only change (SAM3)" },
      };
      g.mask_image = { class_type: "MaskToImage", inputs: { mask: ["mask", 1] } };
      g.mask_save = { class_type: "SaveImage", inputs: { images: ["mask_image", 0], filename_prefix: "comfgui/ideogram_mask" } };
      Object.assign(snap, { mask: ["mask", 1], change_threshold: 255, feather: 24 });
    }
    g.snapback = { class_type: "Ideogram46Snapback", inputs: snap };
    out = ["snapback", 0];
  }
  g.save = { class_type: "SaveImage", inputs: { images: out, filename_prefix: "comfgui/ideogram" } };
  return g;
}

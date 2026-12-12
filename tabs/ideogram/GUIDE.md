# Ideogram – guide

Create and edit images with **Ideogram 4.6 Dev**. You describe a change in one sentence – "make the jacket green",
"put her in a greenhouse" – and the model changes exactly that, leaving the rest of the picture as it was. It is
also strong at text inside images (posters, signs, labels).

The tab does three jobs:

- **Create** – a new image from text.
- **Edit** – change a photo. Up to two more images can show *who* or *what* to bring in (a person, a face, a
  product, a pose). A word under **Only change** limits the edit to that area.
- **New canvas** – the same scene in another shape: extend it, turn it into a tall poster, add a headline.

## Before you start

The tab needs **ComfyUI 0.48 or newer** – the Ideogram 4.6 nodes are part of ComfyUI from that version. Without a
reachable ComfyUI it runs in **demo mode** ("Demo – no GPU" at the top): you can click through everything, but the
results are only placeholders.

Open **Models & nodes** at the bottom of the tab's list in the sidebar:

1. **Model size** – *24 GB (int8)* for an RTX 3090 / 4090 (about 20 GB to download), *40 GB+ (bf16)* for larger
   cards or a Mac with 64 GB or more (about 37 GB). The app suggests one (✓) from what ComfyUI reports.
2. **Hugging Face access** – the Ideogram files sit in a *gated* repository. Open
   [Ideogram-4.6-dev-Comfy](https://huggingface.co/ideogram-ai/Ideogram-4.6-dev-Comfy) once, sign in and accept the
   licence. Then start the app with your Hugging Face token in the environment variable `HF_TOKEN` (the app never
   stores it), or download the two Ideogram files yourself into the folders the setup shows.
3. **Custom nodes and models** – the lists mark what ComfyUI already has (✓) and what is missing (✗). With the
   ComfyUI the app installed, it sets everything up by itself after you confirm the licences; with your own or a
   remote ComfyUI it shows where each file belongs.

The only custom node pack is **ComfyUI-RMBG**, and only for **Only change**: it brings SAM3, which finds an area
in the picture from a word. It downloads the SAM3 model into `models/sam3` the first time you use it. SAM3 runs on
Triton, so it needs an NVIDIA GPU: on Windows the app adds `triton-windows` for it, on a Mac the mask is not
available. Everything else works without it.

## Create

1. Pick **Create** in the composer.
2. Write a short idea. Words that should appear in the picture go in quotes, colours work best as hex codes
   (`#F2A541`).
3. Choose **Shape** and **Size** (1, 2 or 4 megapixels).
4. Click **Create** (or Ctrl/⌘ + Enter).

**Magic prompt** (on by default) rewrites your idea into the detailed JSON caption the model was trained on. Look
at it under **Caption** at the top of a result. To change it word for word, click **Edit this caption yourself**:
the caption moves into the prompt and the magic prompt switches off.

## Edit

1. Pick **Edit** and add **Image 1** – the photo to change. Drop it on the composer or click the image chip.
2. Optionally add **Image 2** and **Image 3** as references. Call them "image 1", "image 2", "image 3" in your text,
   and say what you take from each one.
3. Describe **the change, not the whole picture**, and say what must stay the same.
4. **Size** sets the size of the result: image 1 is scaled to it (on the model's 32 px grid). References are kept
   small (1 MP) – they only need to show the person or object.
5. Click **Edit**.

**Snapback** (on by default) puts back every pixel the edit did not change, so the picture does not slowly drift
when you edit it several times in a row. A very subtle change over the whole picture (a light restyle) can be
partly undone by it – switch it off for that.

**Only change** takes one word – `jacket`, `face`, `sky`, `car` – and SAM3 finds that area in image 1. The edit then
only lands inside it; everything outside stays the original photo. Look at the area under **Mask** at the top of
the result. Leave the field empty to let the edit reach the whole picture.

**Recipes** fill in a starting instruction for typical jobs: change clothing, replace a person, person + background
+ pose, face swap, a product on a person. Adjust the wording to your pictures.

**Keep editing** (top bar) makes the current result the new image 1, so you can stack changes one by one. One
change per run works better than three at once.

## New canvas

Like Edit, but the result gets the **Shape** and **Size** you choose instead of image 1's. Use it to change the
aspect ratio, continue a scene beyond its edges or make a poster with room for text. Snapback is not used here
because the sizes differ.

## Results

Each result appears in the sidebar while the app is open; click one to look at it again. At the top:

- **Result**, **Before / after** (drag across the picture), **Mask** and **Caption**.
- **Save** downloads the picture. Results are not kept when the app closes.

The same **Seed** with the same input gives the same picture; the dice pick a new one.

## Tips

- Name what stays: "Keep her face, hands, hair and the background unchanged."
- For text, say where it sits: "the headline “LATE BLUE” across the top in a bold condensed font".
- Faces and products from a reference work best when that reference shows them large and sharp.
- If the result ignores a reference, mention it more concretely ("the red leather bag from image 2").

## When something goes wrong

- *"This ComfyUI lacks the Ideogram 4.6 nodes"* – ComfyUI is older than 0.48. Update it.
- *"ComfyUI is missing models"* – open **Models & nodes**; for the gated Ideogram files check your Hugging Face
  access and `HF_TOKEN`.
- *"Only change needs the ComfyUI-RMBG nodes"* – install the pack under **Models & nodes**, or leave the field
  empty.
- *"The magic prompt returned no valid JSON"* – try another seed, or switch the magic prompt off.
- *ComfyUI stopped while working* – most likely out of memory; try a smaller **Size**, fewer references, or the
  int8 files. The ComfyUI log (Settings) has the details.

## Licences

- **Ideogram 4.6 Dev** (model and magic prompt LoRA): Ideogram Non-Commercial Model Agreement. Commercial use only
  while you and your affiliates make less than US$1 million revenue a year, never as a hosted service or API. You own
  your outputs but may not use them to train competing models.
- **Qwen3-VL** text encoder and **FLUX.2 VAE**: Apache-2.0.
- **ComfyUI-RMBG**: GPL-3.0; the **SAM3** model it downloads: Meta's SAM License.

The app shows these terms and asks you to confirm them before anything is downloaded.

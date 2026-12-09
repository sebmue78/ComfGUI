# Replacer – guide

Change one frame of a video, and the whole clip follows. You edit a single still with **Qwen Image 2.1**, then
**H3 Ripple** or **Viggle Remake** carries that change through every frame of a short shot.

Typical uses: a new jacket colour, a different background, swapping a person for another character, adding an
object that should stay in place while the camera or the person moves.

## Before you start

The Replacer needs a running ComfyUI with an **NVIDIA GPU with at least 12 GB VRAM**. On a Mac, connect to ComfyUI
on another computer (for example a PC with an RTX 3090) under **Settings** in the sidebar.

Without a reachable ComfyUI the tab runs in **demo mode** (a "Demo – no GPU" badge at the top). You can click
through everything, but the results are only a colour filter on the original clip.

Open **Models & nodes** at the bottom of the Replacer's list in the sidebar:

1. **GPU** – pick the profile that matches your card. The app suggests one (✓) from what ComfyUI reports.
   - *16–24 GB* (RTX 3090 / 4090): int8 model files.
   - *RTX 50*: a smaller NVFP4 text encoder.
   - *12 GB*: a GGUF Q4 Viggle model; start ComfyUI with `--reserve-vram 8`.
2. **Custom nodes and models** – the lists mark what ComfyUI already has (✓) and what is missing (✗).
   - With the ComfyUI the app installed itself, use **Install what's missing**: confirm that you trust the node
     sources, then read and confirm the licences before the models download. Downloads are large (roughly
     60–100 GB for everything) and resume if they are interrupted.
   - With your own or a remote ComfyUI, the app shows for each missing part where it belongs, a direct link
     and commands to copy (**Copy commands**). Restart ComfyUI afterwards.
3. **Fast INT8 attention** is experimental. Leave it off unless you want to test it.
4. **Faster rendering with sparse attention** makes Ripple and Viggle skip part of the video attention (15 %
   budget, fuller at the start). It saves time on longer shots but can change details or motion slightly; text,
   reference and audio stay untouched. Leave it off for the most faithful result.
5. **Lower VRAM with H3 Memory Optimization** runs the same computation in smaller pieces. It is experimental and
   off by default: on an RTX 3090 under Windows it crashed ComfyUI on the first render step. Only turn it on if
   rendering runs out of VRAM without it. If ComfyUI stops while rendering, turn the experimental options off
   again.

You only need the models for the method you use: Qwen is always needed, then Ripple, Viggle or both.

## Step by step

### 1 · Open a video

Drag a video (mp4, mov, webm) onto the tab, or click **Choose video**. **Sample video** loads a short clip to try
things out. Each video becomes a project in the sidebar; a ✓ means it has a rendered result, *1/2* means the frame
is edited but not yet rendered.

Projects live only while the app is open. Download results you want to keep.

### 2 · Pick the shot and the frame

The timeline under the player shows the clip as a film strip.

- The **framed box** is the *shot window*: the part of the clip that will be regenerated (about 5 seconds by
  default). Drag it to move it. Its length is set with **Window** in the composer.
- The **dot** is the frame you will edit. Drag it inside the window. Pick a frame where the thing you want to
  change is clearly visible – not blurred, not half out of the picture.
- Click anywhere else on the strip to look at a frame.

The line below the timeline shows the window's time range, its length in frames and which frame is marked.

### 3 · Edit the frame

Type what should change, in English, and click **Edit frame** (or press Ctrl/⌘ + Enter).

- Say what changes **and** what stays: *"Change only the jacket colour to navy blue. Keep the person, pose, light
  and background."*
- **Reference image** (optional): for a character or outfit swap, add a picture of the new character or the
  outfit. Drag it onto the composer or click the chip.
- **Resolution**: the picture area H3 renders at later. Start with **0.25 MP**; go higher only with enough VRAM.

Check the result in the **Frame** view: drag across the picture to compare original and edit. Not happy? Change the
text and edit again, or click **Redo** for another attempt with the same text. When it looks right, click
**Continue to video**.

If you move the window or the dot after editing, the edit no longer fits and has to be made again.

### 4 · Render the video

Choose the method:

| Method | Best for |
|---|---|
| **H3 Ripple** | Backgrounds, outfits, colours – changes where faces and the person should stay as they are. |
| **Viggle Remake** | Swapping a character, or objects that must stay consistent through movement. |
| **Compare both** | Renders both one after the other from the same edited frame and shows them side by side. |

Viggle also needs a short description, in English:

- **Who is in the original** – *"a man in a red shirt"*
- **What happens in the clip** (optional) – *"walks across the meadow and waves"*
- **What the new character looks like** – describe it as it appears in your edited frame: *"a knight in silver
  armour with a blue cape and a plumed helmet"*

From these the app writes Viggle's six-part prompt. Open **Viggle prompt** to read or edit it by hand.

More Viggle options:

- **Viggle resolution**: 480p (832×480) or 736p (1280×736). At 736p with int8 files on 24 GB, keep the window at
  124 frames or fewer.
- **New Viggle variant** renders Viggle again with a new seed. Ripple keeps its seed so edits stay comparable.
- Viggle needs a window between **90 and 345 frames** (3.75–14.4 s at 24 fps). If it is shorter, go back to
  step 1 and lengthen **Window**.

Click **Render video**. The progress bar shows what is running; the ■ button cancels.

### 5 · Look at the results

The buttons at the top switch the view:

- **Original** – the source clip.
- **Frame** – the edited frame next to the original.
- **Ripple** / **Viggle** – one result next to the original.
- **Compare** – original, Ripple and Viggle side by side.

## Tips

- Keep shots short at first. A 5-second window at 0.25 MP is the quickest way to see whether an idea works.
- A good edited frame is most of the result. Spend your attempts in step 3, not in step 4.
- Ripple holds faces and identity well; Viggle follows motion better when the shape of the character changes.
- Slow, steady movement works better than fast cuts. Pick a window without a cut in it.

## When something goes wrong

- **"Demo – no GPU" stays on** – ComfyUI is not reachable. Check the status dot at the bottom of the sidebar and
  the address under **Settings**. A remote ComfyUI has to be started with `--listen`.
- **Missing models or nodes** – open **Models & nodes**; it lists exactly what ComfyUI lacks.
- **Out of memory** – lower **Resolution**, shorten **Window**, use 480p for Viggle, or switch to the 12 GB profile.
- **"Window or frame changed – edit the frame again"** – the edited frame belongs to the old window or dot. Click
  **Edit frame** again.

## Licences

The H3 models, Viggle Remake and H3 Ripple fall under the **MiniMax H3 Community License**; check its terms before
any commercial use. Qwen Image 2.1 has its own licence in Qwen's repository. **Models & nodes** shows each licence
with a link, and the app asks you to confirm before downloading.

Workflow idea: AmberNova Studio ("Ripple vs Viggle"). Graphs based on the MIT example from
[WepeNerd/ComfyUI-WepeNerd](https://github.com/WepeNerd/ComfyUI-WepeNerd) and the workflows from
[Viggle/Viggle-Remake](https://huggingface.co/Viggle/Viggle-Remake). H3 speed-up:
[Zironic/H3-Optimizations](https://github.com/Zironic/H3-Optimizations) (the repository states no licence).

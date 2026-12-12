// CGUI.ideogram: create and edit images with Ideogram 4.6 Dev. One composer for three jobs – create from text,
// edit a photo (up to two more images as references, optionally only inside a mask SAM3 finds from a word) and
// a new canvas (other shape, extended scene). Results stay in the sidebar while the app is open.

import { AlertCircle, Dices, Download, ImagePlus, Pencil, Plus, SlidersHorizontal, Sparkles, Square, Wand2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Progress } from "../../../src/comfy/comfy";
import type { TabContext } from "../../../src/shell/tabContext";
import { profileKey } from "../../../src/shell/tabFormat";
import { Mark } from "../../../src/ui/Mark";
import { Setup } from "./components/Setup";
import { ComfyEngine, DemoEngine, fitPicture, sizeFor, type Engine, type Mode, type Picture, type Profile, type RunResult } from "./lib/engine";

const SETTINGS_KEY = "comfgui.ideogram";
type Settings = { profile: Profile; magic: boolean; snapback: boolean };

function loadSettings(): Settings {
  const base: Settings = { profile: "int8", magic: true, snapback: true };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") };
  } catch {
    return base;
  }
}

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "create", label: "Create", hint: "A new image from text" },
  { id: "edit", label: "Edit", hint: "Change a photo – the rest stays as it is" },
  { id: "canvas", label: "New canvas", hint: "Other shape, extended scene, added text" },
];
const ASPECTS = ["1:1", "4:5", "3:4", "2:3", "9:16", "5:4", "4:3", "3:2", "16:9", "21:9"];
const SIZES = [1, 2, 4];
const ROLES = ["edited", "reference", "reference"];
const REF_MP = 1; // references cost tokens: keep them small

/** Starting points for typical jobs (the wording is a suggestion – name the images as "image 1", "image 2" …). */
const RECIPES: { label: string; images: number; mask?: string; prompt: string }[] = [
  { label: "Change clothing (mask)", images: 1, mask: "jacket", prompt: "Change the jacket to a dark green wool coat. Keep the face, hands, hair and the background unchanged." },
  { label: "Replace a person", images: 2, prompt: "Replace the person in image 1 with the person from image 2, in exactly the same pose. Keep the background, the light and the camera angle of image 1." },
  { label: "Person + background + pose", images: 3, prompt: "Place the person from image 2 into the scene of image 1, in the pose of the person in image 3. Keep the background, the light and the framing of image 1." },
  { label: "Face swap (mask)", images: 2, mask: "face", prompt: "Give the person in image 1 the face of the person in image 2: eyes, nose, mouth and smile. Keep the hair, clothes, pose, background and colour look of image 1." },
  { label: "Product on a person", images: 2, prompt: "The person in image 1 holds the bag from image 2 in their hand, life-size and fully in frame. Keep their face, clothes, pose and the background unchanged." },
];

type Slot = { file: Blob; name: string; pic: Picture };
type Item = { id: string; mode: Mode; prompt: string; before?: Picture; result: RunResult; createdAt: number };
type View = "result" | "compare" | "caption" | "mask";

function BeforeAfter({ before, after, filter }: { before: string; after: string; filter?: string }) {
  const [x, setX] = useState(50);
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.type === "pointermove" && e.buttons !== 1) return;
    const r = e.currentTarget.getBoundingClientRect();
    setX(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)));
  };
  return (
    <div className="compare" onPointerDown={move} onPointerMove={move}>
      <img src={before} alt="Before" draggable={false} />
      <img className="after" src={after} alt="After" draggable={false} style={{ clipPath: `inset(0 0 0 ${x}%)`, filter }} />
      <div className="handle" style={{ left: `${x}%` }} />
      <span className="tag lbl l">Before</span>
      <span className="tag lbl r">After</span>
    </div>
  );
}

export default function IdeogramTab({ ctx }: { ctx: TabContext }) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [mode, setMode] = useState<Mode>("create");
  const [prompt, setPrompt] = useState("");
  const [seed, setSeed] = useState(42);
  const [aspect, setAspect] = useState("2:3");
  const [mp, setMp] = useState(2);
  const [mask, setMask] = useState("");
  const [slots, setSlots] = useState<(Slot | null)[]>([null, null, null]);
  const [items, setItems] = useState<Item[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [view, setView] = useState<View>("result");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [drag, setDrag] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingSlot = useRef(0);

  const engine: Engine = useMemo(() => (ctx.comfy ? new ComfyEngine(ctx.comfy) : new DemoEngine()), [ctx.comfy]);
  const current = items.find((x) => x.id === currentId) ?? null;
  const filled = slots.filter((s): s is Slot => !!s);
  const needsImage = mode !== "create";
  const busy = !!progress;

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      localStorage.setItem(profileKey(ctx.tab.manifest.id), settings.profile); // the shell sets the tab up for this profile
      window.dispatchEvent(new Event("comfgui-profile"));
    } catch {
      /* storage blocked */
    }
  }, [settings, ctx.tab.manifest.id]);

  // image 1 of an edit is the canvas: scale it to the chosen size; references (and image 1 of a new canvas) stay small
  const mpFor = (i: number, m: Mode) => (i === 0 && m === "edit" ? mp : REF_MP);
  useEffect(() => {
    let live = true;
    Promise.all(
      slots.map(async (s, i) => {
        if (!s) return s;
        const want = mpFor(i, mode);
        const have = (s.pic.width * s.pic.height) / (1024 * 1024);
        if (Math.abs(have - want) / want < 0.08) return s;
        return { ...s, pic: await fitPicture(s.file, want, 32, s.name) };
      }),
    ).then((next) => live && next.some((s, i) => s !== slots[i]) && setSlots(next));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, mp, slots]);

  const addImage = async (file: Blob | undefined | null, name = "image.png", at?: number) => {
    if (!file || !file.type.startsWith("image/")) return setError("Please choose an image file (png, jpg, webp).");
    setError(null);
    const i = at ?? slots.findIndex((s) => !s);
    if (i < 0) return setError("Three images at most – remove one first.");
    try {
      const pic = await fitPicture(file, mpFor(i, mode), 32, name);
      setSlots((s) => s.map((x, j) => (j === i ? { file, name, pic } : x)));
      if (mode === "create") setMode("edit");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const removeImage = (i: number) => setSlots((s) => [...s.filter((_, j) => j !== i), null]);

  /** Put a result in as image 1, to make the next change on top of it. */
  const keepEditing = async (it: Item) => {
    const blob = await (await fetch(it.result.url)).blob();
    await addImage(blob, `result_${it.id.slice(0, 6)}.png`, 0);
    setMode("edit");
    setCurrentId(null); // the stage shows the new image 1
    setPrompt("");
    setMask("");
  };

  const applyRecipe = (label: string) => {
    const r = RECIPES.find((x) => x.label === label);
    if (!r) return;
    setPrompt(r.prompt);
    setMask(r.mask ?? "");
    setMode("edit");
    if (filled.length < r.images) setError(`This one uses ${r.images} images – add ${r.images - filled.length} more.`);
  };

  const size = mode === "edit" && filled[0] ? { width: filled[0].pic.width, height: filled[0].pic.height } : sizeFor(aspect, mp);
  const ready = !!prompt.trim() && (!needsImage || filled.length > 0) && !busy;

  const run = async () => {
    if (!ready) return;
    abort.current = new AbortController();
    setError(null);
    const before = needsImage ? filled[0].pic : undefined;
    try {
      const result = await engine.run(
        {
          mode,
          profile: settings.profile,
          prompt: prompt.trim(),
          magic: settings.magic,
          seed,
          ...size,
          images: needsImage ? filled.map((s) => s.pic) : [],
          snapback: settings.snapback,
          mask: mode === "edit" ? mask : undefined,
        },
        setProgress,
        abort.current.signal,
      );
      const it: Item = { id: crypto.randomUUID(), mode, prompt: prompt.trim(), before, result, createdAt: Date.now() };
      setItems((xs) => [it, ...xs]);
      setCurrentId(it.id);
      setView(mode === "edit" ? "compare" : "result");
    } catch (e) {
      const msg = (e as Error).message;
      if (msg !== "Cancelled")
        setError(msg === "No connection to ComfyUI" ? "ComfyUI stopped while working – probably a crash or out of memory. The ComfyUI log (Settings) has the details." : msg);
    } finally {
      setProgress(null);
    }
  };

  // what the stage shows: the chosen result, else the image to edit, else the welcome
  const views: { id: View; label: string; enabled: boolean }[] = current
    ? [
        { id: "result", label: "Result", enabled: true },
        { id: "compare", label: "Before / after", enabled: current.mode === "edit" && !!current.before },
        { id: "mask", label: "Mask", enabled: !!current.result.maskUrl },
        { id: "caption", label: "Caption", enabled: !!current.result.caption },
      ]
    : [];

  let body: React.ReactNode;
  if (current) {
    const r = current.result;
    const v = views.find((x) => x.id === view)?.enabled ? view : "result";
    if (v === "compare" && current.before) body = <BeforeAfter before={current.before.url} after={r.url} filter={r.demoFilter} />;
    else if (v === "mask" && r.maskUrl) body = <img className="media" src={r.maskUrl} alt="Mask" />;
    else if (v === "caption" && r.caption)
      body = (
        <div className="caption-view">
          <pre>{prettyCaption(r.caption)}</pre>
          <button
            className="btn ghost small"
            onClick={() => {
              setPrompt(r.caption!);
              setSettings((s) => ({ ...s, magic: false }));
            }}
            title="Put this caption into the prompt and switch the magic prompt off, to change it word for word"
          >
            <Pencil size={14} /> Edit this caption yourself
          </button>
        </div>
      );
    else body = <img className="media" src={r.url} alt="Result" style={{ filter: r.demoFilter }} />;
  } else if (needsImage && filled[0]) {
    body = (
      <div className="media-wrap">
        <img className="media" src={filled[0].pic.url} alt="Image 1" />
        <span className="tag">Image 1 · {mode === "edit" ? "will be edited" : "reference"}</span>
      </div>
    );
  } else {
    body = (
      <div className="drop">
        <Mark size={40} />
        <h1>Create or edit an image</h1>
        <p>Write what you want to see – or drop a photo and say in one sentence what should change. Ideogram 4.6 keeps the rest as it is.</p>
        <div className="row">
          <button className="btn primary" onClick={() => ((pendingSlot.current = 0), fileInput.current?.click())}>
            <ImagePlus size={15} /> Choose a photo
          </button>
        </div>
        <div className="how">
          <div>
            <b>Create</b>A short idea is enough: the magic prompt turns it into the detailed caption the model reads.
          </div>
          <div>
            <b>Edit</b>Image 1 is changed; images 2 and 3 show who or what to bring in. A word under “Only change” limits the edit to that area.
          </div>
          <div>
            <b>New canvas</b>Another shape for the same scene – extend it, make a poster, add text.
          </div>
        </div>
        {ctx.openGuide && (
          <button className="linkish" onClick={ctx.openGuide}>
            Read the full guide
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="tab-body">
      {ctx.active &&
        ctx.sidebar &&
        createPortal(
          <>
            <div className="side-label">Ideogram</div>
            <nav className="side-nav">
              <button className={`side-item ${!current ? "on" : ""}`} onClick={() => setCurrentId(null)}>
                <Plus size={17} /> New image
              </button>
            </nav>
            <div className="side-list">
              {items.length === 0 && <div className="side-empty">No images yet.</div>}
              {items.map((x) => (
                <button key={x.id} className={`side-item ${x.id === currentId ? "on" : ""}`} onClick={() => (setCurrentId(x.id), setView(x.mode === "edit" ? "compare" : "result"))} title={x.prompt}>
                  <img className="side-thumb" src={x.result.url} alt="" style={{ filter: x.result.demoFilter }} />
                  <span className="grow">{x.prompt}</span>
                </button>
              ))}
              <button className="side-item" onClick={() => setSetupOpen(true)}>
                <SlidersHorizontal size={16} /> Models &amp; nodes
              </button>
            </div>
          </>,
          ctx.sidebar,
        )}

      <main className="workspace">
        <div className="topbar">
          <span className="title">{current ? current.prompt : "Ideogram 4.6 – create and edit images"}</span>
          <span className="spacer" />
          {current && (
            <>
              <div className="seg">
                {views.map((v) => (
                  <button key={v.id} className={view === v.id ? "on" : ""} disabled={!v.enabled} onClick={() => setView(v.id)}>
                    {v.label}
                  </button>
                ))}
              </div>
              <button className="btn ghost small" onClick={() => keepEditing(current)} disabled={busy} title="Use this result as image 1 and change something else">
                <Wand2 size={14} /> Keep editing
              </button>
              <a className="btn ghost small" href={current.result.url} download={`ideogram_${current.id.slice(0, 8)}.png`}>
                <Download size={14} /> Save
              </a>
            </>
          )}
          {engine.demo && <span className="pill demo">Demo – no GPU</span>}
        </div>

        <div className="stage">
          <div className="stage-frame">{body}</div>
          <div className="stage-meta">
            {progress ? (
              <div className="progress">
                <span className="label">{progress.label}</span>
                <span className="bar">
                  <i style={{ width: `${(progress.value / Math.max(1, progress.max)) * 100}%` }} />
                </span>
                <button className="icon-btn" onClick={() => abort.current?.abort()} title="Cancel">
                  <Square size={13} fill="currentColor" />
                </button>
              </div>
            ) : error ? (
              <div className="error">
                <AlertCircle size={15} /> {error}
              </div>
            ) : (
              <>
                <b>
                  {size.width} × {size.height}
                </b>{" "}
                · 12 steps · {settings.profile === "bf16" ? "bf16" : "int8"} models
              </>
            )}
          </div>
        </div>

        <div className="composer-wrap">
          <div
            className={`composer ${drag ? "drag" : ""}`}
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files[0];
              if (f) addImage(f, f.name);
            }}
          >
            <div className="composer-row">
              <div className="seg">
                {MODES.map((m) => (
                  <button key={m.id} className={mode === m.id ? "on" : ""} onClick={() => setMode(m.id)} title={m.hint}>
                    {m.label}
                  </button>
                ))}
              </div>
              <span className="hint">{MODES.find((m) => m.id === mode)?.hint}</span>
              <span className="spacer" />
              {mode === "edit" && (
                <label className="chip" title="Ready-made instructions for typical jobs" style={{ flex: "none" }}>
                  Recipes
                  <select value="" onChange={(e) => applyRecipe(e.target.value)}>
                    <option value="" disabled>
                      choose …
                    </option>
                    {RECIPES.map((r) => (
                      <option key={r.label}>{r.label}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {needsImage && (
              <div className="composer-row">
                {slots.map((s, i) =>
                  s ? (
                    <span className="chip" key={i} title={`${s.pic.width} × ${s.pic.height}`}>
                      <img src={s.pic.url} alt="" />
                      Image {i + 1} <span className="muted">{i === 0 && mode === "edit" ? ROLES[0] : ROLES[1]}</span>
                      <button onClick={() => removeImage(i)} aria-label={`Remove image ${i + 1}`}>
                        <X size={13} />
                      </button>
                    </span>
                  ) : i === filled.length ? (
                    <button className="chip" key={i} onClick={() => ((pendingSlot.current = i), fileInput.current?.click())}>
                      <ImagePlus size={14} /> Image {i + 1} <span className="muted">{i === 0 ? "required" : "optional"}</span>
                    </button>
                  ) : null,
                )}
              </div>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) addImage(f, f.name, Math.min(pendingSlot.current, filled.length));
                e.target.value = "";
              }}
            />

            <textarea
              className="prompt"
              rows={2}
              placeholder={
                mode === "create"
                  ? "A short idea, e.g. “A poster for a jazz night with the headline “LATE BLUE”, a saxophone player in a spotlight” – words to print in quotes"
                  : mode === "edit"
                    ? "What should change? Say what must stay the same, e.g. “Change the background to a greenhouse. Keep the woman, her pose and her sweater.”"
                    : "How the new canvas should look, e.g. “Make this a tall poster: continue the sky above, add the headline “GOLDEN HOUR” at the top.”"
              }
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) run();
              }}
            />

            <div className="composer-row">
              {mode !== "edit" && (
                <label className="chip" title="Shape of the new image">
                  Shape
                  <select value={aspect} onChange={(e) => setAspect(e.target.value)}>
                    {ASPECTS.map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </label>
              )}
              <label className="chip" title={mode === "edit" ? "Size of the result – image 1 is scaled to it" : "Size of the result"}>
                Size
                <select value={mp} onChange={(e) => setMp(+e.target.value)}>
                  {SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s} MP
                    </option>
                  ))}
                </select>
              </label>
              {mode === "edit" && (
                <label className="chip" title="A word for what may change (SAM3 finds it in image 1, e.g. jacket, face, sky). Everything outside stays the original. Empty = the whole picture.">
                  Only change
                  <input className="chip-input" value={mask} placeholder="e.g. jacket" onChange={(e) => setMask(e.target.value)} />
                </label>
              )}
              <label className="chip" title="Rewrites your text into the JSON caption the model was trained on. Off: your text (or JSON) goes in word for word.">
                <input type="checkbox" checked={settings.magic} onChange={(e) => setSettings((s) => ({ ...s, magic: e.target.checked }))} />
                Magic prompt
              </label>
              {mode === "edit" && !mask.trim() && (
                <label className="chip" title="Puts back every pixel the edit did not change, so nothing drifts – also over several edits in a row">
                  <input type="checkbox" checked={settings.snapback} onChange={(e) => setSettings((s) => ({ ...s, snapback: e.target.checked }))} />
                  Snapback
                </label>
              )}
              <label className="chip" title="Same seed + same input = same picture">
                Seed
                <input className="chip-input num" type="number" min={0} value={seed} onChange={(e) => setSeed(Math.max(0, Math.floor(+e.target.value || 0)))} />
                <button onClick={() => setSeed(Math.floor(Math.random() * 2 ** 31))} aria-label="Random seed" title="Random seed">
                  <Dices size={14} />
                </button>
              </label>
              <span className="spacer" />
              <button className="btn primary" disabled={!ready} onClick={run} title="Ctrl/⌘ + Enter">
                <Sparkles size={15} /> {mode === "create" ? "Create" : mode === "edit" ? "Edit" : "Create canvas"}
              </button>
            </div>
          </div>
        </div>
      </main>

      {setupOpen && <Setup ctx={ctx} profile={settings.profile} onProfile={(p) => setSettings((s) => ({ ...s, profile: p }))} onClose={() => setSetupOpen(false)} />}
    </div>
  );
}

/** The magic prompt's minified JSON, readable. */
function prettyCaption(c: string): string {
  try {
    return JSON.stringify(JSON.parse(c), null, 2);
  } catch {
    return c;
  }
}

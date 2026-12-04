import { ArrowRight, ChevronDown, ChevronUp, Clapperboard, Dices, ImagePlus, Sparkles, X } from "lucide-react";
import { useRef, useState } from "react";
import { FPS, VIGGLE_MAX_FRAMES, VIGGLE_MIN_FRAMES } from "../lib/manifest";
import { sameKey, shotKey, viggleFits, windowFrames, type Choice, type Project } from "../lib/project";
import { buildViggle } from "../lib/vigglePrompt";

type Props = {
  p: Project;
  busy: boolean;
  update: (patch: Partial<Project>) => void;
  onEdit: () => void;
  onRender: () => void;
};

const CHOICES: { id: Choice; label: string }[] = [
  { id: "ripple", label: "H3 Ripple" },
  { id: "viggle", label: "Viggle Remake" },
  { id: "both", label: "Compare both" },
];

export function vigglePromptOf(p: Project) {
  return p.vigglePrompt ?? buildViggle(p.viggle, windowFrames(p), p.marker);
}

/** The one place to type and start things, like Kokon's composer. Step 1 edits the frame, step 2 renders. */
export function Composer({ p, busy, update, onEdit, onRender }: Props) {
  const refInput = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const editFresh = !!p.edited && sameKey(p.edited.key, shotKey(p));
  const wantsViggle = p.choice !== "ripple";
  const viggleOk = viggleFits(p);

  const setReference = (file?: File | null) => {
    if (!file || !file.type.startsWith("image/")) return;
    update({ reference: { file, url: URL.createObjectURL(file) } });
  };

  const steps = (
    <div className="steps">
      <button className={`${p.step === "edit" ? "on" : ""} ${editFresh ? "done" : ""}`} onClick={() => update({ step: "edit", view: editFresh ? "frame" : "original" })}>
        <span className="n">1</span> Edit frame
      </button>
      <ArrowRight size={12} />
      <button className={p.step === "render" ? "on" : ""} disabled={!editFresh} onClick={() => update({ step: "render" })}>
        <span className="n">2</span> Render video
      </button>
      <span className="spacer" style={{ flex: 1 }} />
      {p.step === "edit" && p.edited && !editFresh && <span className="hint">Window or frame changed – edit the frame again</span>}
    </div>
  );

  if (p.step === "edit") {
    return (
      <div
        className={`composer ${drag ? "drag" : ""}`}
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          setReference(e.dataTransfer.files[0]);
        }}
      >
        {steps}
        <textarea
          className="prompt"
          rows={2}
          placeholder="What should change in the marked frame? e.g. “Change only the jacket colour to navy blue. Keep the person, pose, light and background.”"
          value={p.instruction}
          onChange={(e) => update({ instruction: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && p.instruction.trim() && !busy) onEdit();
          }}
        />
        <div className="composer-row">
          {p.reference ? (
            <span className="chip">
              <img src={p.reference.url} alt="" />
              Reference image
              <button onClick={() => update({ reference: undefined })} aria-label="Remove reference image">
                <X size={13} />
              </button>
            </span>
          ) : (
            <button className="chip" onClick={() => refInput.current?.click()} title="For a character or outfit swap: a picture of the new character or outfit">
              <ImagePlus size={14} /> Reference image <span className="muted">optional</span>
            </button>
          )}
          <input ref={refInput} type="file" accept="image/*" hidden onChange={(e) => setReference(e.target.files?.[0])} />
          <label className="chip" title="Length of the shot window. Viggle needs 3.75–14.4 s.">
            Window
            <input type="range" min={0.5} max={Math.min(VIGGLE_MAX_FRAMES / FPS, p.duration)} step={1 / FPS} value={p.seconds} onChange={(e) => update({ seconds: +e.target.value })} />
            <span className="muted">{(windowFrames(p) / FPS).toFixed(2)} s</span>
          </label>
          <label className="chip" title="Picture area H3 renders at. Little VRAM: start at 0.25 MP.">
            Resolution
            <select value={p.megapixels} onChange={(e) => update({ megapixels: +e.target.value })}>
              <option value={0.25}>0.25 MP</option>
              <option value={0.5}>0.5 MP</option>
              <option value={1}>1 MP</option>
            </select>
          </label>
          <span className="spacer" />
          {editFresh ? (
            <>
              <button className="btn ghost" disabled={busy || !p.instruction.trim()} onClick={onEdit} title="Edit again with the same instruction">
                <Sparkles size={15} /> Redo
              </button>
              <button className="btn primary" onClick={() => update({ step: "render" })}>
                Continue to video <ArrowRight size={15} />
              </button>
            </>
          ) : (
            <button className="btn primary" disabled={busy || !p.instruction.trim()} onClick={onEdit}>
              <Sparkles size={15} /> Edit frame
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="composer">
      {steps}
      <div className="composer-row">
        <div className="seg">
          {CHOICES.map((c) => (
            <button key={c.id} className={p.choice === c.id ? "on" : ""} onClick={() => update({ choice: c.id })}>
              {c.label}
            </button>
          ))}
        </div>
        <span className="hint" style={{ marginLeft: 6 }}>
          {p.choice === "ripple" && "Best for backgrounds, outfits and changes where faces should stay as they are."}
          {p.choice === "viggle" && "Best for swapping a character and for objects that must hold up through motion."}
          {p.choice === "both" && "Renders both one after the other from the same frame and shows them side by side."}
        </span>
      </div>
      {wantsViggle && (
        <>
          <div className="fields">
            <label>
              Who is in the original
              <input className="field" value={p.viggle.original} placeholder="a man in a red shirt" onChange={(e) => update({ viggle: { ...p.viggle, original: e.target.value }, vigglePrompt: undefined })} />
            </label>
            <label>
              What happens in the clip (optional)
              <input className="field" value={p.viggle.action} placeholder="walks across the meadow and waves" onChange={(e) => update({ viggle: { ...p.viggle, action: e.target.value }, vigglePrompt: undefined })} />
            </label>
            <label className="wide">
              What the new character looks like (as in the edited frame)
              <input className="field" value={p.viggle.look} placeholder="a knight in silver armour with a blue cape and a plumed helmet" onChange={(e) => update({ viggle: { ...p.viggle, look: e.target.value }, vigglePrompt: undefined })} />
            </label>
          </div>
          <button className="hint" style={{ display: "inline-flex", alignItems: "center", gap: 4, alignSelf: "flex-start" }} onClick={() => setShowPrompt(!showPrompt)}>
            {showPrompt ? <ChevronUp size={13} /> : <ChevronDown size={13} />} Viggle prompt (6 sections) {p.vigglePrompt ? "· edited by hand" : "· automatic"}
          </button>
          {showPrompt && <textarea className="field" value={vigglePromptOf(p)} onChange={(e) => update({ vigglePrompt: e.target.value })} />}
          {!viggleOk && (
            <span className="hint" style={{ color: "var(--warn)" }}>
              Viggle needs a window of {VIGGLE_MIN_FRAMES}–{VIGGLE_MAX_FRAMES} frames (3.75–14.4 s). Now: {windowFrames(p)} frames – lengthen it in step 1.
            </span>
          )}
        </>
      )}
      <div className="composer-row">
        {wantsViggle && (
          <label className="chip" title="Viggle renders on fixed canvases: 832×480 or 1280×736">
            Viggle resolution
            <select value={p.shortEdge} onChange={(e) => update({ shortEdge: +e.target.value as 480 | 736 })}>
              <option value={480}>480p</option>
              <option value={736}>736p</option>
            </select>
          </label>
        )}
        {wantsViggle && (
          <button className="chip" onClick={() => update({ viggleSeed: Math.floor(Math.random() * 2 ** 31) })} title="Render Viggle with a new seed – Ripple keeps its seed so edits stay comparable">
            <Dices size={14} /> New Viggle variant
          </button>
        )}
        {wantsViggle && p.shortEdge === 736 && windowFrames(p) > 124 && (
          <span className="hint" style={{ color: "var(--warn)" }}>736p with int8 on 24 GB: at most 124 frames</span>
        )}
        <span className="spacer" />
        <button className="btn primary" disabled={busy || !editFresh || (wantsViggle && !viggleOk)} onClick={onRender}>
          <Clapperboard size={15} /> Render video
        </button>
      </div>
    </div>
  );
}

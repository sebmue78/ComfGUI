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
  { id: "both", label: "Beide vergleichen" },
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
        <span className="n">1</span> Frame bearbeiten
      </button>
      <ArrowRight size={12} />
      <button className={p.step === "render" ? "on" : ""} disabled={!editFresh} onClick={() => update({ step: "render" })}>
        <span className="n">2</span> Video rendern
      </button>
      <span className="spacer" style={{ flex: 1 }} />
      {p.step === "edit" && p.edited && !editFresh && <span className="hint">Fenster oder Frame geändert – bitte neu bearbeiten</span>}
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
          placeholder="Was soll sich im markierten Frame ändern? z. B. „Change only the jacket colour to navy blue. Keep the person, pose, light and background.“"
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
              Referenzbild
              <button onClick={() => update({ reference: undefined })} aria-label="Referenzbild entfernen">
                <X size={13} />
              </button>
            </span>
          ) : (
            <button className="chip" onClick={() => refInput.current?.click()} title="Für Figuren- oder Outfit-Tausch: ein Bild der neuen Figur / des Outfits">
              <ImagePlus size={14} /> Referenzbild <span className="muted">optional</span>
            </button>
          )}
          <input ref={refInput} type="file" accept="image/*" hidden onChange={(e) => setReference(e.target.files?.[0])} />
          <label className="chip" title="Länge des Shot-Fensters. Viggle braucht 3,75–14,4 s.">
            Fenster
            <input type="range" min={0.5} max={Math.min(VIGGLE_MAX_FRAMES / FPS, p.duration)} step={1 / FPS} value={p.seconds} onChange={(e) => update({ seconds: +e.target.value })} />
            <span className="muted">{(windowFrames(p) / FPS).toFixed(2).replace(".", ",")} s</span>
          </label>
          <label className="chip" title="Bildfläche, mit der H3 rendert. Wenig VRAM: bei 0,25 MP anfangen.">
            Auflösung
            <select value={p.megapixels} onChange={(e) => update({ megapixels: +e.target.value })}>
              <option value={0.25}>0,25 MP</option>
              <option value={0.5}>0,5 MP</option>
              <option value={1}>1 MP</option>
            </select>
          </label>
          <span className="spacer" />
          {editFresh ? (
            <>
              <button className="btn ghost" disabled={busy || !p.instruction.trim()} onClick={onEdit} title="Mit derselben Anweisung neu bearbeiten">
                <Sparkles size={15} /> Neu
              </button>
              <button className="btn primary" onClick={() => update({ step: "render" })}>
                Weiter zum Video <ArrowRight size={15} />
              </button>
            </>
          ) : (
            <button className="btn primary" disabled={busy || !p.instruction.trim()} onClick={onEdit}>
              <Sparkles size={15} /> Frame bearbeiten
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
          {p.choice === "ripple" && "Am besten für Hintergrund, Outfit und Änderungen, bei denen Gesichter bleiben sollen."}
          {p.choice === "viggle" && "Am besten für Figurentausch und Objekte, die durch Bewegung hindurch bleiben sollen."}
          {p.choice === "both" && "Rendert beide nacheinander mit demselben Frame und zeigt sie nebeneinander."}
        </span>
      </div>
      {wantsViggle && (
        <>
          <div className="fields">
            <label>
              Wer ist im Original zu sehen (Englisch)
              <input className="field" value={p.viggle.original} placeholder="a man in a red shirt" onChange={(e) => update({ viggle: { ...p.viggle, original: e.target.value }, vigglePrompt: undefined })} />
            </label>
            <label>
              Was passiert im Clip (optional)
              <input className="field" value={p.viggle.action} placeholder="walks across the meadow and waves" onChange={(e) => update({ viggle: { ...p.viggle, action: e.target.value }, vigglePrompt: undefined })} />
            </label>
            <label className="wide">
              So sieht die neue Figur aus (wie im bearbeiteten Frame)
              <input className="field" value={p.viggle.look} placeholder="a knight in silver armour with a blue cape and a plumed helmet" onChange={(e) => update({ viggle: { ...p.viggle, look: e.target.value }, vigglePrompt: undefined })} />
            </label>
          </div>
          <button className="hint" style={{ display: "inline-flex", alignItems: "center", gap: 4, alignSelf: "flex-start" }} onClick={() => setShowPrompt(!showPrompt)}>
            {showPrompt ? <ChevronUp size={13} /> : <ChevronDown size={13} />} Viggle-Prompt (6 Abschnitte) {p.vigglePrompt ? "· von Hand geändert" : "· automatisch"}
          </button>
          {showPrompt && <textarea className="field" value={vigglePromptOf(p)} onChange={(e) => update({ vigglePrompt: e.target.value })} />}
          {!viggleOk && (
            <span className="hint" style={{ color: "var(--warn)" }}>
              Viggle braucht ein Fenster von {VIGGLE_MIN_FRAMES}–{VIGGLE_MAX_FRAMES} Frames (3,75–14,4 s). Jetzt: {windowFrames(p)} Frames – in Schritt 1 verlängern.
            </span>
          )}
        </>
      )}
      <div className="composer-row">
        {wantsViggle && (
          <label className="chip" title="Viggle rendert auf festen Leinwänden: 832×480 oder 1280×736">
            Viggle-Auflösung
            <select value={p.shortEdge} onChange={(e) => update({ shortEdge: +e.target.value as 480 | 736 })}>
              <option value={480}>480p</option>
              <option value={736}>736p</option>
            </select>
          </label>
        )}
        {wantsViggle && (
          <button className="chip" onClick={() => update({ viggleSeed: Math.floor(Math.random() * 2 ** 31) })} title="Viggle mit neuem Seed rendern – Ripple bleibt fest, damit Bearbeitungen vergleichbar bleiben">
            <Dices size={14} /> Neue Viggle-Variante
          </button>
        )}
        {wantsViggle && p.shortEdge === 736 && windowFrames(p) > 124 && (
          <span className="hint" style={{ color: "var(--warn)" }}>736p mit int8 auf 24 GB: höchstens 124 Frames</span>
        )}
        <span className="spacer" />
        <button className="btn primary" disabled={busy || !editFresh || (wantsViggle && !viggleOk)} onClick={onRender}>
          <Clapperboard size={15} /> Video rendern
        </button>
      </div>
    </div>
  );
}

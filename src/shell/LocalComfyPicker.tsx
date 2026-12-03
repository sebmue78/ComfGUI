// Point the app at a ComfyUI that is already installed on this computer (git checkout, portable build,
// Desktop app folder). The app finds main.py and a matching Python and starts it from there.

import { Check, FolderOpen, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { BackendConfig } from "./config";
import { host } from "./host";

export type Detected = { mainPy: boolean; python: string | null; version: string | null; comfyDir: string };

export function LocalComfyPicker({ value, onChange }: { value: BackendConfig; onChange: (b: BackendConfig) => void }) {
  const [det, setDet] = useState<Detected | null>(null);

  useEffect(() => {
    if (!value.comfyDir) return setDet(null);
    host.invoke<Detected>("comfy_detect", { dir: value.comfyDir }).then(setDet, () => setDet(null));
  }, [value.comfyDir]);

  const pick = async () => {
    const dir = await host.pickFolder("ComfyUI-Ordner wählen (enthält main.py)", value.comfyDir);
    if (!dir) return;
    const d = await host.invoke<Detected>("comfy_detect", { dir }).catch(() => null);
    // the portable build is picked one level up: use the ComfyUI folder inside it
    onChange({ ...value, comfyDir: d?.comfyDir ?? dir, python: "" });
  };

  const python = value.python || det?.python;
  return (
    <>
      <div className="conn">
        <input className="field" readOnly value={value.comfyDir ?? ""} placeholder="ComfyUI-Ordner" />
        <button className="btn ghost small" onClick={pick}>
          <FolderOpen size={14} /> Wählen
        </button>
      </div>
      {det && (
        <div className="status-line">
          {det.mainPy ? <Check size={14} color="var(--ok)" /> : <X size={14} color="var(--warn)" />}
          <span>
            {det.mainPy ? `ComfyUI gefunden${det.version ? ` (Version ${det.version})` : ""}.` : "In diesem Ordner liegt keine main.py."}{" "}
            {python ? <>Python: <code>{python}</code></> : "Kein Python gefunden – bitte unten angeben."}
          </span>
        </div>
      )}
      <label className="fields">
        <span className="wide" style={{ fontSize: 11.5, color: "var(--text-3)", fontWeight: 520 }}>
          Python (leer = automatisch: venv, .venv oder python_embeded)
        </span>
        <input className="field wide" value={value.python ?? ""} onChange={(e) => onChange({ ...value, python: e.target.value })} placeholder={det?.python ?? "Pfad zu python / python.exe"} />
      </label>
    </>
  );
}

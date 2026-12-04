// A tab's user guide (the Markdown file named in tab.json "guide"), shown over the app.

import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { Markdown } from "../ui/Markdown";
import type { InstalledTab } from "./tabFormat";
import { readGuide } from "./tabs";

export function GuideDialog({ tab, onClose }: { tab: InstalledTab; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    readGuide(tab)
      .then((t) => live && setText(t ?? "This tab has no guide."))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [tab]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog guide" role="dialog" aria-label={`${tab.manifest.name} guide`}>
        <div className="head">
          <h2>{tab.manifest.name} · Guide</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        {error ? <div className="error">Could not read the guide: {error}</div> : text === null ? <div className="status-line">Loading …</div> : <Markdown source={text} />}
      </div>
    </div>
  );
}

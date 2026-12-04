import { AlertCircle, PackagePlus, Server } from "lucide-react";
import { Mark } from "../ui/Mark";
import { TabIcon } from "../ui/TabIcon";
import { backendText, type Backend } from "./backend";
import type { InstalledTab } from "./tabFormat";

type Props = {
  tabs: InstalledTab[];
  broken: { dir: string; problems: string[] }[];
  backend: Backend;
  onOpen: (id: string) => void;
  onImport: () => void;
  onSettings: () => void;
};

/** The start page: the installed tabs as cards, the connection, and importing a new tab. */
export function HomeView({ tabs, broken, backend, onOpen, onImport, onSettings }: Props) {
  const i = backend.info;
  return (
    <div className="home">
      <div className="home-head">
        <Mark size={34} />
        <h1>ComfGUI</h1>
        <p>ComfyUI workflows as simple tabs. ComfyUI runs in the background – on this computer or on another one.</p>
      </div>

      <button className="home-conn" onClick={onSettings}>
        <span className={`dot ${backend.state === "ok" ? "ok" : backend.state === "error" ? "err" : backend.state === "off" ? "warn" : "busy"}`} />
        <span className="grow">
          <b>{backendText(backend)}</b>
          <span className="sub">
            {backend.state === "ok"
              ? [i.gpu, i.vramGb && `${i.vramGb} GB VRAM`, i.version && `ComfyUI ${i.version}`].filter(Boolean).join(" · ")
              : backend.error ?? backend.url}
          </span>
        </span>
        <Server size={16} />
      </button>

      <div className="cards">
        {tabs.map((t) => (
          <button key={t.manifest.id} className="card" onClick={() => onOpen(t.manifest.id)}>
            <span className="card-icon">
              <TabIcon name={t.manifest.icon} size={20} />
            </span>
            <b>{t.manifest.name}</b>
            <span className="sub">{t.manifest.description}</span>
            <span className="meta">
              {t.manifest.id} · {t.manifest.version}
              {t.source === "builtin" ? " · built in" : ""}
            </span>
          </button>
        ))}
        <button className="card add" onClick={onImport}>
          <span className="card-icon">
            <PackagePlus size={20} />
          </span>
          <b>Import tab</b>
          <span className="sub">Choose a folder with a tab.json. Before anything is installed you see which nodes and models it needs.</span>
        </button>
      </div>

      {broken.map((b) => (
        <div className="error" key={b.dir}>
          <AlertCircle size={15} />
          <span>
            The tab in <code>{b.dir}</code> cannot be loaded: {b.problems.join(" ")}
          </span>
        </div>
      ))}
    </div>
  );
}

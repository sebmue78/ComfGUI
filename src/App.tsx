// The ComfGUI shell: sidebar with the installed tabs, a tab bar for the open ones, settings and the
// first-run setup. Tabs stay mounted while they are open, so switching keeps their state.

import { CircleHelp, Home, PackagePlus, Settings as Cog, X } from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { backendText, useBackend } from "./shell/backend";
import { loadConfig, saveConfig, type AppConfig } from "./shell/config";
import { FirstRun } from "./shell/FirstRun";
import { GuideDialog } from "./shell/GuideDialog";
import { HomeView } from "./shell/HomeView";
import { ImportDialog } from "./shell/ImportDialog";
import { Provision } from "./shell/Provision";
import { SettingsDialog } from "./shell/SettingsDialog";
import { TabHost } from "./shell/TabHost";
import { hasGuide, listTabs } from "./shell/tabs";
import type { SetupInfo } from "./shell/Requirements";
import { host } from "./shell/host";
import type { InstalledTab } from "./shell/tabFormat";
import { TabIcon } from "./ui/TabIcon";
import { Mark } from "./ui/Mark";

export function App() {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const [tabs, setTabs] = useState<InstalledTab[]>([]);
  const [broken, setBroken] = useState<{ dir: string; problems: string[] }[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [guideFor, setGuideFor] = useState<string | null>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const backend = useBackend(cfg);

  useEffect(() => {
    loadConfig().then(setCfg);
  }, []);

  const update = useCallback((patch: Partial<AppConfig>) => {
    setCfg((c) => {
      if (!c) return c;
      const next = { ...c, ...patch };
      saveConfig(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (cfg) document.documentElement.dataset.theme = cfg.theme;
  }, [cfg?.theme]);

  const reloadTabs = useCallback(async () => {
    const r = await listTabs(cfg?.resourceDir);
    setTabs(r.tabs);
    setBroken(r.broken);
  }, [cfg?.resourceDir]);
  useEffect(() => {
    if (cfg?.setupDone) reloadTabs();
  }, [cfg?.setupDone, reloadTabs]);

  const byId = useMemo(() => new Map(tabs.map((t) => [t.manifest.id, t])), [tabs]);
  const setup: SetupInfo = useMemo(
    () => ({
      kind: cfg?.backend.kind ?? "remote",
      canInstall: host.desktop && cfg?.backend.kind === "managed" && !!cfg.resourceDir,
      resourceDir: cfg?.resourceDir,
      comfyDir: cfg?.backend.comfyDir,
      restartComfy: async () => {
        await backend.stop();
        await backend.start();
      },
    }),
    [cfg?.backend.kind, cfg?.resourceDir, cfg?.backend.comfyDir, backend.stop, backend.start],
  );
  if (!cfg) return null;
  if (!cfg.setupDone) return <FirstRun cfg={cfg} onDone={(c) => update({ ...c, setupDone: true })} />;

  const open = cfg.openTabs.filter((id) => byId.has(id));
  const active = cfg.activeTab && byId.has(cfg.activeTab) ? cfg.activeTab : null;
  const openTab = (id: string) => update({ openTabs: open.includes(id) ? open : [...open, id], activeTab: id });
  const closeTab = (id: string) => {
    const rest = open.filter((x) => x !== id);
    update({ openTabs: rest, activeTab: active === id ? (rest[rest.length - 1] ?? null) : active });
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="side-head">
          <span className="wordmark">
            <Mark size={18} />
            ComfGUI
          </span>
        </div>
        <nav className="side-nav">
          <button className={`side-item ${!active ? "on" : ""}`} onClick={() => update({ activeTab: null })}>
            <Home size={17} /> Home
          </button>
        </nav>
        <div className="side-label">Tabs</div>
        <nav className="side-nav">
          {tabs.map((t) => (
            <button key={t.manifest.id} className={`side-item ${active === t.manifest.id ? "on" : ""}`} onClick={() => openTab(t.manifest.id)}>
              <TabIcon name={t.manifest.icon} size={16} />
              <span className="grow">{t.manifest.name}</span>
              {open.includes(t.manifest.id) && active !== t.manifest.id && <span className="sub">open</span>}
            </button>
          ))}
          <button className="side-item" onClick={() => setImportOpen(true)}>
            <PackagePlus size={16} /> Import tab
          </button>
        </nav>
        {/* the active tab's own list (e.g. the replacer's projects) */}
        <div className="side-slot" ref={setSlot} />
        <div className="side-foot">
          <button className="side-item" onClick={() => setSettingsOpen(true)} title={backend.url}>
            <span className={`dot ${backend.state === "ok" ? "ok" : backend.state === "error" ? "err" : backend.state === "off" ? "warn" : "busy"}`} />
            <span className="grow">{backendText(backend)}</span>
          </button>
          <button className="side-item" onClick={() => setSettingsOpen(true)}>
            <Cog size={17} /> Settings
          </button>
        </div>
      </aside>

      <main className="workspace">
        <Provision tabs={tabs} comfy={backend.comfy} info={backend.info} setup={setup} />
        {open.length > 0 && (
          <div className="tabbar" role="tablist">
            {open.map((id) => {
              const t = byId.get(id)!;
              return (
                <div key={id} role="tab" aria-selected={active === id} className={`tabchip ${active === id ? "on" : ""}`} onClick={() => update({ activeTab: id })}>
                  <TabIcon name={t.manifest.icon} size={14} />
                  <span>{t.manifest.name}</span>
                  <button
                    className="x"
                    aria-label={`Close ${t.manifest.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(id);
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
            <span className="spacer" />
            {active && hasGuide(byId.get(active)!) && (
              <button className="btn ghost small guide-btn" onClick={() => setGuideFor(active)} title="How to use this tab">
                <CircleHelp size={15} /> Guide
              </button>
            )}
          </div>
        )}
        <div className="tab-area">
          {!active && <HomeView tabs={tabs} broken={broken} backend={backend} onOpen={openTab} onImport={() => setImportOpen(true)} onSettings={() => setSettingsOpen(true)} />}
          {open.map((id) => (
            <div key={id} className="tab-pane" hidden={active !== id}>
              <Suspense fallback={null}>
                <TabHost
                  ctx={{
                    tab: byId.get(id)!,
                    comfy: backend.comfy,
                    backend: { state: backend.state, info: backend.info },
                    active: active === id,
                    sidebar: slot,
                    theme: cfg.theme,
                    openSettings: () => setSettingsOpen(true),
                    openGuide: hasGuide(byId.get(id)!) ? () => setGuideFor(id) : undefined,
                    setup,
                  }}
                />
              </Suspense>
            </div>
          ))}
        </div>
      </main>

      {settingsOpen && (
        <SettingsDialog
          cfg={cfg}
          backend={backend}
          onChange={update}
          onRerunSetup={() => {
            setSettingsOpen(false);
            backend.stop();
            update({ setupDone: false });
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {guideFor && byId.get(guideFor) && <GuideDialog tab={byId.get(guideFor)!} onClose={() => setGuideFor(null)} />}
      {importOpen && (
        <ImportDialog
          cfg={cfg}
          tabs={tabs}
          onClose={() => setImportOpen(false)}
          onInstalled={async (id) => {
            setImportOpen(false);
            await reloadTabs();
            openTab(id);
          }}
          onRemoved={reloadTabs}
        />
      )}
    </div>
  );
}

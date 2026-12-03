// The app's own settings. In the desktop app they live in the OS config folder (config.json), in the
// browser in localStorage. What belongs to the shared resource folder is written there (comfgui.json).

import { host } from "./host";

/** managed: our own ComfyUI in the resource folder · local: an existing ComfyUI on this computer · remote: by address */
export type BackendKind = "managed" | "local" | "remote";

export type BackendConfig = {
  kind: BackendKind;
  url: string; // remote (or a local one the user starts themselves)
  port: number; // managed / local: where the app starts ComfyUI
  comfyDir?: string; // local: the ComfyUI folder (contains main.py)
  python?: string; // local: python executable; empty = detect
  extraArgs: string; // extra command-line arguments for main.py
  autostart: boolean; // start ComfyUI when the app starts
};

export type AppConfig = {
  setupDone: boolean;
  resourceDir?: string;
  backend: BackendConfig;
  theme: "light" | "dark";
  openTabs: string[];
  activeTab: string | null;
};

const KEY = "comfgui.app";

export function defaultConfig(): AppConfig {
  return {
    setupDone: !host.desktop, // the browser has nothing to install: straight to the tabs
    backend: { kind: host.desktop ? "managed" : "remote", url: "http://127.0.0.1:8188", port: 8188, extraArgs: "", autostart: true },
    theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
    openTabs: ["CGUI.replacer"],
    activeTab: "CGUI.replacer",
  };
}

function merge(raw: unknown): AppConfig {
  const base = defaultConfig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<AppConfig>;
  return { ...base, ...r, backend: { ...base.backend, ...(r.backend ?? {}) } };
}

export async function loadConfig(): Promise<AppConfig> {
  if (host.desktop) return merge(await host.invoke<unknown>("config_load").catch(() => null));
  try {
    // older prototype settings: keep the ComfyUI address
    const old = JSON.parse(localStorage.getItem("comfgui.settings") ?? "null");
    const cfg = merge(JSON.parse(localStorage.getItem(KEY) ?? "null"));
    if (old?.url && !localStorage.getItem(KEY)) cfg.backend.url = old.url;
    return cfg;
  } catch {
    return defaultConfig();
  }
}

export async function saveConfig(cfg: AppConfig): Promise<void> {
  try {
    localStorage.setItem("comfgui.theme", cfg.theme);
  } catch {
    /* storage blocked */
  }
  if (host.desktop) return void (await host.invoke("config_save", { config: cfg }).catch((e) => console.error(e)));
  try {
    localStorage.setItem(KEY, JSON.stringify(cfg));
  } catch {
    /* storage blocked */
  }
}

/** The address the app talks to for this backend. */
export const backendUrl = (b: BackendConfig) => (b.kind === "remote" ? b.url : `http://127.0.0.1:${b.port}`);

export const BACKEND_LABEL: Record<BackendKind, string> = {
  managed: "Eigenes ComfyUI (Ressourcen-Ordner)",
  local: "Vorhandenes ComfyUI auf diesem Rechner",
  remote: "ComfyUI per Adresse (z. B. Rig im Netz)",
};

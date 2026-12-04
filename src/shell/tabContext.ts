// What the shell hands to every tab. A tab talks to ComfyUI only through `comfy`; when that is null,
// ComfyUI is not reachable and a tab with a demo mode can show it.

import type { Comfy, SystemInfo } from "../comfy/comfy";
import type { BackendState } from "./backend";
import type { SetupInfo } from "./Requirements";
import type { InstalledTab } from "./tabFormat";

export type TabContext = {
  tab: InstalledTab;
  comfy: Comfy | null;
  backend: { state: BackendState; info: SystemInfo };
  active: boolean; // this tab is in front (tabs stay mounted in the background)
  sidebar: HTMLElement | null; // a slot in the app sidebar for the tab's own list (projects …)
  theme: "light" | "dark";
  openSettings: () => void;
  openGuide?: () => void; // set when the tab brings a guide (tab.json "guide")
  setup: SetupInfo; // where ComfyUI lives: install into it, or tell where things go
};

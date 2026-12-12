// Which tabs exist: the built-in ones that ship with the app and the ones imported into
// <resources>/tabs/<id>/. Importing copies the folder after the user has seen what it brings.

import { lazy, type ComponentType } from "react";
import replacerManifest from "../../tabs/replacer/tab.json";
import replacerGuide from "../../tabs/replacer/GUIDE.md?raw";
import ideogramManifest from "../../tabs/ideogram/tab.json";
import ideogramGuide from "../../tabs/ideogram/GUIDE.md?raw";
import type { TabContext } from "./tabContext";
import { validateManifest, type InstalledTab, type TabManifest } from "./tabFormat";
import { host } from "./host";

/** Special tabs whose interface is compiled into the app. */
export const BUILTIN_UI: Record<string, ComponentType<{ ctx: TabContext }>> = {
  replacer: lazy(() => import("../../tabs/replacer/src/ReplacerTab")),
  ideogram: lazy(() => import("../../tabs/ideogram/src/IdeogramTab")),
};

export const BUILTIN_TABS: InstalledTab[] = [
  { manifest: replacerManifest as unknown as TabManifest, source: "builtin", guideText: replacerGuide },
  { manifest: ideogramManifest as unknown as TabManifest, source: "builtin", guideText: ideogramGuide },
];

const BROWSER_KEY = "comfgui.tabs";

/** What a folder would install, before anything is copied. */
export type Inspected = { manifest?: TabManifest; problems: string[]; files: string[]; dir?: string; memory?: Record<string, string> };

export async function listTabs(resourceDir?: string): Promise<{ tabs: InstalledTab[]; broken: { dir: string; problems: string[] }[] }> {
  const tabs = [...BUILTIN_TABS];
  const broken: { dir: string; problems: string[] }[] = [];
  if (host.desktop) {
    if (!resourceDir) return { tabs, broken };
    const found = await host.invoke<{ dir: string; manifest: unknown; files: string[] }[]>("tabs_list", { resourceDir }).catch(() => []);
    for (const f of found) {
      const v = validateManifest(f.manifest, f.files);
      if (v.manifest && !tabs.some((t) => t.manifest.id === v.manifest!.id)) tabs.push({ manifest: v.manifest, source: "imported", dir: f.dir });
      else broken.push({ dir: f.dir, problems: v.problems.length ? v.problems : ["The ID is already taken."] });
    }
  } else {
    try {
      const stored = JSON.parse(localStorage.getItem(BROWSER_KEY) ?? "[]") as InstalledTab[];
      for (const t of stored) if (!tabs.some((x) => x.manifest.id === t.manifest.id)) tabs.push({ ...t, source: "imported" });
    } catch {
      /* nothing stored */
    }
  }
  return { tabs, broken };
}

/** Desktop: inspect a folder on disk. */
export async function inspectFolder(dir: string): Promise<Inspected> {
  const r = await host.invoke<{ manifest: unknown; files: string[]; error?: string }>("tab_inspect", { dir });
  if (r.error) return { problems: [r.error], files: r.files, dir };
  return { ...validateManifest(r.manifest, r.files), files: r.files, dir };
}

/** Browser: inspect files from a folder picker (<input webkitdirectory>). */
export async function inspectFiles(list: FileList): Promise<Inspected> {
  const all = [...list];
  const manifestFile = all.filter((f) => /(^|\/)tab\.json$/.test(f.webkitRelativePath || f.name)).sort((a, b) => a.webkitRelativePath.length - b.webkitRelativePath.length)[0];
  if (!manifestFile) return { problems: ["There is no tab.json in the folder."], files: all.map((f) => f.webkitRelativePath) };
  const root = manifestFile.webkitRelativePath.replace(/tab\.json$/, "");
  const memory: Record<string, string> = {};
  const files: string[] = [];
  for (const f of all) {
    const rel = f.webkitRelativePath.slice(root.length);
    if (!f.webkitRelativePath.startsWith(root) || rel === "tab.json") continue;
    files.push(rel);
    if (/\.(json|md)$/i.test(rel) && f.size < 5_000_000) memory[rel] = await f.text();
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await manifestFile.text());
  } catch (e) {
    return { problems: [`tab.json is not valid JSON: ${(e as Error).message}`], files };
  }
  return { ...validateManifest(raw, files), files, memory };
}

export async function installTab(ins: Inspected, resourceDir?: string): Promise<void> {
  const m = ins.manifest!;
  if (host.desktop) {
    await host.invoke("tab_install", { src: ins.dir, resourceDir, id: m.id });
    return;
  }
  const stored = JSON.parse(localStorage.getItem(BROWSER_KEY) ?? "[]") as InstalledTab[];
  const next = [...stored.filter((t) => t.manifest.id !== m.id), { manifest: m, source: "imported" as const, files: ins.memory }];
  localStorage.setItem(BROWSER_KEY, JSON.stringify(next));
}

export async function removeTab(tab: InstalledTab, resourceDir?: string): Promise<void> {
  if (tab.source !== "imported") return;
  if (host.desktop) return void (await host.invoke("tab_remove", { resourceDir, id: tab.manifest.id }));
  const stored = JSON.parse(localStorage.getItem(BROWSER_KEY) ?? "[]") as InstalledTab[];
  localStorage.setItem(BROWSER_KEY, JSON.stringify(stored.filter((t) => t.manifest.id !== tab.manifest.id)));
}

/** A file from the tab's folder (a graph). */
export async function readTabFile(tab: InstalledTab, rel: string): Promise<string> {
  if (tab.files) {
    const f = tab.files[rel.replace(/\\/g, "/")];
    if (f === undefined) throw new Error(`${rel} is missing from the tab`);
    return f;
  }
  if (!tab.dir) throw new Error(`${rel} is missing from the tab`);
  return host.invoke<string>("tab_read_file", { dir: tab.dir, rel });
}

/** The tab's Markdown guide, or null when it brings none. */
export async function readGuide(tab: InstalledTab): Promise<string | null> {
  if (tab.guideText !== undefined) return tab.guideText;
  if (!tab.manifest.guide) return null;
  return readTabFile(tab, tab.manifest.guide);
}

export const hasGuide = (tab: InstalledTab) => tab.guideText !== undefined || !!tab.manifest.guide;

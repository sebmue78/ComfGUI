// The tab format (tab.json, format 1). One folder per tab:
//   tab.json   – this manifest
//   graphs/    – ComfyUI graphs in API format (simple tabs fill in the marked inputs)
//   ui/        – only for special tabs with their own interface (not loadable from outside yet)
//   GUIDE.md   – optional user guide (Markdown), named in "guide"; the shell shows it behind a help button
// Built-in tabs (CGUI.replacer) ship with the app; imported tabs live in <resources>/tabs/<id>/.

export type LicenceInfo = { name: string; note: string; url: string };

export type TabModel = {
  role: string;
  label?: string;
  file: string; // name as ComfyUI lists it in its folder
  folder: string; // diffusion_models, text_encoders, vae, loras, checkpoints …
  url: string;
  gb: number;
  licence: string; // key into licences
  gpu?: string[]; // only for these profiles; omitted = every profile
  usedBy?: string[];
  loader?: string;
};

export type NodePack = {
  name: string;
  source: string;
  minVersion: string | null; // minimum version instead of an exact pin; null = not fixed yet
  licence: string;
  classes: string[];
  gpu?: string[];
  note?: string;
  packages?: string[]; // Python packages beyond the pack's requirements (PEP 508, markers allowed)
};

export type InputKind = "text" | "textarea" | "number" | "seed" | "image" | "select" | "toggle";

/** One visible input of a simple tab: which node field it writes into. */
export type TabInput = {
  id: string;
  label: string;
  node: string; // node id in the API graph
  field: string; // input name on that node
  kind: InputKind;
  default?: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  hint?: string;
};

export type TabWorkflow = { id: string; label: string; graph: string; inputs: TabInput[] };

export type TabManifest = {
  format: 1;
  id: string; // CGUI.<name>
  name: string;
  version: string;
  description?: string;
  icon?: string;
  licence?: string;
  author?: string;
  homepage?: string;
  ui: string; // "simple" | "builtin:<name>" | "custom"
  requires?: { comfyui?: string; gpu?: "nvidia" | "any"; minVramGb?: number; note?: string };
  gpuProfiles?: { id: string; label: string; hint: string }[];
  licences?: Record<string, LicenceInfo>;
  models?: TabModel[];
  nodePacks?: NodePack[];
  coreClasses?: string[];
  workflows?: TabWorkflow[];
  credits?: string;
  guide?: string; // relative path of a Markdown user guide in the tab folder, e.g. "GUIDE.md"
};

/** An installed tab as the shell sees it. */
export type InstalledTab = {
  manifest: TabManifest;
  source: "builtin" | "imported";
  dir?: string; // folder on disk (imported tabs)
  files?: Record<string, string>; // browser fallback: graph and guide files kept in memory
  guideText?: string; // built-in tabs: the guide, bundled with the app
};

export const TAB_ID = /^CGUI\.[a-z0-9][a-z0-9_-]{0,47}$/;

/** Check a tab.json; returns the manifest or a list of problems in plain English. */
export function validateManifest(raw: unknown, files?: string[]): { manifest?: TabManifest; problems: string[] } {
  const problems: string[] = [];
  if (!raw || typeof raw !== "object") return { problems: ["tab.json is not a JSON object."] };
  const m = raw as Partial<TabManifest>;
  if (m.format !== 1) problems.push(`Unknown format ${JSON.stringify(m.format)} – expected "format": 1.`);
  if (typeof m.id !== "string" || !TAB_ID.test(m.id)) problems.push(`The ID must look like CGUI.<name> (lower case, no spaces), not ${JSON.stringify(m.id)}.`);
  if (typeof m.name !== "string" || !m.name.trim()) problems.push("The name is missing.");
  if (typeof m.version !== "string" || !/^\d+\.\d+(\.\d+)?/.test(m.version)) problems.push("A version like 1.0.0 is missing.");
  const ui = m.ui ?? "simple";
  if (ui !== "simple" && ui !== "custom" && !/^builtin:[a-z0-9-]+$/.test(ui)) problems.push(`Unknown interface "${ui}".`);
  if (ui === "simple") {
    if (!Array.isArray(m.workflows) || m.workflows.length === 0) problems.push("A simple tab needs at least one entry under workflows.");
    for (const w of m.workflows ?? []) {
      if (!w || typeof w.graph !== "string") {
        problems.push("Every workflow needs a graph file (graph).");
        continue;
      }
      if (files && !files.includes(w.graph.replace(/\\/g, "/"))) problems.push(`The graph file ${w.graph} is missing from the folder.`);
      if (!Array.isArray(w.inputs)) problems.push(`Workflow ${w.id ?? w.graph}: inputs is missing.`);
      for (const i of w.inputs ?? []) if (!i.node || !i.field || !i.kind) problems.push(`Workflow ${w.id ?? w.graph}: input ${i.label ?? i.id ?? "?"} needs node, field and kind.`);
    }
  }
  if (m.guide !== undefined) {
    if (typeof m.guide !== "string" || !/\.md$/i.test(m.guide)) problems.push("guide must name a Markdown file (.md) in the tab folder.");
    else if (files && !files.includes(m.guide.replace(/\\/g, "/"))) problems.push(`The guide ${m.guide} is missing from the folder.`);
  }
  for (const n of m.nodePacks ?? []) if (!n.source || !/^https:\/\//.test(n.source)) problems.push(`Node pack ${n.name ?? "?"}: the source must be an https address.`);
  for (const md of m.models ?? []) if (!md.file || !md.folder || !/^https:\/\//.test(md.url ?? "")) problems.push(`Model ${md.file ?? "?"}: file, folder and an https URL are required.`);
  return problems.length ? { problems } : { manifest: { ...(m as TabManifest), ui }, problems };
}

/** Everything ComfyUI must provide for this tab (for a profile, if the tab has profiles). */
export function requirementsOf(m: TabManifest, gpu?: string) {
  const fits = (g?: string[]) => !g || !gpu || g.includes(gpu);
  return {
    classes: [...(m.coreClasses ?? []), ...(m.nodePacks ?? []).filter((p) => fits(p.gpu)).flatMap((p) => p.classes)],
    models: (m.models ?? []).filter((x) => fits(x.gpu)),
    packs: (m.nodePacks ?? []).filter((p) => fits(p.gpu)),
  };
}

/** "0.47.1" ≥ "0.43.0" */
export function versionAtLeast(have: string | undefined, want: string | undefined): boolean | undefined {
  if (!want) return true;
  if (!have) return undefined;
  const a = have.replace(/^v/, "").split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  const b = want.replace(/^v/, "").split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

/** Where the shell remembers which GPU profile a tab uses (the tab writes it when the user picks one). */
export const profileKey = (tabId: string) => `comfgui.gpu.${tabId}`;

/** The profile to set a tab up for: the one picked in the tab, else the tab's first. */
export function profileOf(m: TabManifest): string | undefined {
  const ids = (m.gpuProfiles ?? []).map((p) => p.id);
  if (!ids.length) return undefined;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(profileKey(m.id));
  } catch {
    /* storage blocked */
  }
  return stored && ids.includes(stored) ? stored : ids[0];
}

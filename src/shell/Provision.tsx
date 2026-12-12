// Sets up every installed tab in the app's own ComfyUI: whatever a tab needs and the resource folder lacks is
// installed without the user having to look for it. Node packs (with their Python packages) go in right away,
// followed by one ComfyUI restart; models wait for the user to confirm their licences in the same dialog and
// are followed by a restart too, so ComfyUI lists the new files for certain before the check runs again.
// An existing or remote ComfyUI is not touched: there each tab's setup shows instructions instead.

import { AlertCircle, Check, Download, Loader2, Square, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Comfy, SystemInfo } from "../comfy/comfy";
import { ExtLink } from "../ui/ExtLink";
import { host } from "./host";
import type { SetupInfo } from "./Requirements";
import { profileOf, requirementsOf, type InstalledTab, type NodePack, type TabManifest, type TabModel } from "./tabFormat";

type Need = { m: TabManifest; profile?: string; packs: NodePack[]; models: TabModel[] };
type Prog = { id: string; received: number; total: number | null; state: "running" | "done" | "error" | "skipped"; message?: string | null };
type Phase = "idle" | "checking" | "nodes" | "restarting" | "models";

const gb = (n: number) => `${n.toFixed(1)} GB`;
const MAX_NODE_TRIES = 2; // install, then one repair of the dependencies; after that the log has to tell why

/** What every tab still lacks in the connected ComfyUI. */
async function findNeeds(tabs: InstalledTab[], comfy: Comfy): Promise<Need[]> {
  const out: Need[] = [];
  for (const t of tabs) {
    const m = t.manifest;
    const profile = profileOf(m);
    const req = requirementsOf(m, profile);
    if (!req.packs.length && !req.models.length) continue;
    const r = await comfy.preflight(req);
    const missing = new Set(r.missingClasses);
    const models = new Set(r.missingModels);
    const need = { m, profile, packs: req.packs.filter((p) => p.classes.some((c) => missing.has(c))), models: req.models.filter((x) => models.has(x.file)) };
    if (need.packs.length || need.models.length) out.push(need);
  }
  return out;
}

function licencesOf(needs: Need[]) {
  const seen = new Map<string, { name: string; note: string; url: string; tabs: string[] }>();
  for (const n of needs)
    for (const x of n.models) {
      const l = n.m.licences?.[x.licence] ?? { name: x.licence, note: "", url: "" };
      const e = seen.get(l.name) ?? { ...l, tabs: [] };
      if (!e.tabs.includes(n.m.name)) e.tabs.push(n.m.name);
      seen.set(l.name, e);
    }
  return [...seen.values()];
}

export function Provision({ tabs, comfy, info, setup }: { tabs: InstalledTab[]; comfy: Comfy | null; info: SystemInfo; setup: SetupInfo }) {
  const [needs, setNeeds] = useState<Need[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false); // "Not now" for the models, until the app restarts
  const [licOk, setLicOk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prog, setProg] = useState<Record<string, Prog>>({});
  const [line, setLine] = useState("");
  const [nonce, setNonce] = useState(0);
  const [finished, setFinished] = useState(false); // a setup run ended and nothing is missing any more
  const ran = useRef(false); // the dialog did something in this session (so "all set" is worth saying)
  const tries = useRef<Record<string, number>>({});
  const busy = phase === "nodes" || phase === "restarting" || phase === "models";
  const enabled = setup.canInstall && !!setup.resourceDir;

  useEffect(() => {
    const offs = [
      host.listen<Prog>("assets-progress", (p) => setProg((s) => ({ ...s, [p.id]: p }))),
      host.listen<string>("assets-log", (l) => l.trim() && setLine(l)),
    ];
    const bump = () => setNonce((n) => n + 1);
    window.addEventListener("comfgui-profile", bump);
    return () => {
      offs.forEach((p) => p.then((off) => off()));
      window.removeEventListener("comfgui-profile", bump);
    };
  }, []);

  // check whenever ComfyUI (re)connects, the installed tabs change or a tab switches its GPU profile
  useEffect(() => {
    if (!enabled || !comfy || busy) return;
    let live = true;
    setPhase("checking");
    findNeeds(tabs, comfy).then(
      (n) => {
        if (!live) return;
        setNeeds(n);
        if (!n.length && ran.current) {
          ran.current = false;
          setFinished(true);
        }
        setPhase("idle");
      },
      (e) => {
        if (!live) return;
        setError(`Cannot check what is missing: ${String((e as Error)?.message ?? e)}`);
        setPhase("idle");
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, comfy, tabs, nonce]);

  const packs = useMemo(() => {
    const byName = new Map<string, NodePack>();
    for (const n of needs) for (const p of n.packs) if (!byName.has(p.name)) byName.set(p.name, p);
    return [...byName.values()];
  }, [needs]);
  const models = useMemo(() => {
    const byPath = new Map<string, TabModel>();
    for (const n of needs) for (const x of n.models) byPath.set(`${x.folder}/${x.file}`, x);
    return [...byPath.values()];
  }, [needs]);
  const pending = packs.filter((p) => (tries.current[p.name] ?? 0) < MAX_NODE_TRIES);
  const stuck = packs.filter((p) => (tries.current[p.name] ?? 0) >= MAX_NODE_TRIES);

  // node packs: no question to ask (they come with the tab the user installed), so they go in right away
  const installNodes = useCallback(async () => {
    setPhase("nodes");
    setOpen(true);
    setError(null);
    ran.current = true;
    for (const p of pending) tries.current[p.name] = (tries.current[p.name] ?? 0) + 1;
    const failed = await host
      .invoke("nodes_install", {
        resourceDir: setup.resourceDir,
        // repair: ComfyUI does not know these nodes, so a folder that is already there gets its dependencies again
        packs: pending.map((p) => ({ name: p.name, source: p.source, minVersion: p.minVersion, repair: true, packages: p.packages ?? [] })),
      })
      .then(
        () => null,
        (e) => String((e as Error)?.message ?? e),
      );
    if (failed) setError(failed);
    setPhase("restarting");
    setLine("Restarting ComfyUI so it loads the new nodes …");
    try {
      await setup.restartComfy(); // ComfyUI loads custom nodes only at start; the check runs again once it answers
    } finally {
      setNeeds([]); // check again from scratch once ComfyUI answers
      setNonce((n) => n + 1);
      setPhase("idle");
    }
  }, [pending, setup]);

  useEffect(() => {
    if (enabled && comfy && phase === "idle" && pending.length > 0) installNodes();
  }, [enabled, comfy, phase, pending.length, installNodes]);

  // something left to do or to show: open the dialog by itself (models only until "Not now")
  useEffect(() => {
    if (!enabled) return;
    if (pending.length || stuck.length || (models.length && !dismissed)) setOpen(true);
  }, [enabled, pending.length, stuck.length, models.length, dismissed]);

  const downloadModels = async () => {
    setPhase("models");
    setError(null);
    ran.current = true;
    let failed: string | null = null;
    try {
      const lic = licencesOf(needs);
      await host.invoke("licences_accept", { resourceDir: setup.resourceDir, licences: lic.map((l) => ({ name: l.name, url: l.url })) });
      await host.invoke("models_download", { resourceDir: setup.resourceDir, models: models.map((x) => ({ url: x.url, folder: x.folder, file: x.file })) });
    } catch (e) {
      failed = String((e as Error)?.message ?? e);
    }
    try {
      if (failed !== "Cancelled") {
        // a running ComfyUI does not always pick up new model files (seen on Windows): restart it, then check again
        setPhase("restarting");
        setLine("Restarting ComfyUI so it finds the new models …");
        await setup.restartComfy();
      }
    } catch (e) {
      failed ??= `ComfyUI did not restart: ${String((e as Error)?.message ?? e)}`;
    } finally {
      if (failed) setError(failed);
      setNeeds([]);
      setPhase("idle");
      setNonce((n) => n + 1);
    }
  };

  if (enabled && finished && !needs.length && !busy && !error)
    return (
      <div className="scrim">
        <div className="dialog provision-dialog" role="dialog" aria-label="Set up tabs">
          <div className="head">
            <h2>Set up tabs</h2>
          </div>
          <div className="status-line">
            <Check size={14} color="var(--ok)" /> Everything is in place – {tabs.map((t) => t.manifest.name).join(", ")} can run now.
          </div>
          <div className="row">
            <button className="btn primary" onClick={() => setFinished(false)}>
              Done
            </button>
          </div>
        </div>
      </div>
    );
  if (!enabled || (!needs.length && !busy && !error)) return null;

  const size = models.reduce((s, x) => s + (x.gb || 0), 0);
  const noNvidia = info.gpu !== undefined && !/nvidia|cuda|geforce|rtx/i.test(info.gpu);
  const nvidiaTabs = needs.filter((n) => n.m.requires?.gpu === "nvidia" && n.models.length).map((n) => n.m.name);
  const lic = licencesOf(needs);

  if (!open)
    return (
      <div className="provision-bar">
        <AlertCircle size={14} color="var(--warn)" />
        <span className="grow">
          {needs.map((n) => n.m.name).join(", ")}: {models.length ? `${models.length} model${models.length > 1 ? "s" : ""} (${gb(size)}) not downloaded yet` : "setup not finished"}
        </span>
        <button className="btn ghost small" onClick={() => setOpen(true)}>
          Set up
        </button>
      </div>
    );

  const bar = (id: string) => {
    const p = prog[id];
    if (!p || p.state !== "running") return null;
    return (
      <div className="bar">
        <i style={{ width: p.total ? `${(p.received / p.total) * 100}%` : "8%" }} />
      </div>
    );
  };
  const mark = (id: string, done: boolean) =>
    prog[id]?.state === "running" ? (
      <Loader2 size={14} className="spin" />
    ) : prog[id]?.state === "error" ? (
      <X size={14} color="var(--warn)" />
    ) : done ? (
      <Check size={14} color="var(--ok)" />
    ) : (
      <Download size={14} color="var(--text-3)" />
    );

  return (
    <div className="scrim">
      <div className="dialog provision-dialog" role="dialog" aria-label="Set up tabs">
        <div className="head">
          <h2>Set up tabs</h2>
          {!busy && (
            <button
              className="icon-btn"
              aria-label="Close"
              onClick={() => {
                setOpen(false);
                setDismissed(true);
              }}
            >
              <X size={16} />
            </button>
          )}
        </div>
        <p className="sub" style={{ margin: 0 }}>
          {needs.map((n) => `${n.m.name}${n.profile ? ` (${n.m.gpuProfiles?.find((g) => g.id === n.profile)?.label ?? n.profile})` : ""}`).join(", ")} still need
          {packs.length ? " custom nodes" : ""}
          {packs.length && models.length ? " and" : ""}
          {models.length ? " models" : ""} in the resource folder. Everything that is already there is skipped.
        </p>

        {packs.length > 0 && (
          <section>
            <h3>Custom nodes</h3>
            <div className="models">
              {packs.map((p) => (
                <div className="model" key={p.name}>
                  {phase === "restarting" ? <Loader2 size={14} className="spin" /> : mark(p.name, prog[p.name]?.state === "done")}
                  <div>
                    <div>{p.name}</div>
                    <div className="sub">
                      {p.licence} · <ExtLink href={p.source}>{p.source.replace(/^https:\/\//, "")}</ExtLink>
                      {prog[p.name]?.state === "error" && <span className="err-text"> · {prog[p.name]?.message}</span>}
                    </div>
                  </div>
                  <span className="gb">{p.classes.length} nodes</span>
                </div>
              ))}
            </div>
            <div className="status-line">
              {busy && phase !== "models" ? (
                <>
                  <Loader2 size={14} className="spin" /> {line || "Installing …"}
                </>
              ) : stuck.length ? (
                <>
                  <AlertCircle size={14} color="var(--warn)" /> ComfyUI still does not load {stuck.map((p) => p.name).join(", ")}. The reason is in the ComfyUI log (Settings).
                </>
              ) : (
                "Node packs are Python code from the sources above. They are installed into custom_nodes/ together with their Python packages, then ComfyUI restarts."
              )}
            </div>
          </section>
        )}

        {models.length > 0 && (
          <section>
            <h3>Models</h3>
            <div className="models">
              {models.map((x) => (
                <div className="model" key={`${x.folder}/${x.file}`}>
                  {phase === "restarting" && prog[x.file]?.state === "done" ? <Loader2 size={14} className="spin" /> : mark(x.file, prog[x.file]?.state === "done")}
                  <div>
                    <div>{x.label ?? x.file}</div>
                    <div className="name">
                      {x.folder}/{x.file}
                      {prog[x.file]?.state === "error" && <span className="err-text"> · {prog[x.file]?.message}</span>}
                    </div>
                  </div>
                  <span className="gb">{gb(x.gb)}</span>
                  {bar(x.file)}
                </div>
              ))}
            </div>
            <div className="total">
              <span>{models.length} files</span>
              <span>together {gb(size)}</span>
            </div>
            {phase === "restarting" && !packs.length && (
              <div className="status-line">
                <Loader2 size={14} className="spin" /> {line}
              </div>
            )}
            {noNvidia && nvidiaTabs.length > 0 && (
              <div className="licence warn">
                <b>{nvidiaTabs.join(", ")} need an NVIDIA GPU.</b> This ComfyUI reports {info.gpu}. The models can be downloaded here, but the tab will only run on
                a computer with NVIDIA.
              </div>
            )}
            <div className="licence">
              <b>Licences</b>
              {lic.map((l) => (
                <div key={l.name} style={{ marginTop: 6 }}>
                  <b>{l.name}</b> ({l.tabs.join(", ")}). {l.note} {l.url && <ExtLink href={l.url}>Read the terms</ExtLink>}
                </div>
              ))}
              <label className="check" style={{ marginTop: 8 }}>
                <input type="checkbox" checked={licOk} disabled={busy} onChange={(e) => setLicOk(e.target.checked)} />I have read the licence terms and am
                responsible for how I use the models.
              </label>
            </div>
          </section>
        )}

        {error && (
          <div className="error">
            <AlertCircle size={15} /> {error}
          </div>
        )}

        <div className="row">
          {models.length > 0 && (
            <button className="btn primary" disabled={!licOk || busy} onClick={downloadModels}>
              {phase === "models" ? <Loader2 size={15} className="spin" /> : <Download size={15} />} Download {models.length} model{models.length > 1 ? "s" : ""} (
              {gb(size)})
            </button>
          )}
          {phase === "models" && (
            <button className="btn ghost" onClick={() => host.invoke("assets_cancel")}>
              <Square size={12} /> Cancel
            </button>
          )}
          {!busy && (
            <button
              className="btn ghost"
              onClick={() => {
                setOpen(false);
                setDismissed(true);
              }}
            >
              {models.length ? "Not now" : "Close"}
            </button>
          )}
          {models.length > 0 && <span className="hint">Into models/ in the resource folder. Interrupted downloads resume next time.</span>}
        </div>
      </div>
    </div>
  );
}

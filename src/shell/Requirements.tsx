// What a tab needs from ComfyUI, whether the connected ComfyUI has it, and how to get what is missing:
// installed by the app into its own ComfyUI, or as instructions with target paths for an existing or remote one.

import { AlertCircle, Check, Copy, Download, Loader2, Minus, Square, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Comfy, SystemInfo } from "../comfy/comfy";
import { ExtLink } from "../ui/ExtLink";
import type { BackendKind } from "./config";
import { host } from "./host";
import { requirementsOf, versionAtLeast, type NodePack, type TabManifest, type TabModel } from "./tabFormat";

export type ReqCheck = { missingClasses: Set<string>; missingModels: Set<string> } | null;

/** Where ComfyUI lives, so the view can install into it or say where things go. */
export type SetupInfo = {
  kind: BackendKind;
  canInstall: boolean; // the app's own ComfyUI in the resource folder
  resourceDir?: string;
  comfyDir?: string; // an existing local ComfyUI
  restartComfy: () => Promise<void>;
};

export function useRequirementCheck(m: TabManifest | undefined, comfy: Comfy | null, gpu?: string, nonce = 0): ReqCheck {
  const [check, setCheck] = useState<ReqCheck>(null);
  useEffect(() => {
    if (!m || !comfy) return setCheck(null);
    let live = true;
    comfy.preflight(requirementsOf(m, gpu)).then(
      (r) => live && setCheck({ missingClasses: new Set(r.missingClasses), missingModels: new Set(r.missingModels) }),
      () => live && setCheck(null),
    );
    return () => {
      live = false;
    };
  }, [m, comfy, gpu, nonce]);
  return check;
}

const gb = (n: number) => `${n.toFixed(1).replace(".", ",")} GB`;
type Prog = { id: string; received: number; total: number | null; state: "running" | "done" | "error" | "skipped"; message?: string | null };

export function Requirements({ m, comfy, info, gpu, setup }: { m: TabManifest; comfy: Comfy | null; info?: SystemInfo; gpu?: string; setup?: SetupInfo }) {
  const [nonce, setNonce] = useState(0);
  const check = useRequirementCheck(m, comfy, gpu, nonce);
  const req = requirementsOf(m, gpu);
  const total = req.models.reduce((s, x) => s + (x.gb || 0), 0);
  const versionOk = comfy ? versionAtLeast(info?.version, m.requires?.comfyui) : undefined;
  const [prog, setProg] = useState<Record<string, Prog>>({});

  const missingPacks = check ? req.packs.filter((n) => n.classes.some((c) => check.missingClasses.has(c))) : [];
  const missingModels = check ? req.models.filter((x) => check.missingModels.has(x.file)) : [];
  const missingCore = check ? (m.coreClasses ?? []).filter((c) => check.missingClasses.has(c)) : [];

  useEffect(() => {
    const off = host.listen<Prog>("assets-progress", (p) => setProg((s) => ({ ...s, [p.id]: p })));
    return () => void off.then((f) => f());
  }, []);

  const mark = (missing: boolean | undefined) =>
    missing === undefined ? <Minus size={14} color="var(--text-3)" /> : missing ? <X size={14} color="var(--warn)" /> : <Check size={14} color="var(--ok)" />;
  const bar = (id: string) => {
    const p = prog[id];
    if (!p || p.state === "skipped") return null;
    if (p.state === "error") return <div className="sub err-text">{p.message}</div>;
    if (p.state === "done") return null;
    return (
      <div className="bar">
        <i style={{ width: p.total ? `${(p.received / p.total) * 100}%` : "8%" }} />
      </div>
    );
  };

  return (
    <div className="reqs">
      {(m.requires?.note || m.requires?.comfyui) && (
        <div className="status-line">
          {m.requires?.comfyui && mark(versionOk === undefined ? undefined : !versionOk)}
          <span>
            {m.requires?.comfyui && (
              <>
                ComfyUI ab {m.requires.comfyui}
                {info?.version ? ` (verbunden: ${info.version})` : ""}.{" "}
              </>
            )}
            {m.requires?.note}
          </span>
        </div>
      )}
      {missingCore.length > 0 && (
        <div className="status-line">
          <AlertCircle size={14} color="var(--warn)" /> ComfyUI kennt diese eingebauten Nodes nicht: {missingCore.join(", ")} – ComfyUI ist zu alt.
        </div>
      )}

      {req.packs.length > 0 && (
        <>
          <h3>Custom Nodes</h3>
          <div className="models">
            {req.packs.map((n) => (
              <div className="model" key={n.name}>
                {prog[n.name]?.state === "running" ? <Loader2 size={14} className="spin" /> : mark(check ? missingPacks.includes(n) : undefined)}
                <div>
                  <div>{n.name}</div>
                  <div className="sub">
                    {n.licence} · ab {n.minVersion ?? "Version noch offen"} · <ExtLink href={n.source}>{n.source.replace(/^https:\/\//, "")}</ExtLink>
                    {n.note ? ` · ${n.note}` : ""}
                  </div>
                </div>
                <span className="gb">{n.classes.length} Nodes</span>
                {bar(n.name)}
              </div>
            ))}
          </div>
        </>
      )}

      {req.models.length > 0 && (
        <>
          <h3>Modelle</h3>
          <div className="models">
            {req.models.map((x) => (
              <div className="model" key={`${x.folder}/${x.file}`}>
                {prog[x.file]?.state === "running" ? (
                  <Loader2 size={14} className="spin" />
                ) : check ? (
                  check.missingModels.has(x.file) ? (
                    <Download size={14} color="var(--text-3)" />
                  ) : (
                    <Check size={14} color="var(--ok)" />
                  )
                ) : (
                  <Minus size={14} color="var(--text-3)" />
                )}
                <div>
                  <div>{x.label ?? x.file}</div>
                  <div className="name">
                    {x.folder}/{x.file}
                  </div>
                </div>
                <span className="gb">{gb(x.gb)}</span>
                {bar(x.file)}
              </div>
            ))}
          </div>
          <div className="total">
            <span>{req.models.length} Dateien</span>
            <span>zusammen {gb(total)}</span>
          </div>
        </>
      )}

      {setup && check && (missingPacks.length > 0 || missingModels.length > 0) && (
        setup.canInstall ? (
          <Install m={m} packs={missingPacks} models={missingModels} setup={setup} onDone={() => setNonce((n) => n + 1)} />
        ) : (
          <Instructions m={m} packs={missingPacks} models={missingModels} setup={setup} />
        )
      )}
      {setup && check && missingPacks.length === 0 && missingModels.length === 0 && (req.packs.length > 0 || req.models.length > 0) && (
        <div className="status-line">
          <Check size={14} color="var(--ok)" /> Alles da – der Tab kann laufen.
        </div>
      )}
      {setup && !check && (req.packs.length > 0 || req.models.length > 0) && <div className="status-line">Mit ComfyUI verbinden, um zu prüfen, was fehlt.</div>}

      {!(setup && check && missingModels.length > 0) && <Licences m={m} models={req.models} />}
    </div>
  );
}

function licencesOf(m: TabManifest, models: TabModel[]) {
  return [...new Set(models.map((x) => x.licence))].map((id) => ({ id, ...(m.licences?.[id] ?? { name: id, note: "", url: "" }) }));
}

function Licences({ m, models }: { m: TabManifest; models: TabModel[] }) {
  const list = licencesOf(m, models);
  if (!list.length) return null;
  return (
    <>
      <h3>Lizenzen</h3>
      {list.map((l) => (
        <div className="licence" key={l.id}>
          <b>{l.name}.</b> {l.note} {l.url && <ExtLink href={l.url}>Bedingungen lesen</ExtLink>}
        </div>
      ))}
    </>
  );
}

/** The app's own ComfyUI: install node packs and download models right here. */
function Install({ m, packs, models, setup, onDone }: { m: TabManifest; packs: NodePack[]; models: TabModel[]; setup: SetupInfo; onDone: () => void }) {
  const [licOk, setLicOk] = useState(false);
  const [srcOk, setSrcOk] = useState(false);
  const [busy, setBusy] = useState<null | "nodes" | "models">(null);
  const [error, setError] = useState<string | null>(null);
  const size = models.reduce((s, x) => s + (x.gb || 0), 0);
  const lic = licencesOf(m, models);

  const run = async (what: "nodes" | "models") => {
    setBusy(what);
    setError(null);
    try {
      if (what === "nodes") {
        const failed = await host.invoke("nodes_install", { resourceDir: setup.resourceDir, packs: packs.map((p) => ({ name: p.name, source: p.source })) }).then(
          () => null,
          (e) => e,
        );
        await setup.restartComfy(); // ComfyUI loads custom nodes only at start – also after a partial install
        if (failed) throw failed;
      } else {
        await host.invoke("licences_accept", { resourceDir: setup.resourceDir, licences: lic.map((l) => ({ name: l.name, url: l.url })) });
        await host.invoke("models_download", { resourceDir: setup.resourceDir, models: models.map((x) => ({ url: x.url, folder: x.folder, file: x.file })) });
      }
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setBusy(null);
      onDone();
    }
  };

  return (
    <div className="provision">
      <h3>Fehlendes installieren</h3>
      {packs.length > 0 && (
        <div className="licence warn">
          <b>Custom Nodes sind ausführbarer Python-Code.</b> Geladen wird von den oben genannten Quellen nach <code>custom_nodes/</code>, danach ihre Python-Pakete mit uv.
          ComfyUI startet dafür neu.
          <label className="check" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={srcOk} onChange={(e) => setSrcOk(e.target.checked)} />
            Ich vertraue diesen Quellen.
          </label>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn primary small" disabled={!srcOk || !!busy} onClick={() => run("nodes")}>
              {busy === "nodes" ? <Loader2 size={14} className="spin" /> : <Download size={14} />} {packs.length} Node-Pack{packs.length > 1 ? "s" : ""} installieren
            </button>
          </div>
        </div>
      )}
      {models.length > 0 && (
        <div className="licence">
          <b>Lizenzen der fehlenden Modelle</b>
          {lic.map((l) => (
            <div key={l.id} style={{ marginTop: 6 }}>
              <b>{l.name}.</b> {l.note} {l.url && <ExtLink href={l.url}>Bedingungen lesen</ExtLink>}
            </div>
          ))}
          <label className="check" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={licOk} onChange={(e) => setLicOk(e.target.checked)} />
            Ich habe die Lizenzbedingungen gelesen und bin für die Nutzung selbst verantwortlich.
          </label>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn primary small" disabled={!licOk || !!busy} onClick={() => run("models")}>
              {busy === "models" ? <Loader2 size={14} className="spin" /> : <Download size={14} />} {models.length} Modell{models.length > 1 ? "e" : ""} laden ({gb(size)})
            </button>
            {busy && (
              <button className="btn ghost small" onClick={() => host.invoke("assets_cancel")}>
                <Square size={12} /> Abbrechen
              </button>
            )}
            <span className="hint">Nach <code>models/</code> im Ressourcen-Ordner. Abgebrochene Downloads machen beim nächsten Mal weiter.</span>
          </div>
        </div>
      )}
      {error && (
        <div className="error">
          <AlertCircle size={15} /> {error}
        </div>
      )}
    </div>
  );
}

const hfFolder = (src: string) => src.match(/^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/tree\/([^/]+)\/(.+?)\/?$/);
const isGithub = (src: string) => /^https:\/\/github\.com\/[^/]+\/[^/]+\/?$/.test(src);

/** An existing or remote ComfyUI: where each missing piece goes, and commands to get it there. */
function Instructions({ m, packs, models, setup }: { m: TabManifest; packs: NodePack[]; models: TabModel[]; setup: SetupInfo }) {
  const [copied, setCopied] = useState(false);
  const win = host.platform === "windows" && setup.kind === "local";
  const sep = win ? "\\" : "/";
  const root = setup.kind === "local" && setup.comfyDir ? setup.comfyDir.replace(/[\\/]+$/, "") : "ComfyUI";
  const at = (...p: string[]) => [root, ...p].join(sep);
  const lic = licencesOf(m, models);

  const commands = useMemo(() => {
    const lines: string[] = [];
    if (setup.kind === "remote") lines.push("# auf dem Rechner mit ComfyUI, im Ordner über ComfyUI/ ausführen");
    for (const p of packs) {
      const dest = at("custom_nodes", p.name);
      const hf = hfFolder(p.source);
      if (isGithub(p.source)) lines.push(`git clone ${p.source} "${dest}"`);
      else if (hf) lines.push(`hf download ${hf[1]} --revision ${hf[2]} --include "${hf[3]}/*" --local-dir hf_tmp`, `# dann hf_tmp/${hf[3]} nach "${dest}" verschieben`);
      else lines.push(`# ${p.name}: von ${p.source} nach "${dest}"`);
      lines.push(`# danach mit dem Python dieses ComfyUI: python -m pip install -r "${at("custom_nodes", p.name, "requirements.txt")}"`);
    }
    for (const x of models) lines.push(`curl -L -C - --create-dirs -o "${at("models", ...x.folder.split("/"), x.file)}" "${x.url}"`);
    return lines.join("\n");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packs, models, root, setup.kind]);

  return (
    <div className="provision">
      <h3>So kommt das Fehlende in {setup.kind === "remote" ? "das entfernte" : "dein"} ComfyUI</h3>
      <p className="lead">
        {setup.kind === "remote"
          ? "Die App verwaltet ein ComfyUI auf einem anderen Rechner nicht selbst. Diese Teile dort in den ComfyUI-Ordner legen und ComfyUI neu starten:"
          : "Dieses ComfyUI gehört nicht der App, deshalb installiert sie dort nichts selbst. Diese Teile an die genannten Orte legen und ComfyUI neu starten:"}
      </p>
      <div className="models">
        {packs.map((p) => (
          <div className="model" key={p.name}>
            <X size={14} color="var(--warn)" />
            <div>
              <div>{p.name}</div>
              <div className="name">{at("custom_nodes", p.name)}</div>
              <div className="sub">
                Quelle: <ExtLink href={p.source}>{p.source.replace(/^https:\/\//, "")}</ExtLink>
                {p.note ? ` · ${p.note}` : ""} · danach <code>requirements.txt</code> mit dem Python dieses ComfyUI installieren
              </div>
            </div>
            <span className="gb">Node-Pack</span>
          </div>
        ))}
        {models.map((x) => (
          <div className="model" key={x.file}>
            <Download size={14} color="var(--text-3)" />
            <div>
              <div>{x.label ?? x.file}</div>
              <div className="name">{at("models", ...x.folder.split("/"), x.file)}</div>
              <div className="sub">
                <ExtLink href={x.url}>Direkt-Download</ExtLink>
              </div>
            </div>
            <span className="gb">{gb(x.gb)}</span>
          </div>
        ))}
      </div>
      {setup.kind === "local" && models.length > 0 && (
        <div className="status-line">Nutzt dein ComfyUI eine extra_model_paths.yaml, gehören die Modelle in den dort genannten Ordner mit demselben Unterordner.</div>
      )}
      <Licences m={m} models={models} />
      {lic.length > 0 && <div className="status-line">Mit dem Download bestätigst du, dass du die Lizenzbedingungen gelesen hast.</div>}
      <pre className="log">{commands}</pre>
      <div className="row">
        <button className="btn ghost small" onClick={() => navigator.clipboard.writeText(commands).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1600)))}>
          {copied ? <Check size={14} /> : <Copy size={14} />} Befehle kopieren
        </button>
      </div>
    </div>
  );
}

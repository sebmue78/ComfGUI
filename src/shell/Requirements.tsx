// What a tab needs from ComfyUI, and whether the connected ComfyUI has it.

import { Check, Download, Minus, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Comfy, SystemInfo } from "../comfy/comfy";
import { ExtLink } from "../ui/ExtLink";
import { requirementsOf, versionAtLeast, type TabManifest } from "./tabFormat";

type ReqCheck = { missingClasses: Set<string>; missingModels: Set<string> } | null;

export function useRequirementCheck(m: TabManifest | undefined, comfy: Comfy | null, gpu?: string): ReqCheck {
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
  }, [m, comfy, gpu]);
  return check;
}

const gb = (n: number) => `${n.toFixed(1).replace(".", ",")} GB`;

export function Requirements({ m, comfy, info, gpu }: { m: TabManifest; comfy: Comfy | null; info?: SystemInfo; gpu?: string }) {
  const check = useRequirementCheck(m, comfy, gpu);
  const req = requirementsOf(m, gpu);
  const total = req.models.reduce((s, x) => s + (x.gb || 0), 0);
  const licences = [...new Set(req.models.map((x) => x.licence))].map((id) => [id, m.licences?.[id]] as const);
  const versionOk = comfy ? versionAtLeast(info?.version, m.requires?.comfyui) : undefined;
  const mark = (missing: boolean | undefined) =>
    missing === undefined ? <Minus size={14} color="var(--text-3)" /> : missing ? <X size={14} color="var(--warn)" /> : <Check size={14} color="var(--ok)" />;

  return (
    <div className="reqs">
      {(m.requires?.note || m.requires?.comfyui) && (
        <div className="status-line">
          {m.requires?.comfyui && mark(versionOk === undefined ? undefined : !versionOk)}
          <span>
            {m.requires?.comfyui && <>ComfyUI ab {m.requires.comfyui}{info?.version ? ` (verbunden: ${info.version})` : ""}. </>}
            {m.requires?.note}
          </span>
        </div>
      )}

      {req.packs.length > 0 && (
        <>
          <h3>Custom Nodes</h3>
          <div className="models">
            {req.packs.map((n) => (
              <div className="model" key={n.name}>
                {mark(check ? n.classes.some((c) => check.missingClasses.has(c)) : undefined)}
                <div>
                  <div>{n.name}</div>
                  <div className="sub">
                    {n.licence} · ab {n.minVersion ?? "Version noch offen"} · <ExtLink href={n.source}>{n.source.replace(/^https:\/\//, "")}</ExtLink>
                    {n.note ? ` · ${n.note}` : ""}
                  </div>
                </div>
                <span className="gb">{n.classes.length} Nodes</span>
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
                {check ? check.missingModels.has(x.file) ? <Download size={14} color="var(--text-3)" /> : <Check size={14} color="var(--ok)" /> : <Minus size={14} color="var(--text-3)" />}
                <div>
                  <div>{x.label ?? x.file}</div>
                  <div className="name">
                    {x.folder}/{x.file}
                  </div>
                </div>
                <span className="gb">{gb(x.gb)}</span>
              </div>
            ))}
          </div>
          <div className="total">
            <span>{req.models.length} Dateien</span>
            <span>zusammen {gb(total)}</span>
          </div>
        </>
      )}

      {licences.length > 0 && (
        <>
          <h3>Lizenzen</h3>
          {licences.map(([id, l]) => (
            <div className="licence" key={id}>
              <b>{l?.name ?? id}.</b> {l?.note}{" "}
              {l?.url && <ExtLink href={l.url}>Bedingungen lesen</ExtLink>}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

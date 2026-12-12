// Version of the app's own ComfyUI: update to the newest release (with a snapshot first) or go back to the
// snapshot. The work happens in Rust (update.rs); ComfyUI is stopped for it and started again afterwards.

import { ArrowUpCircle, Loader2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Backend } from "./backend";
import { host } from "./host";
import { versionAtLeast } from "./tabFormat";

type Info = { installed?: string | null; latest?: string | null; rollback?: string | null; error?: string | null };

export function ComfyUpdate({ resourceDir, backend }: { resourceDir: string; backend: Backend }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState<"update" | "rollback" | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);

  const load = () => host.invoke<Info>("comfy_update_info", { resourceDir }).then(setInfo, (e) => setInfo({ error: String(e) }));
  useEffect(() => {
    load();
    const off = host.listen<string>("update-log", (l) => setLines((x) => [...x.slice(-300), l]));
    return () => void off.then((f) => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resourceDir]);
  useEffect(() => logEnd.current?.scrollIntoView({ block: "end" }), [lines.length]);

  const run = async (what: "update" | "rollback") => {
    setBusy(what);
    setLines([]);
    setResult(null);
    try {
      const v = await host.invoke<string>(what === "update" ? "comfy_update" : "comfy_rollback", { resourceDir });
      setResult({ ok: true, text: what === "update" ? `ComfyUI ${v} is installed. The previous version is kept as a snapshot.` : `Back on ComfyUI ${v}.` });
    } catch (e) {
      setResult({ ok: false, text: String(e) });
    } finally {
      setBusy(null);
      backend.start(); // stopped for the update; it also comes back after a failure (on the restored version)
      load();
    }
  };

  const newer = !!info?.latest && !!info.installed && !versionAtLeast(info.installed, info.latest);
  return (
    <>
      <div className="status-line">
        {info === null ? (
          <>
            <Loader2 size={14} className="spin" /> Looking for the newest ComfyUI …
          </>
        ) : (
          <span>
            Installed: <b>{info.installed ?? "?"}</b>
            {info.latest && <> · newest release: {info.latest}</>}
            {info.latest && !newer && " – up to date"}
            {info.error && !info.latest && <> · the newest version cannot be checked ({info.error})</>}
          </span>
        )}
      </div>
      <div className="row">
        {newer && (
          <button className="btn primary small" disabled={!!busy} onClick={() => run("update")}>
            {busy === "update" ? <Loader2 size={14} className="spin" /> : <ArrowUpCircle size={14} />} Update to {info!.latest}
          </button>
        )}
        {info?.rollback && (
          <button className="btn ghost small" disabled={!!busy} onClick={() => run("rollback")} title="Puts the snapshot back; the current version becomes a snapshot, so this can be undone">
            {busy === "rollback" ? <Loader2 size={14} className="spin" /> : <Undo2 size={14} />} Go back to {info.rollback}
          </button>
        )}
      </div>
      {(newer || busy) && (
        <div className="status-line">
          ComfyUI stops during the update and starts again afterwards. The current version is kept as a snapshot; custom nodes and models stay where they are.
        </div>
      )}
      {result && <div className={result.ok ? "status-line" : "error"}>{result.text}</div>}
      {(busy || lines.length > 0) && (
        <pre className="log">
          {lines.join("\n") || "Starting …"}
          <div ref={logEnd} />
        </pre>
      )}
    </>
  );
}

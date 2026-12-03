// Keeps the connection to ComfyUI: starts the app's own (or an existing local) ComfyUI when needed,
// waits until it answers, and tells the tabs whether they can run for real or only as a demo.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Comfy, type SystemInfo } from "../comfy/comfy";
import { backendUrl, type AppConfig } from "./config";
import { host } from "./host";

export type BackendState = "off" | "starting" | "checking" | "ok" | "error";
export type Backend = {
  state: BackendState;
  info: SystemInfo;
  error?: string;
  comfy: Comfy | null; // null = not reachable: tabs fall back to their demo
  url: string;
  canManage: boolean; // the app starts and stops this ComfyUI itself
  running: boolean; // our ComfyUI process is alive
  log: string[];
  start: () => void;
  stop: () => void;
  reconnect: () => void;
};

const FORCE_DEMO = import.meta.env.MODE === "demo";
const START_TIMEOUT_S = 240; // first start compiles and loads a lot; be patient

export function useBackend(cfg: AppConfig | null): Backend {
  const [state, setState] = useState<BackendState>(FORCE_DEMO ? "off" : "checking");
  const [info, setInfo] = useState<SystemInfo>({ ok: false });
  const [error, setError] = useState<string>();
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const gen = useRef(0); // cancels an older wait when the config changes

  const b = cfg?.backend;
  const url = b ? backendUrl(b) : "";
  const canManage = host.desktop && !!b && b.kind !== "remote";

  // our ComfyUI's output and exit
  useEffect(() => {
    const offs = [
      host.listen<string>("comfy-log", (line) => setLog((l) => (l.length > 800 ? [...l.slice(-600), line] : [...l, line]))),
      host.listen<number | null>("comfy-exit", (code) => {
        setRunning(false);
        setState((s) => (s === "ok" || s === "starting" ? "error" : s));
        setError(code === 0 ? "ComfyUI wurde beendet." : `ComfyUI wurde beendet (Code ${code ?? "?"}). Details im Protokoll.`);
      }),
    ];
    return () => offs.forEach((p) => p.then((off) => off()));
  }, []);

  const waitFor = useCallback(
    async (seconds: number) => {
      const my = ++gen.current;
      const c = new Comfy(url);
      for (let i = 0; i < seconds; i++) {
        if (gen.current !== my) return;
        const r = await c.ping();
        if (gen.current !== my) return;
        if (r.ok) {
          setInfo(r);
          setError(undefined);
          return setState("ok");
        }
        await new Promise((res) => setTimeout(res, 1000));
      }
      if (gen.current === my) setState((s) => (s === "starting" ? "error" : "off"));
    },
    [url],
  );

  const start = useCallback(async () => {
    if (!cfg || !b || !canManage) return;
    setError(undefined);
    setState("starting");
    try {
      // something already answers on that port (started by hand, or still running): use it
      if ((await new Comfy(url).ping()).ok) return waitFor(1);
      await host.invoke("comfy_start", {
        spec: { kind: b.kind, resourceDir: cfg.resourceDir ?? null, comfyDir: b.comfyDir ?? null, python: b.python || null, port: b.port, extraArgs: b.extraArgs },
      });
      setRunning(true);
      await waitFor(START_TIMEOUT_S);
    } catch (e) {
      setState("error");
      setError(String((e as Error)?.message ?? e));
    }
  }, [cfg, b, canManage, url, waitFor]);

  const stop = useCallback(async () => {
    gen.current++;
    await host.invoke("comfy_stop").catch(() => {});
    setRunning(false);
    setState("off");
    setInfo({ ok: false });
  }, []);

  const reconnect = useCallback(() => {
    if (FORCE_DEMO) return;
    setState("checking");
    waitFor(1);
  }, [waitFor]);

  // on start and whenever the backend settings change
  useEffect(() => {
    if (!cfg?.setupDone || FORCE_DEMO) return;
    let cancelled = false;
    (async () => {
      const alive = canManage ? await host.invoke<boolean>("comfy_running").catch(() => false) : false;
      if (cancelled) return;
      setRunning(alive);
      if (canManage && b?.autostart && !alive) start();
      else {
        setState("checking");
        waitFor(alive ? START_TIMEOUT_S : 1);
      }
    })();
    return () => {
      cancelled = true;
      gen.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg?.setupDone, url, b?.kind, b?.comfyDir, b?.python, b?.extraArgs, cfg?.resourceDir]);

  const comfy = useMemo(() => (state === "ok" ? new Comfy(url) : null), [state, url]);
  return { state, info, error, comfy, url, canManage, running, log, start, stop, reconnect };
}

export function backendText(be: Backend): string {
  if (FORCE_DEMO) return "Demo-Modus";
  switch (be.state) {
    case "ok":
      return "ComfyUI verbunden";
    case "starting":
      return "ComfyUI startet …";
    case "checking":
      return "Verbinde …";
    case "error":
      return "ComfyUI-Fehler";
    default:
      return "Nicht verbunden";
  }
}

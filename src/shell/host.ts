// Everything that differs between the desktop app (Tauri) and a plain browser tab (`npm run dev`, demo).
// The desktop app can pick folders, install and start ComfyUI and keep tabs on disk; the browser can only
// talk to a ComfyUI that already runs (with --enable-cors-header).

import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen, type UnlistenFn } from "@tauri-apps/api/event";

export type Platform = "windows" | "macos" | "linux" | "browser";

type SocketHandlers = { onText: (text: string) => void; onError: () => void };
export type Socket = { close: () => void };

const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function guessPlatform(): Platform {
  if (!desktop) return "browser";
  const ua = navigator.userAgent;
  return /Windows/i.test(ua) ? "windows" : /Mac OS X|Macintosh/i.test(ua) ? "macos" : "linux";
}

async function browserSocket(url: string, h: SocketHandlers): Promise<Socket> {
  const ws = new WebSocket(url);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("Keine Verbindung zu ComfyUI"));
  });
  ws.onerror = h.onError;
  ws.onmessage = (ev) => typeof ev.data === "string" && h.onText(ev.data);
  return { close: () => ws.close() };
}

async function desktopSocket(url: string, h: SocketHandlers): Promise<Socket> {
  const { default: TauriSocket } = await import("@tauri-apps/plugin-websocket");
  const ws = await TauriSocket.connect(url).catch(() => {
    throw new Error("Keine Verbindung zu ComfyUI");
  });
  let open = true;
  ws.addListener((msg) => {
    if (msg.type === "Text") h.onText(msg.data);
    else if (msg.type === "Close" && open) h.onError();
  });
  return {
    close: () => {
      open = false;
      ws.disconnect().catch(() => {});
    },
  };
}

export const host = {
  desktop,
  platform: guessPlatform(),

  async fetch(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
    const { timeoutMs, ...rest } = init;
    const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : rest.signal;
    if (!desktop) return fetch(url, { ...rest, signal });
    const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
    return tauriFetch(url, { ...rest, signal, connectTimeout: timeoutMs });
  },

  socket(url: string, h: SocketHandlers): Promise<Socket> {
    return desktop ? desktopSocket(url, h) : browserSocket(url, h);
  },

  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    if (!desktop) return Promise.reject(new Error("Nur in der Desktop-App verfügbar"));
    return tauriInvoke<T>(cmd, args);
  },

  listen<T>(event: string, cb: (payload: T) => void): Promise<UnlistenFn> {
    if (!desktop) return Promise.resolve(() => {});
    return tauriListen<T>(event, (e) => cb(e.payload));
  },

  async pickFolder(title: string, defaultPath?: string): Promise<string | null> {
    if (!desktop) return null;
    const { open } = await import("@tauri-apps/plugin-dialog");
    const r = await open({ directory: true, multiple: false, title, defaultPath });
    return typeof r === "string" ? r : null;
  },

  async openUrl(url: string) {
    if (!desktop) return void window.open(url, "_blank", "noreferrer");
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  },

  async openPath(path: string) {
    if (!desktop) return;
    const { openPath } = await import("@tauri-apps/plugin-opener");
    await openPath(path);
  },
};

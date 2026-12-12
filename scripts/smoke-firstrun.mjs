// Smoke test of the first-run setup in the real desktop app (Windows / WebView2): starts the built exe with
// remote debugging, drives the setup like a user and prints what the window shows and every script error.
// It installs ComfyUI (CPU), then checks that the app installs the replacer's node packs by itself and asks for
// the model licences before downloading.
// Usage: node scripts/smoke-firstrun.mjs <path-to-exe> <resource-dir>
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const [exe, resDir] = process.argv.slice(2);
const port = 9333;
// the test build opens WebView2's debugging port (src-tauri/tauri.smoke.json)
const app = spawn(exe, [], { stdio: "inherit" });
app.on("exit", (code) => console.log(`app exited with ${code}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;
for (let i = 0; i < 60 && !browser; i++) {
  await sleep(1000);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
}
if (!browser) throw new Error("WebView2 did not open a debugging port");
let page;
for (let i = 0; i < 30 && !page; i++) {
  page = browser.contexts().flatMap((c) => c.pages())[0];
  if (!page) await sleep(1000);
}
const errors = [];
page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && errors.push(`console.${m.type()}: ${m.text()}`));
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}\n${e.stack ?? ""}`));
page.on("crash", () => errors.push("RENDERER CRASHED"));

const show = async (label) => {
  const text = await page.evaluate(() => document.body.innerText).catch((e) => `<<${e.message}>>`);
  const nodes = await page.evaluate(() => document.getElementById("root")?.childElementCount ?? -1).catch(() => -2);
  console.log(`\n===== ${label} (root children: ${nodes}) =====\n${String(text).slice(0, 1500)}`);
  while (errors.length) console.log("!!", errors.shift());
};

let ok = false;
try {
  await page.waitForLoadState("load");
  await sleep(3000);
  await show("start");
  await page.fill(".firstrun input.field", resDir);
  await sleep(1500);
  await show("folder typed");
  await page.click("text=Continue");
  await sleep(2000);
  await show("after Continue");
  await page.click(".choice >> nth=0");
  await sleep(2000);
  await show("install step");
  // the runner has no GPU: CPU-only PyTorch (the app then starts ComfyUI with --cpu)
  await page.click("button:has-text('CPU only')");
  await page.click("button:has-text('Install')");
  // the whole installation, until the app offers to start ComfyUI
  for (let t = 0; ; t += 15) {
    if (await page.isVisible("button:has-text('Start ComfyUI')")) break;
    if (await page.isVisible("button:has-text('Try again')")) throw new Error("ComfyUI installation failed");
    if (t > 1800) throw new Error("ComfyUI installation took longer than 30 minutes");
    if (t % 60 === 0) await show(`installing ${t}s`);
    await sleep(15000);
  }
  await show("installed");
  await page.click("button:has-text('Start ComfyUI')");

  // the built-in replacer needs node packs: the app installs them by itself, restarts ComfyUI and checks again
  const need = ["WN_RippleClip", "WN_RippleApply", "WN_RippleOutput", "WN_VAEDeGrid", "RemakeConditioning", "RemakeNoise", "RemakeKeyframeUntil", "H3MemoryOptimization", "H3SparseAttention"];
  let missing = need;
  for (let t = 0; t <= 1500 && missing.length; t += 15) {
    await sleep(15000);
    const info = await fetch("http://127.0.0.1:8188/object_info").then((r) => r.json(), () => null);
    if (info) missing = need.filter((c) => !info[c]);
    if (t % 60 === 0) await show(`setting up tabs ${t}s – nodes still missing: ${missing.join(", ") || "none"}`);
  }
  if (missing.length) throw new Error(`ComfyUI still lacks ${missing.join(", ")}`);
  console.log("all replacer nodes are loaded");
  // the ideogram tab: its nodes are ComfyUI core (0.48+); ComfyUI-RMBG only adds the optional mask, so report it without failing
  {
    const info = await fetch("http://127.0.0.1:8188/object_info").then((r) => r.json(), () => ({}));
    const ideo = ["Ideogram46MagicPrompt", "Ideogram46Snapback", "Ideogram4Scheduler", "ReferenceMultiLatent", "SAM3Segment"];
    console.log(`ideogram nodes: ${ideo.map((c) => `${c} ${info[c] ? "ok" : "MISSING"}`).join(", ")}`);
    if (!info.SAM3Segment) {
      // why ComfyUI-RMBG did not load: its import error from ComfyUI's own log
      const logs = await fetch("http://127.0.0.1:8188/internal/logs").then((r) => r.json(), () => "");
      const lines = String(logs).split("\n");
      const at = lines.map((l, i) => (/rmbg|sam3/i.test(l) ? i : -1)).filter((i) => i >= 0);
      const show = new Set(at.flatMap((i) => [...Array(16).keys()].map((k) => i - 4 + k)));
      console.log(`ComfyUI log around ComfyUI-RMBG:\n${[...show].filter((i) => i >= 0 && i < lines.length).sort((a, b) => a - b).map((i) => lines[i]).join("\n").slice(-6000)}`);
    }
  }

  // models wait for the licence confirmation; nothing big is downloaded here
  await page.waitForSelector("[aria-label='Set up tabs'] >> text=Models", { timeout: 120000 });
  await show("models offered");
  const download = page.locator("[aria-label='Set up tabs'] button:has-text('Download')");
  if (!(await download.isDisabled())) throw new Error("Models can be downloaded without confirming the licences");
  await page.click("[aria-label='Set up tabs'] input[type=checkbox]");
  if (await download.isDisabled()) throw new Error("Confirming the licences does not enable the download");
  console.log("licence confirmation gates the model download");
  ok = true;
} catch (e) {
  console.log("SCRIPT ERROR", e);
  await show("on error");
} finally {
  await browser.close().catch(() => {});
  app.kill();
  spawn("taskkill", ["/IM", "python.exe", "/T", "/F"]); // our ComfyUI
  console.log(ok ? "SMOKE OK" : "SMOKE FAILED");
  process.exit(ok ? 0 : 1);
}

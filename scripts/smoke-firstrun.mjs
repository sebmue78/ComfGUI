// Smoke test of the first-run setup in the real desktop app (Windows / WebView2): starts the built exe with
// remote debugging, drives the setup like a user and prints what the window shows and every script error.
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

try {
  await page.waitForLoadState("load");
  await sleep(3000);
  await show("start");
  await page.fill(".firstrun input.field", resDir);
  await sleep(1500);
  await show("folder typed");
  await page.click("text=Weiter");
  await sleep(2000);
  await show("after Weiter");
  await page.click(".choice >> nth=0");
  await sleep(2000);
  await show("install step");
  await page.click("button:has-text('Installieren')");
  for (let t = 10; t <= 120; t += 10) {
    await sleep(10000);
    await show(`installing ${t}s`);
  }
} catch (e) {
  console.log("SCRIPT ERROR", e);
  await show("on error");
} finally {
  await browser.close().catch(() => {});
  app.kill();
  process.exit(0);
}

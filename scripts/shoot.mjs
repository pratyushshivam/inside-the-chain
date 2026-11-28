// Capture tool: starts the Vite dev server in-process, opens headed Chrome,
// runs a list of steps and saves screenshots to the given folder.
//   node scripts/shoot.mjs <outDir> <steps.json>
// steps: [{ "wait": 5 }, { "eval": "js" }, { "shot": "name" }, { "click": [x,y] }]
import { createServer } from "vite";
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
// playwright-core is not a dependency; point PW_CORE at any installed copy
const { chromium } = require(process.env.PW_CORE || "playwright-core");

const [outDir, stepsFile, w = "1600", h = "900", query = "?debug"] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const steps = JSON.parse(readFileSync(stepsFile, "utf8"));
const server = await createServer({ root: process.cwd(), server: { port: 5270, strictPort: false }, logLevel: "error" });
await server.listen();
const url = server.resolvedUrls.local[0] + query;
const browser = await chromium.launch({ channel: "chrome", headless: false, args: ["--autoplay-policy=no-user-gesture-required", ...(process.env.INTEL ? ["--force_low_power_gpu"] : [])] });
const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: Number(process.env.SCALE || 1), ...(process.env.RECORD ? { recordVideo: { dir: process.env.RECORD, size: { width: +w, height: +h } } } : {}), ...(process.env.MOBILE ? { isMobile: true, hasTouch: true } : {}) });
const page = await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") console.log("[page]", m.type(), m.text().slice(0, 300)); });
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
await page.goto(url);
for (const s of steps) {
  if (s.wait) await page.waitForTimeout(s.wait * 1000);
  if (s.eval) { const r = await page.evaluate(s.eval).catch((e) => "ERR " + e.message); if (r !== undefined && r !== null) console.log("eval:", typeof r === "string" ? r : JSON.stringify(r)); }
  if (s.shot) { await page.screenshot({ path: `${outDir}/${s.shot}.png` }); console.log("shot", s.shot); }
  if (s.click) await page.mouse.click(s.click[0], s.click[1]);
  if (s.key) await page.keyboard.press(s.key);
}
await ctx.close();
await browser.close();
await server.close();

// Frame-by-frame film capture. The page runs on a virtual clock that steps
// exactly 1/fps per frame, so every frame is sharp and motion is perfectly even
// however slowly the screenshots are taken. Live data keeps arriving in real time.
//   node scripts/film.mjs <outDir> <shots.mjs> <w> <h> [scale] [fps]
// shots.mjs exports { warmup: seconds, length: seconds, cues: [{ at, js }] }.
import { createServer } from "vite";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW_CORE || "playwright-core");

const [outDir, shotsFile, w = "1080", h = "1350", scale = "1.5", fpsArg = "30"] = process.argv.slice(2);
const fps = Number(fpsArg);
const plan = (await import(pathToFileURL(shotsFile).href)).default;
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const server = await createServer({ root: process.cwd(), server: { port: 5272, strictPort: false }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ channel: "chrome", headless: false });
const ctx = await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: +scale });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("[pageerror]", e.message));

// The virtual clock: off during warm-up, then performance.now and rAF are ours.
await page.addInitScript(() => {
  const realNow = performance.now.bind(performance);
  const realRaf = window.requestAnimationFrame.bind(window);
  let film = false;
  let vt = 0;
  let queue = [];
  performance.now = () => (film ? vt : realNow());
  window.requestAnimationFrame = (cb) => {
    if (film) {
      queue.push(cb);
      return queue.length;
    }
    return realRaf(cb);
  };
  window.__filmStart = () => {
    vt = realNow();
    film = true;
  };
  window.__step = (dt) => {
    vt += dt * 1000;
    const q = queue;
    queue = [];
    for (const cb of q) cb(vt);
  };
});

await page.goto(server.resolvedUrls.local[0] + "?debug&clean");
await page.waitForTimeout(3000);
if (plan.atLoad) await page.evaluate(plan.atLoad);
console.log(`warming up ${plan.warmup} s`);
await page.waitForTimeout(plan.warmup * 1000);
if (plan.before) console.log("before:", await page.evaluate(plan.before));
await page.evaluate(() => window.__filmStart());
// the first real rAF callback may still be pending: give it one beat to land in our queue
await page.waitForTimeout(200);

const frames = Math.round(plan.length * fps);
const cues = [...plan.cues].sort((a, b) => a.at - b.at);
let ci = 0;
const t0 = Date.now();
for (let f = 0; f < frames; f++) {
  const t = f / fps;
  while (ci < cues.length && cues[ci].at <= t) {
    const r = await page.evaluate(cues[ci].js).catch((e) => "ERR " + e.message);
    if (r !== undefined && r !== null) console.log(`  ${t.toFixed(2)}s cue:`, r);
    ci++;
  }
  await page.evaluate((dt) => window.__step(dt), 1 / fps);
  await page.screenshot({ path: `${outDir}/f${String(f).padStart(5, "0")}.jpg`, type: "jpeg", quality: 95 });
  if (f % 150 === 0) console.log(`frame ${f}/${frames}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
await ctx.close();
await browser.close();
await server.close();
console.log("done");

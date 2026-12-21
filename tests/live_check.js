// Checks the live site: every file loads, no console or security-policy errors, worker installs,
// fonts are the real ones, and the main screen works against a fake GitHub. node tests/live_check.js
const { chromium } = require("playwright");
const EXE = "C:/Users/jadea/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe";
const BASE = "https://jaderiley.github.io/fifty/";
const KEY = "github_pat_TESTONLY_" + "x".repeat(40);
const D = new Date(), DAY = [D.getFullYear(), D.getMonth() + 1, D.getDate()].map(x => String(x).padStart(2, "0")).join("-");
const NOTE = "### Push-up log\n- " + DAY + ": 22 (16 at 09:58, 6 at 22:38), past the 20 minimum\n";
(async () => {
  const b = await chromium.launch({ executablePath: EXE });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  let text = NOTE, sha = "s0", n = 0;
  await ctx.route("https://api.github.com/**", async r => {
    if (r.request().method() === "GET") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sha, content: Buffer.from(text).toString("base64") }) });
    const body = JSON.parse(r.request().postData()); text = Buffer.from(body.content, "base64").toString(); sha = "s" + ++n;
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ content: { sha } }) });
  });
  const p = await ctx.newPage();
  const errs = [], bad = [];
  p.on("console", m => { if (m.type() === "error" || /Content Security Policy/i.test(m.text())) errs.push(m.text()); });
  p.on("pageerror", e => errs.push(e.message));
  p.on("response", r => { if (r.url().startsWith(BASE) && r.status() >= 400) bad.push(r.status() + " " + r.url()); });
  await p.goto(BASE, { waitUntil: "networkidle" });
  await p.waitForSelector('[data-step="key"]:not([hidden])');
  const fonts = await p.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter(f => f.status === "loaded").map(f => f.family + " " + f.weight); });
  const sw = await p.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
  const man = await p.evaluate(async () => (await (await fetch("manifest.webmanifest")).json()).name);
  await p.fill("#key-input", KEY); await p.click("#key-save"); await p.click("#found-go");
  await p.fill("#log-n", "10"); await p.click("#log-add");
  for (let i = 0; i < 50 && !text.includes("32 ("); i++) await p.waitForTimeout(100);
  await p.waitForTimeout(600);
  await p.screenshot({ path: "tests/shots/live-home.png" });
  const grid = await p.evaluate(() => [...document.querySelectorAll("#grid .g-l")].map(e => e.textContent).join(""));
  console.log("day letters:", grid);
  if (grid !== "MTWTFSS") errs.push("grid day letters missing");
  console.log(JSON.stringify({ fonts, sw, manifest: man, wroteLine: text.split("\n")[1], httpErrors: bad, consoleErrors: errs }, null, 1));
  await b.close();
  if (bad.length || errs.length || !sw || fonts.length < 3 || !text.includes(`- ${DAY}: 32 (`)) process.exit(1);
})();

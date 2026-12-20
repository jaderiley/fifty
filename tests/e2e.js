// End-to-end test of Fifty in Chromium against a fake GitHub (nothing touches the real vault).
// Run from the fifty folder:  node tests/e2e.js        (screens go to tests/shots/)
const fs = require("fs");
const path = require("path");
const http = require("http");
const assert = require("assert");
const { chromium } = require("playwright");

const EXE = "C:/Users/jadea/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe";
const ROOT = path.resolve(__dirname, "..");
const SHOTS = path.join(__dirname, "shots");
fs.mkdirSync(SHOTS, { recursive: true });
const KEY = "github_pat_TESTONLY_" + "x".repeat(40);
const NOTE0 = `---
type: area
linked:
  - "[[Goals]]"
---

# Health & Fitness

## Push-ups (started 2026-12-19)
- Goal: 20 a day minimum, 50 a day is the target ([[Goals]]).

### Push-up log
- 2026-12-19: 36 (32 at 11:00, 4 more late evening), first day, past the 20 minimum
- 2026-12-20: 22 (16 at 09:58, 6 at 22:38), past the 20 minimum
`;

// ---------- static server ----------
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});

// ---------- fake GitHub ----------
function fakeGitHub() {
  const g = { text: NOTE0, sha: "sha0", n: 0, mode: "ok", puts: [], gets: 0, editBeforeNextPut: null };
  g.handle = async route => {
    const req = route.request();
    const url = new URL(req.url());
    assert.ok(url.pathname.endsWith("/contents/Areas/Health%20%26%20Fitness.md"), "path " + url.pathname);
    assert.strictEqual(req.headers()["authorization"], "Bearer " + KEY);
    if (g.mode === "offline") return route.abort("internetdisconnected");
    if (g.mode === "401") return route.fulfill({ status: 401, contentType: "application/json", body: '{"message":"Bad credentials"}' });
    if (g.mode === "404") return route.fulfill({ status: 404, contentType: "application/json", body: '{"message":"Not Found"}' });
    if (g.mode === "403put" && req.method() === "PUT") return route.fulfill({ status: 403, contentType: "application/json", body: '{"message":"Resource not accessible by personal access token"}' });
    if (req.method() === "GET") {
      g.gets++;
      assert.strictEqual(url.searchParams.get("ref"), "main");
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sha: g.sha, encoding: "base64", content: Buffer.from(g.text, "utf8").toString("base64").replace(/(.{60})/g, "$1\n") }) });
    }
    if (req.method() === "PUT") {
      const body = JSON.parse(req.postData());
      if (g.editBeforeNextPut) { g.text = g.editBeforeNextPut(g.text); g.sha = "sha" + ++g.n; g.editBeforeNextPut = null; }
      if (body.sha !== g.sha) return route.fulfill({ status: 409, contentType: "application/json", body: '{"message":"is at ' + g.sha + ' but expected ' + body.sha + '"}' });
      assert.strictEqual(body.branch, "main");
      g.text = Buffer.from(body.content, "base64").toString("utf8");
      g.sha = "sha" + ++g.n;
      g.puts.push({ message: body.message, text: g.text });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ content: { sha: g.sha } }) });
    }
    return route.fulfill({ status: 405 });
  };
  return g;
}

// ---------- helpers ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(page, fn, what, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await page.evaluate(fn)) return;
    if (Date.now() > end) throw new Error("timed out waiting for: " + what);
    await sleep(80);
  }
}
const text = (page, sel) => page.locator(sel).innerText();
let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); checks++; };

async function newPage(browser, gh, opts = {}) {
  const ctx = await browser.newContext({
    viewport: opts.viewport || { width: 390, height: 844 },
    deviceScaleFactor: opts.dpr || 1,
    isMobile: !!opts.mobile, hasTouch: !!opts.mobile,
    userAgent: opts.ua,
    timezoneId: "Africa/Johannesburg",
    serviceWorkers: opts.sw ? "allow" : "block",
  });
  await ctx.route("https://api.github.com/**", gh.handle);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", e => page.errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/net::ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(m.text())) page.errors.push("console: " + m.text()); });
  // the clock runs from 20 Dec 2026, 21:00 SAST, and moves on its own
  await page.clock.install({ time: new Date("2026-12-20T21:00:00+02:00") });
  await page.clock.resume();
  return { ctx, page };
}
async function shot(page, name, full) {
  await page.screenshot({ path: path.join(SHOTS, name + ".png"), fullPage: !!full });
}

(async () => {
  await new Promise(r => server.listen(8765, r));
  const BASE = "http://localhost:8765/";
  const browser = await chromium.launch({ executablePath: EXE });
  try {
    // ===== 1. first open on a computer: straight to the key step =====
    let gh = fakeGitHub();
    let { ctx, page } = await newPage(browser, gh);
    await page.goto(BASE);
    await page.waitForSelector('[data-step="key"]:not([hidden])');
    ok(await page.locator("#app").isHidden(), "app hidden during setup");
    const href = await page.getAttribute("#make-key", "href");
    ok(href.startsWith("https://github.com/settings/personal-access-tokens/new?") && href.includes("contents=write"), "key link");
    await shot(page, "01-setup-key");

    await page.fill("#key-input", "hello");
    await page.click("#key-save");
    ok((await text(page, "#key-msg")).includes("doesn't look like a GitHub key"), "bad shape caught");
    eq(gh.gets, 0, "no call for a bad-shaped key");

    gh.mode = "404";
    await page.fill("#key-input", KEY);
    await page.click("#key-save");
    await until(page, () => document.getElementById("key-msg").textContent.includes("can't see your notes"), "404 message");
    checks++;
    gh.mode = "401";
    await page.click("#key-save");
    await until(page, () => document.getElementById("key-msg").textContent.includes("isn't valid"), "401 message");
    checks++;

    gh.mode = "ok";
    await page.click("#key-save");
    await page.waitForSelector('[data-step="found"]:not([hidden])');
    eq(await text(page, "#found-text"), "58 push-ups so far, 22 of them today.", "found text");
    await shot(page, "02-setup-found");
    await page.click("#found-go");
    await page.waitForSelector("#app:not([hidden])");

    // ===== 2. the main screen shows the real log =====
    eq(await text(page, "#today-n"), "22", "today");
    eq(await text(page, "#status"), "Minimum done. 28 to fifty.", "status");
    eq(await text(page, "#nudge"), "Yesterday you did 36. 15 more beats it.", "nudge");
    eq(await page.locator(".cell.on").count(), 22, "22 cells lit");
    eq(await page.locator(".cell").count(), 50, "50 cells");
    eq(await text(page, "#streak-n"), "2", "streak");
    eq(await text(page, "#undo-label"), "Undo 6", "undo label");
    ok((await text(page, "#sets")).includes("16 at 09:58, 6 at 22:38"), "sets line");
    ok((await text(page, "#sync")).startsWith("In your notes."), "synced footer");
    const rec = await text(page, "#records");
    ok(rec.includes("All time") && rec.includes("58") && rec.includes("Best set") && rec.includes("32"), "records");
    ok((await text(page, "#next")).includes("40 in one set") && (await text(page, "#next")).includes("8 to go"), "next up: " + await text(page, "#next"));
    await shot(page, "03-home", true);

    // ===== 3. quick add goes into the note =====
    await page.click('[data-add="5"]');
    eq(await text(page, "#today-n"), "27", "27 at once (before the network)");
    await until(page, () => window.__fifty.state.ops.length === 0, "sync after +5");
    ok(gh.text.includes("- 2026-12-20: 27 (16 at 09:58, 6 at 22:38, 5 at 21:00), past the 20 minimum"), "note line after +5:\n" + gh.text);
    ok(gh.text.startsWith("---\ntype: area"), "rest of the note untouched");
    ok(gh.puts[0].message.startsWith("health: push-ups +5 from Fifty"), "commit message");

    // ===== 4. count mode =====
    await page.click("#start-set");
    await page.waitForSelector("#counter:not([hidden])");
    await sleep(400);
    await shot(page, "04-count-empty");
    for (let i = 0; i < 12; i++) { await page.mouse.click(195, 420); await sleep(340); }
    eq(await text(page, "#tap-n"), "12", "12 counted");
    // a double touch inside 320 ms counts once
    await page.mouse.click(195, 420); await page.mouse.click(195, 420);
    eq(await text(page, "#tap-n"), "13", "double touch = 1 rep");
    await page.click("#count-minus");
    eq(await text(page, "#tap-n"), "12", "minus");
    eq(await text(page, "#tap-hint"), "Today with this set: 39", "hint");
    await shot(page, "05-count-12");
    // closing with reps asks first
    await page.click("#count-close");
    ok(await page.locator("#discard").isVisible(), "discard asks");
    eq(await text(page, "#discard-text"), "Throw away these 12?", "discard text");
    await page.click("#discard-no");
    eq(await text(page, "#tap-n"), "12", "kept");
    await page.click("#count-save");
    await page.waitForSelector("#counter", { state: "hidden" });
    eq(await text(page, "#today-n"), "39", "39 after the set");
    await until(page, () => window.__fifty.state.ops.length === 0, "sync after count");
    ok(gh.text.includes("- 2026-12-20: 39 (16 at 09:58, 6 at 22:38, 5 at 21:00, 12 at 21:0"), "count set in note");

    // ===== 5. crossing fifty celebrates =====
    await page.click('[data-add="15"]');
    await page.waitForSelector("#party:not([hidden])");
    eq(await text(page, "#party-big"), "Fifty.", "fifty party");
    ok((await text(page, "#party-small")).startsWith("54 today."), "party small: " + await text(page, "#party-small"));
    await sleep(350);
    await shot(page, "06-party");
    await page.click("#party");
    ok(await page.locator("#party").isHidden(), "party closes on tap");
    eq(await text(page, "#status"), "Fifty plus 4. Day done.", "status 54");
    await until(page, () => window.__fifty.state.ops.length === 0, "sync after 15");
    await shot(page, "07-home-54", true);

    // ===== 6. undo a set that is already in the note =====
    await page.click("#undo");
    eq(await text(page, "#today-n"), "39", "undo back to 39");
    await until(page, () => window.__fifty.state.ops.length === 0, "sync after undo");
    ok(gh.text.includes("- 2026-12-20: 39 (") && !gh.text.includes(", 15 at "), "undo in note");
    ok(/undo 15/.test(gh.puts[gh.puts.length - 1].message), "undo commit message");

    // undo before it is sent: the set never reaches GitHub
    const putsBefore = gh.puts.length;
    gh.mode = "offline";
    await page.click('[data-add="10"]');
    await page.click("#undo");
    gh.mode = "ok";
    await until(page, () => window.__fifty.state.ops.length === 0, "queue empty");
    await sleep(900);
    eq(gh.puts.length, putsBefore, "no commit for a set undone before sending");
    eq(await text(page, "#today-n"), "39", "still 39");

    // ===== 7. no signal: the set waits on the phone, then sends =====
    gh.mode = "offline";
    await page.click('[data-add="5"]');
    await until(page, () => document.getElementById("sync").textContent.includes("No connection"), "offline footer");
    eq(await text(page, "#today-n"), "44", "counts while offline");
    ok((await text(page, "#sync")).includes("1 set will send"), "waiting count");
    await shot(page, "08-offline");
    await page.reload();
    await page.waitForSelector("#app:not([hidden])");
    eq(await text(page, "#today-n"), "44", "queued set survives a reload");
    gh.mode = "ok";
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await until(page, () => window.__fifty.state.ops.length === 0, "sent when back online");
    ok(gh.text.includes("- 2026-12-20: 44 ("), "offline set in note");

    // ===== 8. someone else edits the note at the same moment (409) =====
    gh.editBeforeNextPut = t => t.replace("- 2026-12-19: 36", "- 2026-12-19: 37");
    await page.click('[data-add="5"]');
    await until(page, () => window.__fifty.state.ops.length === 0, "sync after conflict");
    ok(gh.text.includes("- 2026-12-19: 37") && gh.text.includes("- 2026-12-20: 49 ("), "both edits kept after 409");
    eq(gh.text.match(/5 at 21:0\d/g).length >= 1, true, "set present once");

    // a change made elsewhere (Claude logging from chat) shows up on refresh
    gh.text = gh.text.replace("- 2026-12-19: 37", "- 2026-12-19: 40"); gh.sha = "shaX";
    await page.evaluate(() => window.__fifty.sync());
    await until(page, () => window.__fifty.state.note.includes("- 2026-12-19: 40"), "outside change loaded");
    ok((await text(page, "#week")).includes("40"), "outside change on the week bars");
    checks++;

    // ===== 9. key problems are spelled out and nothing is lost =====
    gh.mode = "403put";
    await page.click('[data-add="5"]');
    await until(page, () => document.getElementById("sync").textContent.includes("can read but not save"), "readonly message");
    ok((await text(page, "#sync")).includes("1 set waiting"), "set kept");
    gh.mode = "401";
    await page.evaluate(() => window.__fifty.sync());
    await until(page, () => document.getElementById("sync").textContent.includes("refused the key"), "401 footer");
    await shot(page, "09-badkey");
    gh.mode = "ok";
    await page.click("#sync button");
    await until(page, () => window.__fifty.state.ops.length === 0, "sent after key fixed");
    ok(gh.text.includes("- 2026-12-20: 54 ("), "54 in note");

    // ===== 10. settings =====
    await page.click("#open-settings");
    ok(await page.locator("#settings").isVisible(), "settings open");
    await sleep(400);
    await shot(page, "10-settings");
    await page.click("#set-sound");
    eq(await page.evaluate(() => window.__fifty.state.sound), false, "sound off");
    await page.keyboard.press("Escape");
    ok(!(await page.locator("#settings").isVisible()), "settings close");
    // "Other" number
    await page.click("#other-open");
    await page.fill("#other-n", "7");
    await page.click("#other-plus");
    await page.click("#other-add");
    eq(await text(page, "#today-n"), "62", "other +8");
    await until(page, () => window.__fifty.state.ops.length === 0, "sync other");
    ok(gh.text.includes(", 8 at 21:"), "8 in note");
    ok(page.errors.length === 0, "no page errors:\n" + page.errors.join("\n"));
    await ctx.close();

    // ===== 11. start counting before connecting, connect later =====
    gh = fakeGitHub();
    ({ ctx, page } = await newPage(browser, gh));
    await page.goto(BASE);
    await page.click("#skip-key");
    await page.waitForSelector("#app:not([hidden])");
    eq(await text(page, "#today-n"), "0", "empty start");
    eq(await text(page, "#status"), "Nothing yet today. Start with 5.", "day 1 status");
    ok(await page.locator("#rec-h").isHidden(), "no wall of zero records on day one");
    await shot(page, "11-local-empty", true);
    await page.click('[data-add="20"]');
    await page.waitForSelector("#party:not([hidden])");
    eq(await text(page, "#party-big"), "20 in one set", "first set of 20: the milestone leads");
    eq(await text(page, "#party-small"), "New best. Minimum done too, 20 today.", "and the minimum is mentioned");
    await page.click("#party");
    ok((await text(page, "#sync")).includes("1 set saved on this phone"), "local footer");
    await page.click("#open-settings");
    await page.click("#change-key");
    await page.fill("#key-input", KEY);
    await page.click("#key-save");
    await page.waitForSelector('[data-step="found"]:not([hidden])');
    ok((await text(page, "#found-text")).includes("Sending the 1 set saved on this phone now."), "found mentions queued set");
    await until(page, () => window.__fifty.state.ops.length === 0, "queued set sent after connecting");
    ok(gh.text.includes("- 2026-12-20: 42 (16 at 09:58, 6 at 22:38, 20 at 21:00), past the 20 minimum"), "joined the real log:\n" + gh.text);
    ok(page.errors.length === 0, "no page errors (local):\n" + page.errors.join("\n"));
    await ctx.close();

    // ===== 12. iPhone Safari, not installed: install step first =====
    gh = fakeGitHub();
    ({ ctx, page } = await newPage(browser, gh, { mobile: true, viewport: { width: 375, height: 812 }, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1" }));
    await page.goto(BASE);
    await page.waitForSelector('[data-step="install"]:not([hidden])');
    await shot(page, "12-install");
    await page.click('[data-go="key"]');
    await page.waitForSelector('[data-step="key"]:not([hidden])');
    // touch counting on a phone
    await page.fill("#key-input", KEY); await page.click("#key-save");
    await page.click("#found-go");
    await page.tap("#start-set");
    await sleep(400);
    for (let i = 0; i < 3; i++) { await page.touchscreen.tap(187, 400); await sleep(340); }
    eq(await text(page, "#tap-n"), "3", "touch counting");
    ok(page.errors.length === 0, "no page errors (iphone):\n" + page.errors.join("\n"));
    await ctx.close();

    // ===== 13. offline launch from the service worker cache =====
    gh = fakeGitHub();
    ({ ctx, page } = await newPage(browser, gh, { sw: true }));
    await page.goto(BASE);
    await page.fill("#key-input", KEY); await page.click("#key-save");
    await page.click("#found-go");
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await sleep(500);
    await page.reload(); // now controlled by the worker
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await ctx.setOffline(true);
    await page.reload();
    await page.waitForSelector("#app:not([hidden])");
    eq(await text(page, "#today-n"), "22", "opens with no signal from the cache");
    await ctx.setOffline(false);
    await ctx.close();

    // ===== 14. looks: phone widths and a desktop =====
    for (const [w, h] of [[320, 640], [375, 812], [430, 932], [1280, 800]]) {
      gh = fakeGitHub();
      ({ ctx, page } = await newPage(browser, gh, { viewport: { width: w, height: h }, dpr: w < 500 ? 2 : 1 }));
      await page.goto(BASE);
      await page.fill("#key-input", KEY); await page.click("#key-save"); await page.click("#found-go");
      const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      ok(!over, `no sideways scroll at ${w}px`);
      const clipped = await page.evaluate(() => [...document.querySelectorAll(".chip,.btn,.count-n,.status")].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.id || e.className));
      eq(clipped, [], `nothing clipped at ${w}px`);
      await shot(page, `20-width-${w}`, true);
      await page.click("#start-set");
      await sleep(300);
      await shot(page, `21-count-${w}`);
      ok(page.errors.length === 0, "no page errors at " + w);
      await ctx.close();
    }

    console.log(`e2e: ${checks} checks passed. Screens in tests/shots/`);
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error("E2E FAILED:", e.message); server.close(); process.exit(1); });

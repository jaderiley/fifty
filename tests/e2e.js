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
- 2026-12-19: 36 (20 at 11:00, 12 at 11:00, 4 more late evening), first day, past the 20 minimum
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
async function logSet(page, n) { await page.fill("#log-n", String(n)); await page.click("#log-add"); }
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
    ok(rec.includes("All time") && rec.includes("58") && rec.includes("Best set") && rec.includes("20"), "records");
    eq(await page.locator("#next li").count(), 3, "three next up");
    eq(await page.locator("#ach-latest .bdg").count(), 4, "four latest badges");
    await shot(page, "03-home", true);

    // ===== 3. quick add goes into the note =====
    await logSet(page, 5);
    eq(await text(page, "#today-n"), "27", "27 at once (before the network)");
    await until(page, () => window.__fifty.state.ops.length === 0, "sync after +5");
    ok(gh.text.includes("- 2026-12-20: 27 (16 at 09:58, 6 at 22:38, 5 at 21:00), past the 20 minimum"), "note line after +5:\n" + gh.text);
    ok(gh.text.startsWith("---\ntype: area"), "rest of the note untouched");
    ok(gh.puts[0].message.startsWith("health: push-ups +5 from Fifty"), "commit message");

    // ===== 4. the number box =====
    eq(await page.inputValue("#log-n"), "5", "box remembers the last set size");
    eq(await text(page, "#log-add"), "Add 5", "button says what it adds");
    await page.click('[data-pick="10"]');
    eq(await page.inputValue("#log-n"), "10", "pick sets the number");
    eq(await page.getAttribute('[data-pick="10"]', "aria-pressed"), "true", "picked chip marked");
    await page.click("#log-plus"); await page.click("#log-plus");
    eq(await text(page, "#log-add"), "Add 12", "plus twice");
    await page.click("#log-minus");
    eq(await page.inputValue("#log-n"), "11", "minus");
    await page.fill("#log-n", "");
    ok(await page.locator("#log-add").isDisabled(), "empty box can't add");
    await page.fill("#log-n", "12");
    await page.press("#log-n", "Enter");
    eq(await text(page, "#today-n"), "39", "39 after typing 12 and Enter");
    await until(page, () => window.__fifty.state.ops.length === 0, "sync after 12");
    ok(gh.text.includes("- 2026-12-20: 39 (16 at 09:58, 6 at 22:38, 5 at 21:00, 12 at 21:0"), "typed set in note");
    await page.fill("#log-n", "0");
    ok(await page.locator("#log-add").isDisabled(), "0 can't be added");
    await page.press("#log-n", "Enter");
    eq(await text(page, "#today-n"), "39", "Enter on 0 logs nothing");
    await page.fill("#log-n", "9999");
    ok(await page.locator("#log-add").isDisabled(), "over 500 can't add");
    await shot(page, "05-log-box");

    // ===== 5. crossing fifty celebrates =====
    await logSet(page, 15);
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
    await logSet(page, 10);
    await page.click("#undo");
    gh.mode = "ok";
    await until(page, () => window.__fifty.state.ops.length === 0, "queue empty");
    await sleep(900);
    eq(gh.puts.length, putsBefore, "no commit for a set undone before sending");
    eq(await text(page, "#today-n"), "39", "still 39");

    // ===== 7. no signal: the set waits on the phone, then sends =====
    gh.mode = "offline";
    await logSet(page, 5);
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
    await logSet(page, 5);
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
    await logSet(page, 5);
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

    // ===== 9a. add an earlier set =====
    eq(await page.inputValue("#late-day"), "2026-12-19", "starts on yesterday");
    ok(await page.locator("#late-add").isDisabled(), "needs a time first");
    eq(await text(page, "#late-add"), "Pick a time", "says what is missing");
    await page.fill("#late-n", "7"); await page.fill("#late-at", "19:30");
    eq(await text(page, "#late-add"), "Add 7 yesterday at 19:30", "button spells it out");
    await page.locator("#late-form").scrollIntoViewIfNeeded();
    await shot(page, "09a-late");
    await page.click("#late-add");
    if (await page.locator("#party").isVisible()) await page.click("#party");
    await until(page, () => window.__fifty.state.ops.length === 0, "late set sent");
    ok(gh.text.includes("- 2026-12-19: 47 (20 at 11:00, 12 at 11:00, 4 more late evening, 7 at 19:30)"), "late set in note:\n" + gh.text);
    eq(await text(page, "#today-n"), "54", "today unchanged");
    eq(await page.inputValue("#late-at"), "", "time cleared");
    eq(await page.locator("#late-sets li").count(), 3, "that day's sets listed");
    await page.click("#late-sets li:last-child button");
    await until(page, () => window.__fifty.state.ops.length === 0, "removal sent");
    ok(gh.text.includes("- 2026-12-19: 40 (20 at 11:00, 12 at 11:00, 4 more late evening)"), "late set removed");
    await page.fill("#late-day", "2026-12-17"); await page.fill("#late-at", "21:00");
    eq(await text(page, "#late-head"), "Thu 17 Dec: nothing logged", "empty day");
    await page.click("#late-add");
    if (await page.locator("#party").isVisible()) await page.click("#party");
    await until(page, () => window.__fifty.state.ops.length === 0, "new day sent");
    ok(gh.text.includes("- 2026-12-17: 7 (7 at 21:00)\n- 2026-12-19:"), "missed day in date order");
    await page.click("#late-sets li button");
    await until(page, () => window.__fifty.state.ops.length === 0, "new day removed");
    ok(!gh.text.includes("2026-12-17"), "empty day line gone");
    await page.fill("#late-day", "2026-12-20"); await page.fill("#late-at", "23:59");
    ok(await page.locator("#late-add").isDisabled(), "a time still to come can't be added");
    await page.fill("#late-at", "");

    // ===== 9b. the achievements page =====
    const total = await page.evaluate(() => FiftyLogic.ACHIEVEMENTS.length);
    await page.evaluate(() => window.scrollTo(0, 500));
    await page.click("#ach-all");
    ok(await page.locator("#app").isHidden() && await page.locator("#badges").isVisible(), "badges page open");
    eq(await page.locator("#badge-list .bdg").count(), total, "every badge listed");
    const got = Number(await text(page, "#tally-n"));
    eq(await page.locator("#badge-list .bdg:not(.off)").count(), got, "count matches the lit ones");
    ok(got > 20 && await page.locator('#badge-list .bdg.off[data-id="set-25"]').count() === 1 && await page.locator('#badge-list .bdg:not(.off)[data-id="day-50"]').count() === 1, "50 day lit, 25 set grey");
    await page.click('[data-show="locked"]');
    eq(await page.locator("#badge-list .bdg").count(), total - got, "locked filter");
    await page.click('[data-show="earned"]');
    eq(await page.locator("#badge-list .bdg").count(), got, "earned filter");
    await page.click('#badge-list [data-id="set-20"]');
    eq(await text(page, "#badge-name"), "Minimum in one", "sheet name");
    eq(await text(page, "#badge-state"), "Earned yesterday", "sheet date");
    await sleep(1400);
    await shot(page, "09b-badge-earned");
    await page.click(".badge-x");
    await page.click('[data-show="all"]');
    await page.click('#badge-list [data-id="set-25"]');
    eq(await text(page, "#badge-state"), "best 20 of 25", "locked sheet shows progress");
    await sleep(400);
    await shot(page, "09c-badge-locked");
    await page.goBack();
    ok(await page.locator("#app").isVisible() && !(await page.locator("#badge").isVisible()), "back closes the page and the sheet");
    ok(await page.evaluate(() => window.scrollY) > 200, "home scroll kept");
    await page.click("#open-badges"); await page.click("#badges-back");
    await page.waitForSelector("#app:not([hidden])");

    // ===== 10. settings =====
    await page.click("#open-settings");
    ok(await page.locator("#settings").isVisible(), "settings open");
    await sleep(400);
    await shot(page, "10-settings");
    await page.click("#set-sound");
    eq(await page.evaluate(() => window.__fifty.state.sound), false, "sound off");
    await page.keyboard.press("Escape");
    ok(!(await page.locator("#settings").isVisible()), "settings close");
    await logSet(page, 8);
    eq(await text(page, "#today-n"), "62", "+8");
    await until(page, () => window.__fifty.state.ops.length === 0, "sync 8");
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
    await logSet(page, 20);
    await page.waitForSelector("#party:not([hidden])");
    eq(await text(page, "#party-big"), "Minimum in one", "first set of 20: the badge leads");
    ok(await page.locator("#party-badges .medal").count() === 4, "badges shown on the party");
    await sleep(900); await shot(page, "11b-party-badges");
    eq(await text(page, "#party-small"), "20 in one set. Minimum done too, 20 today.", "and the minimum is mentioned");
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
    // typing a set on a phone
    await page.fill("#key-input", KEY); await page.click("#key-save");
    await page.click("#found-go");
    await page.tap('[data-pick="15"]');
    await page.tap("#log-add");
    eq(await text(page, "#today-n"), "37", "phone tap adds 15");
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
      const clipped = await page.evaluate(() => [...document.querySelectorAll(".chip,.btn,.count-n,.status,.late-f input")].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.id || e.className));
      eq(clipped, [], `nothing clipped at ${w}px`);
      const g = await page.evaluate(() => {
        const at = e => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; };
        const ls = [...document.querySelectorAll("#grid .g-l")], cs = [...document.querySelectorAll("#grid .g")];
        return { letters: ls.map(e => e.textContent).join(""), cells: cs.length, rows: new Set(cs.map(e => at(e)[1])).size,
          aligned: cs.every((e, i) => at(e)[0] === at(ls[i % 7])[0]), today: cs.findIndex(e => e.classList.contains("today")) };
      });
      eq(g, { letters: "MTWTFSS", cells: 84, rows: 12, aligned: true, today: 83 }, `12 week rows under day letters at ${w}px`);
      eq(await page.evaluate(() => [...document.querySelectorAll("#grid .g")].slice(-2).map(e => e.className)), ["g l4", "g l2 today"], `36 shades brighter than 22 at ${w}px`);
      await shot(page, `20-width-${w}`, true);
      await page.focus("#log-n");
      await shot(page, `21-box-${w}`);
      await page.click("#open-badges");
      ok(!await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), `badges: no sideways scroll at ${w}px`);
      eq(await page.evaluate(() => [...document.querySelectorAll("#badges .medal b, #badges .bdg-n")].filter(e => e.scrollWidth > e.parentElement.clientWidth + 1).map(e => e.textContent)), [], `badge text fits at ${w}px`);
      await shot(page, `22-badges-${w}`);
      await shot(page, `23-badges-full-${w}`, true);
      ok(page.errors.length === 0, "no page errors at " + w);
      await ctx.close();
    }

    console.log(`e2e: ${checks} checks passed. Screens in tests/shots/`);
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error("E2E FAILED:", e.message); server.close(); process.exit(1); });

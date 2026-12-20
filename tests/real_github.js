// Round trip against the REAL GitHub API on a scratch file in jaderiley/fifty (never the vault).
// Same request shapes and base64 code as js/app.js. Needs GITHUB_TOKEN. node tests/real_github.js
const L = require("../js/logic.js");
const T = process.env.GITHUB_TOKEN;
const URL_ = "https://api.github.com/repos/jaderiley/fifty/contents/" + "scratch/Health & Fitness.md".split("/").map(encodeURIComponent).join("/");
const H = { Authorization: `Bearer ${T}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" };
function b64encode(str) { const bytes = new TextEncoder().encode(str); let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(bin); }
function b64decode(b64) { const bin = atob(b64.replace(/\s/g, "")); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return new TextDecoder().decode(bytes); }
const get = async () => { const r = await fetch(URL_ + "?ref=main", { headers: H, cache: "no-store" }); const j = await r.json(); return { status: r.status, text: j.content && b64decode(j.content), sha: j.sha }; };
const put = async (text, sha, message) => { const r = await fetch(URL_, { method: "PUT", headers: H, body: JSON.stringify({ message, content: b64encode(text), sha, branch: "main" }) }); const j = await r.json(); return { status: r.status, sha: j.content && j.content.sha, message: j.message }; };
(async () => {
  const start = "# Scratch — é ✓ 💪\n\n### Push-up log\n- 2026-12-20: 22 (16 at 09:58, 6 at 22:38), past the 20 minimum\n";
  let r = await put(start, undefined, "test: scratch log for Fifty's API check");
  if (r.status !== 201) throw new Error("create " + r.status + " " + r.message);
  const a = await get();
  if (a.text !== start) throw new Error("utf-8 round trip failed");
  const next = L.applyOps(a.text, [{ op: "add", day: "2026-12-20", n: 5, at: "23:10" }]);
  r = await put(next, a.sha, "test: +5");
  if (r.status !== 200 || !r.sha) throw new Error("update " + r.status);
  const b = await get();
  if (!b.text.includes("- 2026-12-20: 27 (16 at 09:58, 6 at 22:38, 5 at 23:10), past the 20 minimum")) throw new Error("line not written");
  if (b.sha !== r.sha) throw new Error("sha from PUT doesn't match GET");
  const stale = await put(next + "x", a.sha, "test: stale");
  if (stale.status !== 409) throw new Error("stale sha gave " + stale.status + " (app expects 409)");
  const del = await fetch(URL_, { method: "DELETE", headers: H, body: JSON.stringify({ message: "test: remove scratch", sha: b.sha, branch: "main" }) });
  if (del.status !== 200) throw new Error("cleanup " + del.status);
  console.log("real GitHub: create, UTF-8 read, update, sha match, 409 on stale sha, cleanup: all as the app expects");
})().catch(e => { console.error("REAL GITHUB FAILED:", e.message); process.exit(1); });

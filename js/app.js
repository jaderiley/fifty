// Fifty: the app. Reads and writes Jade's push-up log in the vault through the GitHub API.
// Nothing is ever lost on the phone: every set goes into a queue first and the queue is
// sent to GitHub when it can be. The note on GitHub stays the one record.
(function () {
  "use strict";
  const L = window.FiftyLogic;
  const VERSION = "1.0.0";
  const REPO = "jaderiley/Obsidian_Neural_Network";
  const BRANCH = "main";
  const NOTE = "Areas/Health & Fitness.md";
  const KEY_URL = "https://github.com/settings/personal-access-tokens/new?name=Fifty+push-ups&description=Fifty+push-up+app+on+my+phone&expires_in=365&contents=write";
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  // ---------- small helpers ----------
  const $ = id => document.getElementById(id);
  const store = {
    get(k, fb) { try { const v = localStorage.getItem("fifty." + k); return v === null ? fb : JSON.parse(v); } catch (e) { return fb; } },
    set(k, v) { try { localStorage.setItem("fifty." + k, JSON.stringify(v)); } catch (e) { /* full or blocked */ } },
    del(k) { try { localStorage.removeItem("fifty." + k); } catch (e) { /* ignore */ } },
  };
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function fmt(n) { return Number(n).toLocaleString("en-ZA").replace(/ /g, " "); }
  function ago(ms) {
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 45) return "just now";
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    return `${Math.round(h / 24)} d ago`;
  }
  function niceDay(day) {
    const d = L.fromYmd(day);
    const today = L.ymd(new Date());
    if (day === today) return "today";
    if (day === L.ymd(L.shift(new Date(), -1))) return "yesterday";
    return `${DAYS[d.getDay()]} ${d.getDate()} ${d.toLocaleString("en-ZA", { month: "short" })}`;
  }

  // ---------- GitHub ----------
  class GhError extends Error {
    constructor(kind, msg) { super(msg || kind); this.kind = kind; }
  }
  function b64encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    const bin = atob(b64.replace(/\s/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  const noteUrl = () => `https://api.github.com/repos/${REPO}/contents/${NOTE.split("/").map(encodeURIComponent).join("/")}`;
  async function gh(method, key, body) {
    let r;
    try {
      r = await fetch(method === "GET" ? `${noteUrl()}?ref=${BRANCH}` : noteUrl(), {
        method,
        cache: "no-store",
        headers: Object.assign({
          Authorization: `Bearer ${key}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        }, body ? { "Content-Type": "application/json" } : {}),
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new GhError("offline", "No connection");
    }
    let j = {};
    try { j = await r.json(); } catch (e) { /* not json */ }
    if (r.ok) return j;
    const msg = (j && j.message) || "";
    if (r.status === 401) throw new GhError("badkey", msg);
    if (r.status === 404) throw new GhError("norepo", msg);
    if (r.status === 409 || (r.status === 422 && /sha/i.test(msg))) throw new GhError("conflict", msg);
    if (r.status === 403 || r.status === 429) {
      if (r.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(msg)) throw new GhError("rate", msg);
      throw new GhError("readonly", msg);
    }
    if (r.status >= 500) throw new GhError("offline", msg);
    throw new GhError("other", `${r.status} ${msg}`);
  }
  async function readNote(key) {
    const j = await gh("GET", key);
    if (!j || typeof j.content !== "string") throw new GhError("other", "Unexpected reply from GitHub");
    return { text: b64decode(j.content), sha: j.sha };
  }
  async function writeNote(key, text, sha, message) {
    const j = await gh("PUT", key, { message, content: b64encode(text), sha, branch: BRANCH });
    return { sha: j && j.content && j.content.sha };
  }
  const ERR_TEXT = {
    offline: "No connection. Sets wait on the phone and send when you're back.",
    badkey: "GitHub refused the key. Make a new one in Settings.",
    norepo: "The key can't see your notes. On GitHub, give it the Obsidian_Neural_Network repo.",
    readonly: "The key can read but not save. On GitHub, set Contents to Read and write.",
    rate: "GitHub says slow down. Trying again in a few minutes.",
    conflict: "The note kept changing. Trying again shortly.",
    other: "GitHub had a problem. Trying again shortly.",
  };

  // ---------- state ----------
  // note: last text read from GitHub. ops: sets not on GitHub yet.
  const S = {
    key: store.get("key", null),
    note: store.get("note", null),
    sha: store.get("sha", null),
    ops: store.get("ops", []),
    lastSync: store.get("lastSync", 0),
    error: store.get("error", null),
    sound: store.get("sound", true),
    setup: store.get("setup", null), // "done" once connected or skipped
  };
  function saveState() {
    store.set("note", S.note); store.set("sha", S.sha); store.set("ops", S.ops);
    store.set("lastSync", S.lastSync); store.set("error", S.error);
  }
  function shown() { return L.applyOps(S.note || "", S.ops); }
  function now() { return new Date(); }
  function currentStats() { return L.stats(L.parseLog(shown()), now()); }

  // ---------- sync ----------
  const inFlight = new Set();
  let syncing = null;
  let syncTimer = null;
  let retryTimer = null;

  function syncSoon(ms) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => sync(), ms === undefined ? 700 : ms);
  }
  function sync() {
    if (syncing) { syncing.again = true; return syncing.p; }
    const job = { again: false };
    job.p = (async () => {
      try { await syncOnce(); } finally {
        syncing = null;
        if (job.again) syncSoon(50);
      }
    })();
    syncing = job;
    return job.p;
  }
  async function syncOnce() {
    if (!S.key) { render(); return; }
    clearTimeout(retryTimer);
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const remote = await readNote(S.key);
        const batch = S.ops.slice();
        if (!batch.length) {
          S.note = remote.text; S.sha = remote.sha;
          break;
        }
        const next = L.applyOps(remote.text, batch);
        if (next === remote.text) { // nothing to change (an undo of a set that's already gone)
          S.note = remote.text; S.sha = remote.sha;
          dropOps(batch);
          continue;
        }
        batch.forEach(o => inFlight.add(o.id));
        try {
          const res = await writeNote(S.key, next, remote.sha, commitMessage(batch));
          S.note = next; S.sha = res.sha || null;
          dropOps(batch);
        } catch (e) {
          if (e.kind === "conflict") continue;
          throw e;
        } finally {
          batch.forEach(o => inFlight.delete(o.id));
        }
        if (!S.ops.length) break;
      }
      S.error = null;
      S.lastSync = Date.now();
    } catch (e) {
      S.error = e.kind || "other";
      const wait = { offline: 30000, rate: 300000, conflict: 15000, other: 60000 }[S.error];
      if (wait && S.ops.length) retryTimer = setTimeout(() => sync(), wait);
    }
    saveState();
    render();
  }
  function dropOps(batch) {
    const ids = new Set(batch.map(o => o.id));
    S.ops = S.ops.filter(o => !ids.has(o.id));
  }
  function commitMessage(batch) {
    const adds = batch.filter(o => o.op === "add");
    const undos = batch.filter(o => o.op === "undo");
    const parts = [];
    if (adds.length) parts.push(`+${adds.reduce((a, o) => a + o.n, 0)}`);
    if (undos.length) parts.push(`undo ${undos.map(o => o.n).join(", ")}`);
    return `health: push-ups ${parts.join(", ")} from Fifty (${batch.map(o => `${o.day} ${o.at}`).join(", ")})`;
  }
  let opSeq = 0;
  function newId() { return `${Date.now().toString(36)}-${(opSeq++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`; }

  // ---------- adding and undoing ----------
  function addSet(n) {
    n = Math.round(Number(n));
    if (!(n >= 1 && n <= 500)) return;
    const before = currentStats();
    const d = now();
    S.ops.push({ id: newId(), op: "add", day: L.ymd(d), n, at: L.hm(d) });
    saveState();
    const after = currentStats();
    render({ popFrom: before.today });
    const wins = L.wins(before, after);
    if (wins.length) celebrate(wins, after);
    else toast(`+${n} saved`);
    syncSoon();
  }
  function lastSetToday() {
    const st = currentStats();
    return st.todaySets.length ? st.todaySets[st.todaySets.length - 1] : null;
  }
  function undoLast() {
    const last = lastSetToday();
    if (!last) return;
    const day = L.ymd(now());
    // a set that hasn't left the phone (and isn't being sent right now) just comes off the queue
    let idx = -1;
    for (let i = S.ops.length - 1; i >= 0; i--) {
      const o = S.ops[i];
      if (o.op === "add" && o.day === day && o.n === last.n && o.at === last.at && !inFlight.has(o.id)) { idx = i; break; }
    }
    if (idx >= 0) S.ops.splice(idx, 1);
    else S.ops.push({ id: newId(), op: "undo", day, n: last.n, at: last.at });
    saveState();
    render();
    toast(`Took off ${last.n}`);
    syncSoon();
  }

  // ---------- render ----------
  let lastDay = L.ymd(now());
  function render(opts) {
    opts = opts || {};
    const log = L.parseLog(shown());
    const d = now();
    lastDay = L.ymd(d);
    const st = L.stats(log, d);
    renderHero(st, opts.popFrom);
    renderSets(st);
    renderWeek(log, d);
    renderNext(st);
    renderGrid(log, d);
    renderRecords(st);
    renderSync();
  }

  function renderHero(st, popFrom) {
    const t = st.today;
    $("today-n").textContent = fmt(t);
    $("status").textContent = L.status(t);
    document.querySelector(".hero").classList.toggle("done", t >= L.GOAL);
    let nudge = "";
    if (st.yesterday > 0 && t < st.yesterday) {
      const need = st.yesterday - t + 1;
      nudge = `Yesterday you did ${st.yesterday}. ${need} more beats it.`;
    } else if (st.yesterday > 0 && t > st.yesterday) {
      nudge = `${t - st.yesterday} more than yesterday.`;
    } else if (st.bestDay && t > 0 && t === st.bestDay.n && st.bestDay.day === L.ymd(now()) && t >= L.MIN) {
      nudge = "Best day yet.";
    } else if (t === 0 && st.streak > 0) {
      nudge = `Do 20 today to make it ${st.streak + 1} days.`;
    }
    $("nudge").textContent = nudge;

    const streak = $("streak");
    streak.hidden = st.streak === 0 && st.longestStreak === 0;
    $("streak-n").textContent = st.streak;
    streak.classList.toggle("cold", st.streak === 0 || (t < L.MIN));
    streak.setAttribute("aria-label", `${st.streak} day streak${t < L.MIN && st.streak > 0 ? ", do 20 today to keep it" : ""}`);

    // the wall: 50 cells, filled from the bottom row up, sets in alternating shades
    const wall = $("wall");
    wall.textContent = "";
    const owner = new Array(L.GOAL).fill(-1);
    let i = 0, setNo = 0;
    const sets = st.todaySets.length ? st.todaySets : [];
    const counted = sets.reduce((a, s) => a + s.n, 0);
    // reps not tied to a set (free text in the note) come first
    const loose = Math.max(0, t - counted);
    for (let k = 0; k < loose && i < L.GOAL; k++) owner[i++] = 0;
    for (const s of sets) { setNo++; for (let k = 0; k < s.n && i < L.GOAL; k++) owner[i++] = setNo; }
    const from = popFrom === undefined ? Infinity : popFrom;
    for (let r = 0; r < 5; r++) {
      if (r === 3) {
        const line = el("div", "wall-line");
        line.appendChild(el("span", "", "20"));
        wall.appendChild(line);
      }
      for (let c = 0; c < 10; c++) {
        const idx = (4 - r) * 10 + c; // bottom row first
        const cell = el("div", "cell");
        if (idx < t) {
          cell.classList.add("on");
          if (owner[idx] % 2 === 0) cell.classList.add("alt");
          if (idx >= from) {
            cell.classList.add("pop");
            cell.style.animationDelay = `${Math.min(idx - from, 40) * 18}ms`;
          }
        }
        wall.appendChild(cell);
      }
    }
    wall.classList.toggle("min-done", t >= L.MIN);
    wall.setAttribute("aria-label", `${t} of 50 today. The line marks the 20 minimum.`);
  }

  function renderSets(st) {
    const p = $("sets");
    p.textContent = "";
    if (!st.todaySets.length) {
      p.textContent = st.today > 0 ? `${st.today} logged today.` : "No sets yet today.";
    } else {
      p.appendChild(document.createTextNode("Today: "));
      st.todaySets.forEach((s, i) => {
        if (i) p.appendChild(document.createTextNode(", "));
        p.appendChild(el("b", "", String(s.n)));
        p.appendChild(document.createTextNode(` at ${s.at}`));
      });
    }
    const last = st.todaySets[st.todaySets.length - 1];
    $("undo").hidden = !last;
    if (last) {
      $("undo-label").textContent = `Undo ${last.n}`;
      $("undo").setAttribute("aria-label", `Undo the last set, ${last.n} at ${last.at}`);
    }
  }

  function renderWeek(log, d) {
    const box = $("week");
    box.textContent = "";
    const days = L.week(log, d);
    const top = Math.max(L.GOAL, ...days.map(x => x.n));
    const plotH = 150 - 16 - 6 - 6 - 17; // container minus number, gaps and day label
    days.forEach(x => {
      const col = el("div", "day");
      if (x.isToday) col.classList.add("today");
      if (x.n >= L.MIN) col.classList.add("hit");
      else if (x.n > 0) col.classList.add("part");
      col.appendChild(el("span", "day-n", x.n ? String(x.n) : ""));
      const bar = el("span", "day-bar");
      bar.style.height = `${Math.max(6, Math.round(plotH * x.n / top))}px`;
      col.appendChild(bar);
      col.appendChild(el("span", "day-l", x.isToday ? "Today" : DAYS[x.weekday]));
      col.setAttribute("aria-label", `${x.isToday ? "Today" : DAYS[x.weekday]}: ${x.n}`);
      box.appendChild(col);
    });
    const line = el("div", "week-min");
    line.style.bottom = `${17 + 6 + Math.round(plotH * L.MIN / top)}px`;
    line.setAttribute("aria-hidden", "true");
    box.appendChild(line);
  }

  function renderNext(st) {
    const ul = $("next");
    ul.textContent = "";
    const items = L.nextUp(st).slice(0, 3);
    if (!items.length) { ul.appendChild(el("li", "all", "Every milestone done. Respect.")); return; }
    for (const m of items) {
      const li = el("li");
      li.appendChild(el("span", "nm", m.name));
      const unit = m.kind === "streak" ? (m.left === 1 ? "day" : "days") : "to go";
      li.appendChild(el("span", "lf", m.kind === "streak" ? `${m.left} ${unit}` : `${fmt(m.left)} ${unit}`));
      const bar = el("span", "bar");
      const fill = el("i");
      bar.appendChild(fill);
      li.appendChild(bar);
      ul.appendChild(li);
      requestAnimationFrame(() => { fill.style.width = `${Math.round(m.share * 100)}%`; });
    }
  }

  function renderGrid(log, d) {
    const box = $("grid");
    box.textContent = "";
    let active = 0;
    for (const col of L.grid(log, d, 12)) {
      const c = el("div", "gcol");
      for (const x of col) {
        const g = el("span", "g");
        if (x.future) g.classList.add("future");
        else if (x.n >= L.GOAL) g.classList.add("l3");
        else if (x.n >= L.MIN) g.classList.add("l2");
        else if (x.n > 0) g.classList.add("l1");
        if (x.isToday) g.classList.add("today");
        if (x.n >= L.MIN) active++;
        c.appendChild(g);
      }
      box.appendChild(c);
    }
    box.setAttribute("aria-label", `Last 12 weeks: ${active} days at 20 or more.`);
  }

  function renderRecords(st) {
    const dl = $("records");
    dl.textContent = "";
    $("rec-h").parentElement.hidden = st.total === 0; // nothing to show on day one
    const rows = [
      ["All time", fmt(st.total), st.firstDay ? `since ${niceDay(st.firstDay)}` : ""],
      ["Best day", st.bestDay ? fmt(st.bestDay.n) : "0", st.bestDay ? niceDay(st.bestDay.day) : ""],
      ["Best set", st.bestSet ? fmt(st.bestSet.n) : "0", st.bestSet ? niceDay(st.bestSet.day) : ""],
      ["Longest streak", `${st.longestStreak}`, st.longestStreak === 1 ? "day" : "days"],
      ["Days at 20+", fmt(st.daysAtMin), ""],
      ["Fifty days", fmt(st.daysAtGoal), ""],
    ];
    for (const [k, v, sub] of rows) {
      const box = el("div");
      box.appendChild(el("dt", "", k));
      const dd = el("dd", "", v);
      if (sub) dd.appendChild(el("small", "", sub));
      box.appendChild(dd);
      dl.appendChild(box);
    }
  }

  function renderSync() {
    const f = $("sync");
    f.className = "sync";
    f.textContent = "";
    const waiting = S.ops.length;
    let text;
    if (!S.key) {
      f.classList.add("local");
      text = waiting ? `${waiting} set${waiting > 1 ? "s" : ""} saved on this phone. Connect your notes in Settings to send them.` : "Not connected to your notes yet.";
    } else if (S.error && S.error !== "offline") {
      f.classList.add("bad");
      text = ERR_TEXT[S.error] || ERR_TEXT.other;
      if (waiting) text += ` ${waiting} set${waiting > 1 ? "s" : ""} waiting.`;
    } else if (waiting) {
      f.classList.add("wait");
      text = S.error === "offline" ? `No connection. ${waiting} set${waiting > 1 ? "s" : ""} will send when you're back.` : `Sending ${waiting} set${waiting > 1 ? "s" : ""}…`;
    } else if (S.lastSync) {
      text = `In your notes. Checked ${ago(S.lastSync)}.`;
    } else {
      f.classList.add("wait");
      text = "Loading your log…";
    }
    f.appendChild(el("span", "", text));
    if (S.key && (S.error || waiting)) {
      const b = el("button", "text-btn", "Try now");
      b.type = "button";
      b.addEventListener("click", () => sync());
      f.appendChild(b);
    }
    $("key-state").textContent = S.key ? "Saved on this phone only." : "None yet. Sets stay on this phone until you add one.";
    $("change-key").textContent = S.key ? "Change key" : "Add key";
    $("log-state").textContent = S.lastSync ? `Last checked ${ago(S.lastSync)}.` : "Not loaded yet.";
  }

  // ---------- celebration ----------
  let partyTimer = null;
  function celebrate(wins, st) {
    const top = wins[0];
    const party = $("party");
    let big, small;
    if (top.kind === "goal") { big = "Fifty."; small = st.today > L.GOAL ? `${st.today} today. Day done.` : "Day done. That's the target."; }
    else if (top.kind === "min") { big = "Minimum done."; small = `${st.today} today. ${L.GOAL - st.today} more makes fifty.`; }
    else {
      big = top.name;
      const minToo = wins.some(w => w.kind === "min");
      small = minToo ? `New best. Minimum done too, ${st.today} today.` : `New best. ${st.today} today.`;
    }
    const more = wins.slice(1).filter(w => w.kind === "milestone").map(w => w.name);
    if (more.length) small += ` Also: ${more.join(", ")}.`;
    $("party-big").textContent = big;
    $("party-small").textContent = small;
    party.querySelectorAll(".brick").forEach(b => b.remove());
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduce) {
      const count = top.kind === "goal" ? 70 : 40;
      for (let k = 0; k < count; k++) {
        const b = el("span", "brick" + (k % 3 === 1 ? " alt" : k % 7 === 0 ? " w" : ""));
        b.style.left = `${Math.random() * 100}%`;
        b.style.animationDuration = `${1.4 + Math.random() * 1.6}s`;
        b.style.animationDelay = `${Math.random() * .5}s`;
        b.style.setProperty("--dx", `${(Math.random() - .5) * 120}px`);
        b.style.setProperty("--rot", `${(Math.random() - .5) * 720}deg`);
        const s = 10 + Math.random() * 12;
        b.style.width = b.style.height = `${s}px`;
        party.appendChild(b);
      }
    }
    $("toast").classList.remove("show");
    party.hidden = false;
    if (S.sound) chime(top.kind === "goal");
    clearTimeout(partyTimer);
    partyTimer = setTimeout(closeParty, 3200);
  }
  function closeParty() {
    clearTimeout(partyTimer);
    $("party").hidden = true;
    $("party").querySelectorAll(".brick").forEach(b => b.remove());
  }

  // ---------- sound ----------
  let audio = null;
  function ac() {
    if (!audio) {
      const A = window.AudioContext || window.webkitAudioContext;
      if (!A) return null;
      audio = new A();
    }
    if (audio.state === "suspended") audio.resume();
    return audio;
  }
  function tone(freq, start, dur, vol) {
    const a = ac();
    if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = "triangle";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, a.currentTime + start);
    g.gain.exponentialRampToValueAtTime(vol, a.currentTime + start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
    o.connect(g).connect(a.destination);
    o.start(a.currentTime + start);
    o.stop(a.currentTime + start + dur + 0.02);
  }
  function tick(n) {
    if (n % 10 === 0) { tone(988, 0, .12, .35); tone(1319, .08, .16, .3); }
    else tone(740, 0, .07, .28);
  }
  function chime(big) {
    const notes = big ? [523, 659, 784, 1047] : [587, 784, 988];
    notes.forEach((f, i) => tone(f, i * .09, .28, .25));
  }

  // ---------- count mode ----------
  const C = { n: 0, last: 0, base: 0, lock: null, open: false, armedAt: 0 };
  async function wake(on) {
    try {
      if (on && "wakeLock" in navigator && !C.lock) {
        C.lock = await navigator.wakeLock.request("screen");
        C.lock.addEventListener("release", () => { C.lock = null; });
      } else if (!on && C.lock) {
        await C.lock.release();
        C.lock = null;
      }
    } catch (e) { C.lock = null; }
  }
  function openCounter() {
    C.n = 0; C.base = currentStats().today; C.open = true; C.armedAt = Date.now() + 350;
    $("toast").classList.remove("show");
    $("counter").hidden = false;
    $("discard").hidden = true;
    $("count-controls").hidden = false;
    paintCounter();
    setSoundButton();
    ac();
    wake(true);
    document.body.style.overflow = "hidden";
    $("tap").focus({ preventScroll: true });
  }
  function closeCounter() {
    C.open = false;
    $("counter").hidden = true;
    document.body.style.overflow = "";
    wake(false);
  }
  function paintCounter() {
    $("tap-n").textContent = String(C.n);
    const hint = $("tap-hint");
    const total = C.base + C.n;
    hint.classList.remove("big");
    if (C.n === 0) hint.textContent = "Phone on the floor under your chest. Touch it at the bottom of every rep.";
    else if (total === L.MIN && C.base < L.MIN) { hint.textContent = "Minimum hit!"; hint.classList.add("big"); }
    else if (total === L.GOAL && C.base < L.GOAL) { hint.textContent = "That's fifty!"; hint.classList.add("big"); }
    else hint.textContent = `Today with this set: ${total}`;
    $("count-save").textContent = C.n ? `Save ${C.n}` : "Save set";
    $("count-save").disabled = C.n === 0;
    $("count-minus").disabled = C.n === 0;
  }
  function rep() {
    const t = Date.now();
    if (t < C.armedAt || t - C.last < 320) return; // chest contact can touch twice
    C.last = t;
    C.n++;
    if (S.sound) tick(C.n);
    paintCounter();
    const n = $("tap-n"), ring = $("ring");
    n.classList.remove("bump"); ring.classList.remove("go");
    void n.offsetWidth;
    n.classList.add("bump"); ring.classList.add("go");
    if (!$("discard").hidden) { $("discard").hidden = true; $("count-controls").hidden = false; }
  }
  function setSoundButton() {
    const b = $("count-sound");
    b.setAttribute("aria-pressed", S.sound ? "true" : "false");
    b.setAttribute("aria-label", S.sound ? "Sound on" : "Sound off");
    b.querySelector("use").setAttribute("href", S.sound ? "#i-sound" : "#i-mute");
    $("set-sound").checked = !!S.sound;
  }

  // ---------- toast ----------
  let toastTimer = null;
  function toast(text) {
    const t = $("toast");
    t.textContent = text;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }

  // ---------- setup ----------
  function isStandalone() {
    return navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  }
  function isIOS() {
    return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  function showSetup(step) {
    $("app").hidden = true;
    $("setup").hidden = false;
    document.querySelectorAll(".setup-step").forEach(s => { s.hidden = s.dataset.step !== step; });
    if (step === "key") {
      $("key-msg").textContent = "";
      $("key-msg").className = "form-msg";
      setTimeout(() => $("key-input").focus({ preventScroll: true }), 50);
    }
    window.scrollTo(0, 0);
  }
  function showApp() {
    $("setup").hidden = true;
    $("app").hidden = false;
    render();
  }
  async function connectKey(raw) {
    const key = raw.trim();
    const msg = $("key-msg");
    msg.className = "form-msg";
    if (!/^(github_pat_|ghp_|gho_|ghu_)[A-Za-z0-9_]{20,}$/.test(key)) {
      msg.textContent = "That doesn't look like a GitHub key. It starts with github_pat_.";
      return;
    }
    const btn = $("key-save");
    btn.disabled = true;
    btn.textContent = "Checking…";
    msg.textContent = "";
    try {
      const remote = await readNote(key);
      S.key = key; store.set("key", key);
      S.note = remote.text; S.sha = remote.sha; S.error = null; S.lastSync = Date.now();
      saveState();
      const st = currentStats();
      const hasLog = L.hasLog(remote.text);
      $("found-title").textContent = hasLog ? "Found your log." : "Connected.";
      $("found-text").textContent = hasLog
        ? `${st.total ? fmt(st.total) + " push-ups so far" : "No push-ups in it yet"}${st.today ? `, ${st.today} of them today` : ""}.${S.ops.length ? ` Sending the ${S.ops.length} set${S.ops.length > 1 ? "s" : ""} saved on this phone now.` : ""}`
        : "Your note has no push-up log yet. The first set you save starts it.";
      S.setup = "done"; store.set("setup", "done");
      showSetup("found");
      if (S.ops.length) sync();
    } catch (e) {
      msg.textContent = {
        badkey: "GitHub says that key isn't valid. Copy it again, or make a new one.",
        norepo: "That key can't see your notes. Edit it on GitHub and pick Obsidian_Neural_Network under Repository access.",
        offline: "No connection. Try again when you have signal.",
        rate: "GitHub says slow down. Try again in a few minutes.",
      }[e.kind] || "GitHub had a problem. Try again in a moment.";
    } finally {
      btn.disabled = false;
      btn.textContent = "Connect";
    }
  }

  // ---------- wiring ----------
  function wire() {
    $("make-key").href = KEY_URL;
    document.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => showSetup(b.dataset.go)));
    $("key-form").addEventListener("submit", e => { e.preventDefault(); connectKey($("key-input").value); });
    $("skip-key").addEventListener("click", () => {
      S.setup = "done"; store.set("setup", "done");
      showApp();
    });
    $("found-go").addEventListener("click", showApp);

    $("start-set").addEventListener("click", openCounter);
    document.querySelectorAll("[data-add]").forEach(b => b.addEventListener("click", () => addSet(Number(b.dataset.add))));
    $("other-open").addEventListener("click", () => {
      const row = $("other-row");
      row.hidden = !row.hidden;
      $("other-open").setAttribute("aria-expanded", String(!row.hidden));
      if (!row.hidden) { const i = $("other-n"); i.focus({ preventScroll: true }); i.select(); }
    });
    const otherVal = () => Math.max(1, Math.min(500, Math.round(Number($("other-n").value) || 0)));
    $("other-minus").addEventListener("click", () => { $("other-n").value = Math.max(1, otherVal() - 1); });
    $("other-plus").addEventListener("click", () => { $("other-n").value = Math.min(500, otherVal() + 1); });
    $("other-row").addEventListener("submit", e => {
      e.preventDefault();
      const v = Math.round(Number($("other-n").value));
      if (!(v >= 1 && v <= 500)) { toast("Pick a number from 1 to 500"); return; }
      addSet(v);
      $("other-row").hidden = true;
      $("other-open").setAttribute("aria-expanded", "false");
      $("other-n").blur();
    });
    $("undo").addEventListener("click", undoLast);

    // count mode
    const tapZone = $("counter");
    tapZone.addEventListener("pointerdown", e => {
      if (e.target.closest("button")) return;
      if (!$("discard").hidden) return;
      e.preventDefault();
      rep();
    });
    $("count-minus").addEventListener("click", () => { if (C.n > 0) { C.n--; paintCounter(); } });
    $("count-save").addEventListener("click", () => {
      const n = C.n;
      if (!n) return;
      closeCounter();
      addSet(n);
    });
    $("count-close").addEventListener("click", () => {
      if (C.n === 0) { closeCounter(); return; }
      $("discard-text").textContent = `Throw away these ${C.n}?`;
      $("discard").hidden = false;
      $("count-controls").hidden = true;
    });
    $("discard-no").addEventListener("click", () => { $("discard").hidden = true; $("count-controls").hidden = false; });
    $("discard-yes").addEventListener("click", closeCounter);
    $("count-sound").addEventListener("click", () => { S.sound = !S.sound; store.set("sound", S.sound); setSoundButton(); });
    document.addEventListener("keydown", e => {
      if (!C.open) return;
      if (e.key === " " || e.key === "Enter") {
        if (document.activeElement && document.activeElement.closest("button") && e.key === "Enter") return;
        e.preventDefault(); rep();
      } else if (e.key === "Escape") { $("count-close").click(); }
    });

    $("party").addEventListener("click", closeParty);

    // settings
    $("open-settings").addEventListener("click", () => { renderSync(); setSoundButton(); $("settings").showModal(); });
    $("set-sound").addEventListener("change", e => { S.sound = e.target.checked; store.set("sound", S.sound); setSoundButton(); });
    $("change-key").addEventListener("click", () => { $("settings").close(); $("key-input").value = ""; showSetup("key"); });
    $("sync-now").addEventListener("click", () => { sync().then(() => toast(S.error ? (ERR_TEXT[S.error] || ERR_TEXT.other) : "Up to date")); });
    $("settings").addEventListener("click", e => { if (e.target === $("settings")) $("settings").close(); });
    $("version").textContent = `Fifty ${VERSION}. Your key and sets stay on this phone and go only to GitHub.`;

    // keep fresh
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      if (C.open) wake(true);
      if (!$("app").hidden) { render(); if (S.key) sync(); }
    });
    window.addEventListener("online", () => { if (S.key) sync(); });
    setInterval(() => {
      if (document.visibilityState !== "visible" || $("app").hidden) return;
      if (L.ymd(now()) !== lastDay) render();
      else renderSync();
    }, 30000);
    setInterval(() => {
      if (document.visibilityState === "visible" && S.key && !$("app").hidden && !C.open) sync();
    }, 120000);
  }

  function start() {
    wire();
    setSoundButton();
    if (S.setup === "done" || S.key) {
      showApp();
      if (S.key) sync();
    } else if (isIOS() && !isStandalone()) {
      showSetup("install");
    } else {
      showSetup("key");
    }
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
      // reload only when a NEW version takes over, never on the very first install
      let reloaded = false;
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController || reloaded || C.open || !$("setup").hidden) return;
        reloaded = true;
        location.reload();
      });
    }
  }

  // test hook (only reads; used by the Playwright tests)
  window.__fifty = { state: S, version: VERSION, sync: () => sync() };

  start();
})();

// Fifty: the app. Reads and writes Jade's push-up log in the vault through the GitHub API.
// Nothing is ever lost on the phone: every set goes into a queue first and the queue is
// sent to GitHub when it can be. The note on GitHub stays the one record.
(function () {
  "use strict";
  const L = window.FiftyLogic;
  const VERSION = "1.6.0";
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
  function fmt(n) { return Number(n).toLocaleString("en-ZA").replace(/[\u00a0\u202f]/g, " "); }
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
  // day and at are only given for a set he is adding later
  function addSet(n, day, at) {
    n = Math.round(Number(n));
    if (!(n >= 1 && n <= 500)) return;
    const before = currentStats();
    const d = now();
    S.ops.push({ id: newId(), op: "add", day: day || L.ymd(d), n, at: at || L.hm(d), late: !!day });
    saveState();
    if (!day) store.set("lastN", n);
    const after = currentStats();
    render({ popFrom: before.today });
    const wins = L.wins(before, after);
    if (wins.length) celebrate(wins, after);
    else toast(day ? `+${n} saved for ${niceDay(day)} at ${at}` : `+${n} saved`);
    syncSoon();
  }
  function lastSetToday() {
    const st = currentStats();
    return st.todaySets.length ? st.todaySets[st.todaySets.length - 1] : null;
  }
  function undoLast() {
    const last = lastSetToday();
    if (last) takeOff(L.ymd(now()), last);
  }
  function takeOff(day, last) {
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
    renderLate(log);
    renderWeek(log, d);
    renderNext(st);
    renderLatest(st);
    if (!$("badges").hidden) renderBadges(st);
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

  // ---------- add an earlier set ----------
  // the picked set, or why it can't be added yet
  function lateValue() {
    const n = Math.round(Number($("late-n").value)), day = $("late-day").value, at = $("late-at").value.slice(0, 5);
    const d = now(), today = L.ymd(d);
    if (!(n >= 1 && n <= 500)) return { why: "Type how many" };
    if (!day) return { why: "Pick a day" };
    if (!at) return { why: "Pick a time" };
    if (day > today || (day === today && at > L.hm(d))) return { why: "That's still to come" };
    return { n, day, at };
  }
  function paintLate() {
    const v = lateValue();
    $("late-add").disabled = !!v.why;
    $("late-add").textContent = v.why || `Add ${v.n} ${niceDay(v.day)} at ${v.at}`;
  }
  function renderLate(log) {
    const today = L.ymd(now());
    $("late-day").max = today;
    const day = $("late-day").value;
    const got = (day && log[day]) || { total: 0, sets: [] };
    const name = day ? niceDay(day) : "";
    $("late-head").textContent = day ? `${name[0].toUpperCase()}${name.slice(1)}: ${got.total || "nothing"} logged` : "";
    const ul = $("late-sets");
    ul.textContent = "";
    got.sets.forEach(s => {
      const li = el("li", "", `${s.n} at ${s.at}`);
      const b = el("button", "text-btn", "Remove");
      b.type = "button";
      b.setAttribute("aria-label", `Remove ${s.n} at ${s.at}, ${name}`);
      b.addEventListener("click", () => takeOff(day, s));
      li.appendChild(b);
      ul.appendChild(li);
    });
    paintLate();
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
    if (!items.length) { ul.appendChild(el("li", "all", "Every achievement done. Respect.")); return; }
    for (const m of items) {
      const li = el("li");
      li.appendChild(el("span", "nm", m.what));
      li.appendChild(el("span", "lf", m.text));
      const bar = el("span", "bar");
      const fill = el("i");
      bar.appendChild(fill);
      li.appendChild(bar);
      ul.appendChild(li);
      requestAnimationFrame(() => { fill.style.width = `${Math.round(m.share * 100)}%`; });
    }
  }

  // ---------- achievements ----------
  const SHAPE = Object.fromEntries(L.GROUPS.map(g => [g.id, g.shape]));
  // the medal itself: metal rim, face, and on a locked one a fill that rises as he gets closer
  function medal(a, p) {
    const m = el("span", `medal s-${SHAPE[a.group]} ${p.done ? "t" + a.tier : "locked"}`);
    const face = el("span", "face");
    if (!p.done && p.share > 0) {
      const fill = el("i", "fill");
      fill.style.height = `${Math.max(6, Math.round(p.share * 100))}%`;
      face.appendChild(fill);
    }
    face.appendChild(el("b", "n" + a.label.length, a.label));
    m.appendChild(face);
    return m;
  }
  function badgeButton(a, st) {
    const p = L.progress(a, st);
    const b = el("button", "bdg" + (p.done ? "" : " off"));
    b.type = "button";
    b.dataset.id = a.id;
    b.appendChild(medal(a, p));
    b.appendChild(el("span", "bdg-n", a.name));
    b.setAttribute("aria-label", `${a.name}: ${a.what}. ${p.done ? "Earned " + niceDay(p.day) : "Locked, " + L.progressText(a, st)}`);
    b.addEventListener("click", () => openBadge(a));
    return b;
  }
  function renderLatest(st) {
    const got = L.latest(st);
    $("ach-all").textContent = `${got.length} of ${L.ACHIEVEMENTS.length}, see all`;
    const box = $("ach-latest");
    box.textContent = "";
    // nothing earned yet: show the first few to go for
    const show = got.length ? got : L.nextUp(st);
    show.slice(0, 4).forEach(a => box.appendChild(badgeButton(a, st)));
  }
  let showing = "all";
  function renderBadges(st) {
    const all = L.ACHIEVEMENTS, got = Object.keys(st.earned).length, r = L.rank(got);
    $("tally-n").textContent = got;
    $("tally-of").textContent = `/ ${all.length}`;
    $("tally-rank").textContent = `Rank: ${r.name}`;
    $("tally-fill").style.width = `${100 * got / all.length}%`;
    $("tally-next").textContent = r.next ? `${r.left} more to reach ${r.next}.` : "Nothing left to earn.";
    document.querySelectorAll("[data-show]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.show === showing)));
    const list = $("badge-list");
    list.textContent = "";
    for (const g of L.GROUPS) {
      const mine = all.filter(a => a.group === g.id);
      const done = mine.filter(a => a.id in st.earned);
      const rows = showing === "all" ? mine : showing === "earned" ? done : mine.filter(a => !(a.id in st.earned));
      if (!rows.length) continue;
      const sec = el("section", "block");
      const head = el("div", "block-head");
      head.appendChild(el("h2", "", g.name));
      head.appendChild(el("span", "tag", `${done.length} of ${mine.length}`));
      sec.appendChild(head);
      const grid = el("div", "badges");
      rows.forEach(a => grid.appendChild(badgeButton(a, st)));
      sec.appendChild(grid);
      list.appendChild(sec);
    }
    if (!list.children.length) list.appendChild(el("p", "nudge", showing === "earned" ? "None yet. One push-up gets you the first." : "Nothing left to earn."));
  }
  function openBadge(a) {
    const st = currentStats(), p = L.progress(a, st);
    const big = $("badge-big");
    big.textContent = "";
    big.appendChild(medal(a, p));
    big.classList.toggle("shine", p.done);
    $("badge-tier").textContent = p.done ? L.TIERS[a.tier] : `${L.TIERS[a.tier]}, locked`;
    $("badge-name").textContent = a.name;
    $("badge-what").textContent = a.what;
    $("badge-bar").hidden = p.done || a.at === 1;
    $("badge-fill").style.width = `${Math.round(p.share * 100)}%`;
    $("badge-state").textContent = p.done ? `Earned ${niceDay(p.day)}` : L.progressText(a, st);
    $("badge").showModal();
  }
  // a page of its own in the history, so the phone's back swipe closes it
  let homeScroll = 0;
  function showBadges(on) {
    if (on === !$("badges").hidden) return;
    if (on) homeScroll = window.scrollY;
    $("app").hidden = on;
    $("badges").hidden = !on;
    render();
    window.scrollTo(0, on ? 0 : homeScroll);
  }
  function openBadges() { history.pushState({ badges: true }, ""); showBadges(true); }

  function renderGrid(log, d) {
    const box = $("grid");
    box.textContent = "";
    let active = 0;
    // one row per week, Monday to Sunday, this week at the bottom
    const weeks = L.grid(log, d, 12);
    weeks[weeks.length - 1].forEach((x, i) => box.appendChild(el("span", x.isToday ? "g-l today" : "g-l", "MTWTFSS"[i])));
    const shade = L.shader(weeks.flat().map(x => x.n));
    for (const week of weeks) {
      for (const x of week) {
        const g = el("span", "g");
        if (x.future) g.classList.add("future");
        else if (x.n > 0) g.classList.add("l" + shade(x.n));
        if (x.n >= L.GOAL) g.classList.add("fifty");
        if (x.isToday) g.classList.add("today");
        if (x.n >= L.MIN) active++;
        box.appendChild(g);
      }
    }
    box.setAttribute("aria-label", `Last 12 weeks: ${active} days at 20 or more. Brighter means more than your other days.`);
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
      small = L.ACHIEVEMENTS.find(a => a.id === top.id).what + ".";
      if (wins.some(w => w.kind === "min")) small += ` Minimum done too, ${st.today} today.`;
    }
    const fresh = wins.filter(w => w.kind === "badge").map(w => L.ACHIEVEMENTS.find(a => a.id === w.id));
    const row = $("party-badges");
    row.textContent = "";
    fresh.slice(0, 4).forEach((a, i) => {
      const m = medal(a, { done: true });
      m.style.animationDelay = `${.25 + i * .12}s`;
      row.appendChild(m);
    });
    if (fresh.length > 4) row.appendChild(el("span", "party-more", `+${fresh.length - 4}`));
    $("party-big").classList.toggle("long", big.length > 14);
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
    partyTimer = setTimeout(closeParty, fresh.length ? 4500 : 3200);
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
  function chime(big) {
    const notes = big ? [523, 659, 784, 1047] : [587, 784, 988];
    notes.forEach((f, i) => tone(f, i * .09, .28, .25));
  }

  // ---------- the log box ----------
  function logValue() {
    const v = Math.round(Number($("log-n").value));
    return v >= 1 && v <= 500 ? v : 0;
  }
  function setLog(v) {
    v = Math.max(1, Math.min(500, Math.round(v) || 1));
    $("log-n").value = v;
    paintLog();
  }
  function paintLog() {
    const v = logValue();
    $("log-add").textContent = v ? `Add ${v}` : "Add";
    $("log-add").disabled = !v;
    document.querySelectorAll("[data-pick]").forEach(b => b.setAttribute("aria-pressed", String(Number(b.dataset.pick) === v)));
  }
  function setSoundButton() {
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
    $("badges").hidden = true;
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

    // the log box
    setLog(store.get("lastN", 10));
    $("log-n").addEventListener("input", paintLog);
    $("log-n").addEventListener("focus", () => $("log-n").select());
    $("log-minus").addEventListener("click", () => setLog((logValue() || 1) - 1));
    $("log-plus").addEventListener("click", () => setLog((logValue() || 0) + 1));
    document.querySelectorAll("[data-pick]").forEach(b => b.addEventListener("click", () => setLog(Number(b.dataset.pick))));
    $("log-form").addEventListener("submit", e => {
      e.preventDefault();
      const v = logValue();
      if (!v) { toast("Type a number from 1 to 500"); $("log-n").focus(); return; }
      $("log-n").blur();
      addSet(v);
    });
    $("undo").addEventListener("click", undoLast);

    // add an earlier set: starts on yesterday, the day he is most likely to have missed
    $("late-n").value = store.get("lastN", 10);
    $("late-day").value = L.ymd(L.shift(now(), -1));
    ["late-n", "late-at"].forEach(id => $(id).addEventListener("input", paintLate));
    $("late-n").addEventListener("focus", () => $("late-n").select());
    $("late-day").addEventListener("input", () => renderLate(L.parseLog(shown())));
    $("late-form").addEventListener("submit", e => {
      e.preventDefault();
      const v = lateValue();
      if (v.why) { toast(v.why); return; }
      document.activeElement.blur();
      $("late-at").value = ""; // the next one needs its own time, and a double tap can't add it twice
      addSet(v.n, v.day, v.at);
    });

    $("party").addEventListener("click", closeParty);

    // achievements
    document.querySelectorAll("[data-badges]").forEach(b => b.addEventListener("click", openBadges));
    $("badges-back").addEventListener("click", () => history.back());
    window.addEventListener("popstate", e => {
      if (!$("setup").hidden) return;
      if ($("badge").open) $("badge").close();
      showBadges(!!(e.state && e.state.badges));
    });
    document.querySelectorAll("[data-show]").forEach(b => b.addEventListener("click", () => { showing = b.dataset.show; renderBadges(currentStats()); }));
    $("badge").addEventListener("click", e => { if (e.target === $("badge")) $("badge").close(); });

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
      if ($("setup").hidden) { render(); if (S.key) sync(); }
    });
    window.addEventListener("online", () => { if (S.key) sync(); });
    setInterval(() => {
      if (document.visibilityState !== "visible" || !$("setup").hidden) return;
      if (L.ymd(now()) !== lastDay) render();
      else renderSync();
    }, 30000);
    setInterval(() => {
      if (document.visibilityState === "visible" && S.key && $("setup").hidden) sync();
    }, 120000);
  }

  function start() {
    history.replaceState(null, "");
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
        if (!hadController || reloaded || !$("setup").hidden || document.activeElement.tagName === "INPUT" || $("late-at").value) return;
        reloaded = true;
        location.reload();
      });
    }
  }

  // test hook (only reads; used by the Playwright tests)
  window.__fifty = { state: S, version: VERSION, sync: () => sync() };

  start();
})();

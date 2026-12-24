// Fifty: the pure logic. No DOM, no network. Shared by the app (browser) and the tests (node).
//
// The one record of push-ups is the "### Push-up log" list in Jade's vault note
// Areas/Health & Fitness.md. Each day is one line:
//   - 2026-12-20: 22 (16 at 09:58, 6 at 22:38), past the 20 minimum
// The app reads that note, adds or undoes a set by editing that day's line, and
// writes it back. Text it did not write (like "4 more late evening") is kept.
(function (root) {
  "use strict";

  const A = typeof module !== "undefined" && module.exports ? require("./achievements.js") : root.FiftyAchievements;
  const MIN = 20;
  const GOAL = 50;
  const HEADING = "### Push-up log";
  const LINE = /^- (\d{4}-\d{2}-\d{2}): (\d+)(.*)$/;
  const SET = /(\d+) at (\d{1,2}:\d{2})/g;
  const EMPTY_NOTE = HEADING + "\n";

  // ---------- the note ----------

  function splitLines(text) {
    const sep = text.includes("\r\n") ? "\r\n" : "\n";
    return { lines: text.split(/\r?\n/), sep };
  }

  function logBounds(lines) {
    const start = lines.findIndex(l => l.trim() === HEADING);
    if (start < 0) return null;
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
      if (/^#{1,6} /.test(lines[i])) { end = i; break; }
    }
    return { start, end };
  }

  function hasLog(text) {
    return logBounds(splitLines(text).lines) !== null;
  }

  // { "2026-12-20": { total: 22, sets: [{n: 16, at: "09:58"}, {n: 6, at: "22:38"}] } }
  function parseLog(text) {
    const { lines } = splitLines(text);
    const b = logBounds(lines);
    const out = {};
    if (!b) return out;
    for (let i = b.start + 1; i < b.end; i++) {
      const m = lines[i].match(LINE);
      if (!m) continue;
      const day = out[m[1]] || (out[m[1]] = { total: 0, sets: [] });
      day.total += Number(m[2]);
      let s;
      SET.lastIndex = 0;
      while ((s = SET.exec(m[3]))) day.sets.push({ n: Number(s[1]), at: pad(s[2]) });
    }
    return out;
  }

  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

  function pad(at) {
    return at.length === 4 ? "0" + at : at;
  }

  // late: a set added afterwards. It goes in time order; a normal one goes last, where Undo looks.
  function addToLog(text, day, n, at, late) {
    const { lines, sep } = splitLines(text);
    const b = logBounds(lines);
    if (!b) throw new Error(`No "${HEADING}" heading in the note`);
    const set = `${n} at ${at}`;
    for (let i = b.start + 1; i < b.end; i++) {
      const m = lines[i].match(LINE);
      if (!m || m[1] !== day) continue;
      const old = Number(m[2]);
      const total = old + n;
      let rest = m[3].replace(/^ so far/, "");
      const close = rest.indexOf(")");
      if (rest.trimStart().startsWith("(") && close >= 0) {
        const later = late && [...rest.slice(0, close).matchAll(SET)].find(s => pad(s[2]) > at);
        rest = later ? rest.slice(0, later.index) + `${set}, ` + rest.slice(later.index)
          : rest.slice(0, close) + `, ${set}` + rest.slice(close);
      } else {
        rest = ` (${set})` + rest;
      }
      if (old < MIN && total >= MIN && !rest.includes(`${MIN} minimum`)) {
        rest += `, past the ${MIN} minimum`;
      }
      lines[i] = `- ${day}: ${total}${rest}`;
      return lines.join(sep);
    }
    // a new day goes in date order (normally the end of the list)
    let at_ = b.start + 1;
    for (let i = b.start + 1; i < b.end; i++) {
      const m = lines[i].match(LINE);
      if (m && m[1] < day) at_ = i + 1;
    }
    let line = `- ${day}: ${n} (${set})`;
    if (n >= MIN) line += `, past the ${MIN} minimum`;
    lines.splice(at_, 0, line);
    return lines.join(sep);
  }

  // Takes one set back off a day. Leaves the note alone if that set isn't there.
  function removeSet(text, day, n, at) {
    const { lines, sep } = splitLines(text);
    const b = logBounds(lines);
    if (!b) return text;
    const set = `${n} at ${at}`;
    for (let i = b.start + 1; i < b.end; i++) {
      const m = lines[i].match(LINE);
      if (!m || m[1] !== day) continue;
      let rest = m[3];
      const only = new RegExp(`\\(${esc(set)}\\)`);
      const after = new RegExp(`, ${esc(set)}(?!\\d)`);
      const first = new RegExp(`\\(${esc(set)}, `);
      if (only.test(rest)) rest = rest.replace(only, "()");
      else if (after.test(rest)) rest = rest.replace(after, "");
      else if (first.test(rest)) rest = rest.replace(first, "(");
      else return text;
      const total = Number(m[2]) - n;
      if (total < MIN) rest = rest.replace(`, past the ${MIN} minimum`, "");
      rest = rest.replace(/ \(\)/, "").replace(/^\(\)/, "");
      if (total <= 0 && rest.trim() === "") {
        lines.splice(i, 1);
      } else {
        lines[i] = `- ${day}: ${Math.max(total, 0)}${rest}`;
      }
      return lines.join(sep);
    }
    return text;
  }

  // ops: [{op: "add" | "undo", day, n, at, late?}], oldest first
  function applyOps(text, ops) {
    let t = text;
    if (ops.length && !hasLog(t)) t = (t && !t.endsWith("\n") ? t + "\n\n" : t) + EMPTY_NOTE;
    for (const o of ops) {
      t = o.op === "undo" ? removeSet(t, o.day, o.n, o.at) : addToLog(t, o.day, o.n, o.at, o.late);
    }
    return t;
  }

  // An undo of a set that hasn't been sent yet just drops it from the queue.
  function queueUndo(ops, day, n, at) {
    for (let i = ops.length - 1; i >= 0; i--) {
      const o = ops[i];
      if (o.op === "add" && o.day === day && o.n === n && o.at === at) {
        return ops.slice(0, i).concat(ops.slice(i + 1));
      }
    }
    return ops.concat([{ op: "undo", day, n, at }]);
  }

  // ---------- dates ----------

  function two(x) { return String(x).padStart(2, "0"); }
  function ymd(d) { return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; }
  function hm(d) { return `${two(d.getHours())}:${two(d.getMinutes())}`; }
  function shift(d, k) { const x = new Date(d.getTime()); x.setDate(x.getDate() + k); return x; }
  function fromYmd(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12); }

  // ---------- numbers ----------

  function totalOn(log, day) { return log[day] ? log[day].total : 0; }

  function streakAt(log, today, min) {
    min = min || MIN;
    let k = totalOn(log, ymd(today)) >= min ? 0 : -1;
    let s = 0;
    while (totalOn(log, ymd(shift(today, k))) >= min) { s++; k--; }
    return s;
  }

  function stats(log, today) {
    const days = Object.keys(log).sort();
    let total = 0, bestDay = null, bestSet = null, daysAtMin = 0, daysAtGoal = 0, longest = 0, run = 0, prev = null;
    for (const day of days) {
      const d = log[day];
      total += d.total;
      if (!bestDay || d.total > bestDay.n) bestDay = { n: d.total, day };
      for (const s of d.sets) if (!bestSet || s.n > bestSet.n) bestSet = { n: s.n, day };
      if (d.total >= MIN) {
        daysAtMin++;
        run = prev && ymd(shift(fromYmd(prev), 1)) === day ? run + 1 : 1;
        longest = Math.max(longest, run);
        prev = day;
      }
      if (d.total >= GOAL) daysAtGoal++;
    }
    const t = ymd(today);
    const r = replay(log);
    return {
      earned: r.earned, // { id: day it was earned }
      have: r.have,     // { metric: best or count so far }
      now: { streak: streakAt(log, today), fiftyStreak: streakAt(log, today, GOAL) },
      today: totalOn(log, t),
      todaySets: log[t] ? log[t].sets.slice() : [],
      yesterday: totalOn(log, ymd(shift(today, -1))),
      total, bestDay, bestSet, daysAtMin, daysAtGoal,
      streak: streakAt(log, today),
      longestStreak: longest,
      firstDay: days[0] || null,
    };
  }

  // the last 7 days, oldest first
  function week(log, today) {
    const out = [];
    for (let k = 6; k >= 0; k--) {
      const d = shift(today, -k);
      out.push({ day: ymd(d), n: totalOn(log, ymd(d)), weekday: d.getDay(), isToday: k === 0 });
    }
    return out;
  }

  // weeks x 7 grid, Monday first, the last entry is this week
  function grid(log, today, weeks) {
    const dow = (today.getDay() + 6) % 7; // Monday = 0
    const start = shift(today, -dow - 7 * (weeks - 1));
    const cols = [];
    for (let w = 0; w < weeks; w++) {
      const col = [];
      for (let r = 0; r < 7; r++) {
        const d = shift(start, w * 7 + r);
        const day = ymd(d);
        col.push({ day, n: totalOn(log, day), future: d.getTime() > today.getTime() && day !== ymd(today), isToday: day === ymd(today) });
      }
      cols.push(col);
    }
    return cols;
  }

  // Shade 0 to 4 for each day against his own other active days (quartiles), not a fixed target.
  // Returns a function so the cut-offs are worked out once per draw.
  function shader(counts) {
    const s = counts.filter(n => n > 0).sort((a, b) => a - b);
    const cut = q => s[Math.floor(s.length * q)];
    const [q1, q2, q3] = [cut(0.25), cut(0.5), cut(0.75)];
    return n => n <= 0 ? 0 : n >= q3 ? 4 : n >= q2 ? 3 : n >= q1 ? 2 : 1;
  }

  // ---------- achievements ----------

  function minutes(at) { const [h, m] = at.split(":").map(Number); return h * 60 + m; }

  // longest run of neighbouring sets where each pair passes the test
  function runOf(sets, test) {
    let best = sets.length ? 1 : 0, run = best;
    for (let i = 1; i < sets.length; i++) {
      run = test(sets[i - 1].n, sets[i].n) ? run + 1 : 1;
      best = Math.max(best, run);
    }
    return best;
  }

  // Walks the whole log day by day. Numbers only ever go up, so a badge can't be lost by
  // doing more; it goes only when the log itself is corrected or a set is undone.
  function replay(log) {
    const have = {}, earned = {};
    const top = (k, v) => { if (v > (have[k] || 0)) have[k] = v; };
    const inc = k => { have[k] = (have[k] || 0) + 1; };
    const days = Object.keys(log).filter(d => log[d].total > 0).sort();
    let open = A.ALL.slice();
    let prev = null, prevMin = null, prevFifty = null, runMin = 0, runFifty = 0, rising = 0, bestDay = 0, bestSet = 0;
    const weeks = {}, months = {}, seenMonths = new Set();

    for (const day of days) {
      const { total: n, sets } = log[day];
      const d = fromYmd(day), yesterday = ymd(shift(d, -1)), md = day.slice(5), dow = d.getDay();
      const yn = totalOn(log, yesterday);

      have.total = (have.total || 0) + n;
      top("day", n);
      if (bestDay && n > bestDay) inc("dayRecords");
      bestDay = Math.max(bestDay, n);

      const wk = ymd(shift(d, -((dow + 6) % 7))), mo = day.slice(0, 7);
      weeks[wk] = (weeks[wk] || 0) + n; top("week", weeks[wk]);
      months[mo] = (months[mo] || 0) + n; top("month", months[mo]);

      rising = prev === yesterday && n > yn ? rising + 1 : 1;
      top("rising", rising);
      if (yn >= 10 && n >= 2 * yn) top("double", 1);
      if (yn >= 10 && n >= 3 * yn) top("triple", 1);

      if (n >= MIN) {
        inc("daysMin");
        runMin = prevMin === yesterday ? runMin + 1 : 1;
        top("streak", runMin);
        if (prev) {
          const off = Math.round((d - fromYmd(prev)) / 864e5) - 1;
          if (off >= 3) top("comeback3", 1);
          if (off >= 7) top("comeback7", 1);
        }
        if (dow === 1) inc("mondays");
        if (dow === 0 && runMin >= 2) inc("weekends");
        if (dow === 0 && runMin >= 7) inc("perfectWeeks");
        if (shift(d, 1).getDate() === 1 && runMin >= d.getDate()) inc("perfectMonths");
        seenMonths.add(day.slice(5, 7));
        top("months", seenMonths.size);
        top("d" + md, 1);
        if (dow === 5 && d.getDate() === 13) top("friday13", 1);
        if (md === days[0].slice(5) && day > days[0]) top("birthday1", 1);
        prevMin = day;
      }
      if (md === "07-18" && n >= 67) top("mandela", 1);
      if (n >= GOAL) {
        inc("fifties");
        runFifty = prevFifty === yesterday ? runFifty + 1 : 1;
        top("fiftyStreak", runFifty);
        prevFifty = day;
      }

      // sets
      have.setsTotal = (have.setsTotal || 0) + sets.length;
      top("setsDay", sets.length);
      top("tens", sets.filter(s => s.n >= 10).length);
      top("twenties", sets.filter(s => s.n >= 20).length);
      const up = runOf(sets, (a, b) => b > a), down = runOf(sets, (a, b) => b < a);
      for (const k of [3, 5]) {
        if (up >= k) top("ladder" + k, 1);
        if (down >= k) top("drop" + k, 1);
      }
      if (runOf(sets, (a, b) => a === b && a >= 10) >= 3) top("same3", 1);
      // reps written as free text have no time, so they count first
      let sum = n - sets.reduce((a, s) => a + s.n, 0), by8 = 0, byNoon = 0;
      let before8 = false, morning = false, afternoon = false, evening = false;
      sets.forEach((s, i) => {
        const m = minutes(s.at);
        top("set", s.n);
        if (bestSet && s.n > bestSet) inc("setRecords");
        bestSet = Math.max(bestSet, s.n);
        sum += s.n;
        top("hit" + sum, 1);
        if (i < 2 && sum >= GOAL) top("twoAndDone", 1);
        if (i && Math.abs(m - minutes(sets[i - 1].at)) <= 5) top("backToBack", 1);
        if (m < 240) top("midnight", 1);
        else {
          if (m < 480) { top("before8", 1); before8 = true; }
          if (m < 420) top("before7", 1);
          if (m < 360) top("before6", 1);
          if (m < 300) top("before5", 1);
        }
        if (m >= 720 && m < 840) top("lunch", 1);
        if (m >= 1320) top("after22", 1);
        if (m >= 1380) top("after23", 1);
        if (m < 480) by8 += s.n;
        if (m < 720) { byNoon += s.n; morning = true; } else if (m < 1020) afternoon = true; else evening = true;
      });
      if (before8) inc("earlyDays");
      if (by8 >= MIN) top("minBy8", 1);
      if (by8 >= GOAL) top("fiftyBy8", 1);
      if (byNoon >= GOAL) top("fiftyByNoon", 1);
      if (morning && afternoon && evening) top("allDay", 1);

      prev = day;
      open = open.filter(a => { if ((have[a.metric] || 0) < a.at) return true; earned[a.id] = day; return false; });
    }
    return { earned, have };
  }

  // how far along one is. Streaks count the run he is on now, not the best one.
  function progress(a, st) {
    const have = a.metric in st.now ? st.now[a.metric] : st.have[a.metric] || 0;
    const done = a.id in st.earned;
    return { done, day: st.earned[a.id] || null, have, left: Math.max(0, a.at - have), share: done ? 1 : Math.min(1, have / a.at) };
  }

  const BESTS = new Set(["set", "day", "week", "month", "setsDay", "tens", "twenties", "rising"]);
  function progressText(a, st) {
    const p = progress(a, st), f = n => n.toLocaleString("en-US").replace(/,/g, " ");
    if (p.done) return "Done";
    if (a.at === 1) return "Not yet";
    if (a.metric === "total") return `${f(p.left)} to go`;
    if (a.metric in st.now) return `${p.left} more ${p.left === 1 ? "day" : "days"}`;
    return BESTS.has(a.metric) && p.have ? `best ${f(p.have)} of ${f(a.at)}` : `${f(p.have)} of ${f(a.at)}`;
  }

  // the next one of each kind, nearest first
  function nextUp(st) {
    const seen = new Set(), out = [];
    for (const a of A.ALL) {
      if (a.id in st.earned || seen.has(a.metric)) continue;
      seen.add(a.metric);
      out.push({ ...a, ...progress(a, st), text: progressText(a, st) });
    }
    return out.sort((a, b) => b.share - a.share);
  }

  // earned ones, newest first; the hardest first within a day
  function latest(st) {
    const pos = new Map(A.ALL.map((a, i) => [a.id, i]));
    return A.ALL.filter(a => a.id in st.earned).sort((a, b) =>
      st.earned[b.id].localeCompare(st.earned[a.id]) || b.tier - a.tier || pos.get(b.id) - pos.get(a.id));
  }

  function rank(count) {
    let i = 0;
    while (i + 1 < A.RANKS.length && count >= A.RANKS[i + 1][0]) i++;
    const next = A.RANKS[i + 1];
    return { name: A.RANKS[i][1], next: next ? next[1] : null, left: next ? next[0] - count : 0 };
  }

  // What a new set earned, biggest first: crossing fifty, achievements, the minimum.
  function wins(before, after) {
    const out = [];
    if (before.today < GOAL && after.today >= GOAL) out.push({ kind: "goal", name: "Fifty today" });
    const fresh = A.ALL.filter(a => a.id in after.earned && !(a.id in before.earned));
    fresh.sort((a, b) => b.tier - a.tier); // stable: list order within a tier
    for (const a of fresh) out.push({ kind: "badge", name: a.name, id: a.id });
    if (before.today < MIN && after.today >= MIN) out.push({ kind: "min", name: "Minimum done" });
    return out;
  }

  function status(t) {
    if (t <= 0) return "Nothing yet today. Start with 5.";
    if (t < MIN) return `${MIN - t} to the minimum.`;
    if (t < GOAL) return `Minimum done. ${GOAL - t} to fifty.`;
    if (t === GOAL) return "Fifty. Day done.";
    return `Fifty plus ${t - GOAL}. Day done.`;
  }

  const api = {
    MIN, GOAL, HEADING, EMPTY_NOTE, ACHIEVEMENTS: A.ALL, GROUPS: A.GROUPS, TIERS: A.TIERS,
    parseLog, addToLog, removeSet, applyOps, queueUndo, hasLog,
    ymd, hm, shift, fromYmd, stats, week, grid, shader, progress, progressText, nextUp, latest, rank, wins, status, streakAt,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FiftyLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : this);

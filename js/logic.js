// Fifty: the pure logic. No DOM, no network. Shared by the app (browser) and the tests (node).
//
// The one record of push-ups is the "### Push-up log" list in Jade's vault note
// Areas/Health & Fitness.md. Each day is one line:
//   - 2026-12-20: 22 (16 at 09:58, 6 at 22:38), past the 20 minimum
// The app reads that note, adds or undoes a set by editing that day's line, and
// writes it back. Text it did not write (like "4 more late evening") is kept.
(function (root) {
  "use strict";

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

  function addToLog(text, day, n, at) {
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
        rest = rest.slice(0, close) + `, ${set}` + rest.slice(close);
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

  // ops: [{op: "add" | "undo", day, n, at}], oldest first
  function applyOps(text, ops) {
    let t = text;
    if (ops.length && !hasLog(t)) t = (t && !t.endsWith("\n") ? t + "\n\n" : t) + EMPTY_NOTE;
    for (const o of ops) {
      t = o.op === "undo" ? removeSet(t, o.day, o.n, o.at) : addToLog(t, o.day, o.n, o.at);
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

  function streakAt(log, today) {
    let k = totalOn(log, ymd(today)) >= MIN ? 0 : -1;
    let s = 0;
    while (totalOn(log, ymd(shift(today, k))) >= MIN) { s++; k--; }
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
    return {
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

  // ---------- milestones ----------

  const MILESTONES = [
    ...[100, 250, 500, 1000, 2500, 5000, 10000].map(x => ({ id: "total-" + x, kind: "total", at: x, name: `${x.toLocaleString("en-US")} push-ups all time` })),
    ...[3, 7, 14, 30, 50, 100].map(x => ({ id: "streak-" + x, kind: "streak", at: x, name: `${x}-day streak` })),
    ...[10, 15, 20, 25, 30, 40, 50].map(x => ({ id: "set-" + x, kind: "set", at: x, name: `${x} in one set` })),
    ...[50, 75, 100].map(x => ({ id: "day-" + x, kind: "day", at: x, name: x === GOAL ? "First fifty day" : `${x} in one day` })),
  ];

  function valueFor(kind, st, current) {
    if (kind === "total") return st.total;
    if (kind === "streak") return current ? st.streak : st.longestStreak;
    if (kind === "set") return st.bestSet ? st.bestSet.n : 0;
    return st.bestDay ? st.bestDay.n : 0;
  }

  function achieved(st) {
    return MILESTONES.filter(m => valueFor(m.kind, st, false) >= m.at).map(m => m.id);
  }

  // the next one of each kind, nearest first
  function nextUp(st) {
    const out = [];
    for (const kind of ["total", "streak", "set", "day"]) {
      const m = MILESTONES.find(x => x.kind === kind && valueFor(kind, st, false) < x.at);
      if (!m) continue;
      const have = valueFor(kind, st, kind === "streak");
      out.push({ ...m, have, left: m.at - have, share: Math.max(0, Math.min(1, have / m.at)) });
    }
    return out.sort((a, b) => b.share - a.share);
  }

  // What a new set earned, biggest first: crossing fifty, a milestone, the minimum.
  function wins(before, after) {
    const out = [];
    if (before.today < GOAL && after.today >= GOAL) out.push({ kind: "goal", name: "Fifty today" });
    const had = new Set(achieved(before));
    const now = MILESTONES.filter(m => valueFor(m.kind, after, false) >= m.at && !had.has(m.id));
    // only the top milestone of each kind (a 30 set also passes 25 and 20)
    const byKind = {};
    for (const m of now) if (!byKind[m.kind] || m.at > byKind[m.kind].at) byKind[m.kind] = m;
    for (const m of Object.values(byKind)) {
      if (m.id === "day-50" && out.length && out[0].kind === "goal") continue;
      out.push({ kind: "milestone", name: m.name, id: m.id });
    }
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
    MIN, GOAL, HEADING, EMPTY_NOTE, MILESTONES,
    parseLog, addToLog, removeSet, applyOps, queueUndo, hasLog,
    ymd, hm, shift, fromYmd, stats, week, grid, shader, achieved, nextUp, wins, status, streakAt,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FiftyLogic = api;
})(typeof globalThis !== "undefined" ? globalThis : this);

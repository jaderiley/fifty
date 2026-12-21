// node tests/logic.test.js  (from the fifty folder). Uses the real vault note when it is on this PC.
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const L = require("../js/logic.js");

let pass = 0;
const ok = (c, msg) => { assert.ok(c, msg); pass++; };
const eq = (a, b, msg) => { assert.deepStrictEqual(a, b, msg); pass++; };

const VAULT_NOTE = "C:/Users/jadea/OneDrive/Desktop/Me/Areas/Health & Fitness.md";
const sample = `---
type: area
---

## Push-ups (started 2026-12-19)
- Goal: 20 a day minimum.

### Push-up log
- 2026-12-19: 36 (32 at 11:00, 4 more late evening), first day, past the 20 minimum
- 2026-12-20: 22 (16 at 09:58, 6 at 22:38), past the 20 minimum
`;
const note = fs.existsSync(VAULT_NOTE) ? fs.readFileSync(VAULT_NOTE, "utf8") : sample;

// parse
const log = L.parseLog(note);
eq(log["2026-12-19"].total, 36, "19 Dec total");
eq(log["2026-12-19"].sets, [{ n: 32, at: "11:00" }], "free text is not a set");
ok(log["2026-12-20"].total >= 22, "20 Dec");
const s0 = L.parseLog(sample);
eq(s0["2026-12-20"].sets, [{ n: 16, at: "09:58" }, { n: 6, at: "22:38" }], "sets parsed");

// add to an existing day: free text kept, set appended
const a = L.addToLog(sample, "2026-12-19", 4, "21:00");
ok(a.includes("- 2026-12-19: 40 (32 at 11:00, 4 more late evening, 4 at 21:00), first day, past the 20 minimum"), "append");
eq(a.split("\n").length, sample.split("\n").length, "same line count");

// new day goes under the last one
const b = L.addToLog(sample, "2026-12-21", 10, "07:05");
const bl = b.split("\n");
ok(bl[bl.indexOf("- 2026-12-21: 10 (10 at 07:05)") - 1].startsWith("- 2026-12-20:"), "new day placed");
// an older missing day goes in date order
const c = L.addToLog(b, "2026-12-18", 5, "08:00");
const cl = c.split("\n");
ok(cl.indexOf("- 2026-12-18: 5 (5 at 08:00)") === cl.indexOf(cl.find(x => x.startsWith("- 2026-12-19"))) - 1, "date order");

// crossing the minimum once, "so far" dropped
const d0 = "### Push-up log\n- 2026-12-22: 16 so far (16 at 09:58)\n\n## Next\n";
const d1 = L.addToLog(d0, "2026-12-22", 6, "22:38");
ok(d1.includes("- 2026-12-22: 22 (16 at 09:58, 6 at 22:38), past the 20 minimum"), d1);
const d2 = L.addToLog(d1, "2026-12-22", 5, "23:00");
eq((d2.match(/20 minimum/g) || []).length, 1, "minimum note once");
ok(d2.endsWith("## Next\n"), "next heading kept");

// section bounded by the next heading
const e0 = "### Push-up log\n- 2026-12-01: 20\n## Other\n- 2026-12-01: 99\n";
eq(L.parseLog(e0)["2026-12-01"].total, 20, "bounded");
ok(L.addToLog(e0, "2026-12-02", 7, "08:00").indexOf("2026-12-02") < L.addToLog(e0, "2026-12-02", 7, "08:00").indexOf("## Other"), "insert inside");

// CRLF kept
eq(L.addToLog("### Push-up log\r\n- 2026-12-01: 5 (5 at 07:00)\r\n", "2026-12-01", 5, "08:00"),
  "### Push-up log\r\n- 2026-12-01: 10 (5 at 07:00, 5 at 08:00)\r\n", "crlf");

// no heading: add throws, applyOps creates the list at the end
assert.throws(() => L.addToLog("# x\n", "2026-12-01", 5, "08:00")); pass++;
eq(L.applyOps("# x\n", [{ op: "add", day: "2026-12-01", n: 5, at: "08:00" }]), "# x\n### Push-up log\n- 2026-12-01: 5 (5 at 08:00)\n", "created");
eq(L.applyOps("", [{ op: "add", day: "2026-12-01", n: 5, at: "08:00" }]), "### Push-up log\n- 2026-12-01: 5 (5 at 08:00)\n", "from empty");

// undo: last set, middle set, only set, look-alike numbers
const u1 = L.removeSet(d2, "2026-12-22", 5, "23:00");
eq(u1, d1, "undo last set gives back the earlier note");
const u2 = L.removeSet(d1, "2026-12-22", 6, "22:38");
ok(u2.includes("- 2026-12-22: 16 (16 at 09:58)\n"), "undo drops the minimum note: " + u2);
const u3 = L.removeSet("### Push-up log\n- 2026-12-23: 10 (10 at 07:00)\n- 2026-12-24: 3 (3 at 07:00)\n", "2026-12-23", 10, "07:00");
eq(u3, "### Push-up log\n- 2026-12-24: 3 (3 at 07:00)\n", "only set removes the line");
const look = "### Push-up log\n- 2026-12-25: 21 (16 at 22:38, 5 at 23:00), past the 20 minimum\n";
eq(L.removeSet(look, "2026-12-25", 6, "22:38"), look, "6 at 22:38 is not inside 16 at 22:38");
eq(L.removeSet(look, "2026-12-25", 16, "22:38"), "### Push-up log\n- 2026-12-25: 5 (5 at 23:00)\n", "first set of two");
eq(L.removeSet(sample, "2026-12-19", 32, "11:00").split("\n").find(x => x.startsWith("- 2026-12-19")), "- 2026-12-19: 4 (4 more late evening), first day", "undo keeps free text");
eq(L.removeSet(sample, "2026-12-30", 5, "08:00"), sample, "missing day: unchanged");

// queue: undo of an unsent set just drops it; a sent one queues an undo
const q = [{ op: "add", day: "2026-12-21", n: 10, at: "07:05" }, { op: "add", day: "2026-12-21", n: 5, at: "07:10" }];
eq(L.queueUndo(q, "2026-12-21", 5, "07:10"), [q[0]], "drop unsent");
eq(L.queueUndo([], "2026-12-20", 6, "22:38"), [{ op: "undo", day: "2026-12-20", n: 6, at: "22:38" }], "queue undo");
const applied = L.applyOps(sample, [...q, { op: "undo", day: "2026-12-20", n: 6, at: "22:38" }]);
eq(L.parseLog(applied)["2026-12-21"].total, 15, "ops add");
eq(L.parseLog(applied)["2026-12-20"].total, 16, "ops undo");

// stats
const now = new Date(2026, 11, 20, 12);
const st = L.stats(L.parseLog(sample), now);
eq([st.today, st.yesterday, st.total, st.streak, st.longestStreak, st.daysAtMin], [22, 36, 58, 2, 2, 2], "stats");
eq(st.bestSet, { n: 32, day: "2026-12-19" }, "best set");
eq(st.bestDay, { n: 36, day: "2026-12-19" }, "best day");
const gap = L.parseLog("### Push-up log\n- 2026-12-01: 25\n- 2026-12-02: 30\n- 2026-12-03: 31\n- 2026-12-05: 20\n- 2026-12-06: 10\n");
eq(L.stats(gap, new Date(2026, 11, 6, 9)).longestStreak, 3, "longest");
eq(L.stats(gap, new Date(2026, 11, 6, 9)).streak, 1, "today under 20 keeps yesterday's streak");
eq(L.stats(gap, new Date(2026, 11, 8, 9)).streak, 0, "missed day breaks it");

// week and grid
const w = L.week(L.parseLog(sample), now);
eq(w.map(x => x.n), [0, 0, 0, 0, 0, 36, 22], "week");
ok(w[6].isToday && w[6].weekday === 0, "20 Dec 2026 is a Sunday");
const g = L.grid(L.parseLog(sample), now, 12);
eq([g.length, g[11].length, g[11][6].day, g[11][6].isToday, g[11][5].n], [12, 7, "2026-12-20", true, 36], "grid ends today (Sunday)");
const g2 = L.grid({}, new Date(2026, 11, 16, 12), 2);
eq([g2[1][0].day, g2[1][2].isToday, g2[1][3].future, g2[1][2].future], ["2026-12-14", true, true, false], "grid future days");

// shades compare a day with his other days
const sh = ns => ns.map(L.shader(ns));
eq(sh([0, 36, 22, 20]), [0, 4, 3, 2], "first three days");
eq(sh([20, 25, 30, 35, 40, 45, 50, 55]), [1, 1, 2, 2, 3, 3, 4, 4], "even spread");
eq(sh([50, 50, 50, 50, 20]), [4, 4, 4, 4, 1], "one weak day stands out");
eq([sh([5]), sh([0, 0])], [[4], [0, 0]], "one day, no days");

// milestones and wins
const before = L.stats(L.parseLog(sample), now);
const after = L.stats(L.parseLog(L.addToLog(sample, "2026-12-20", 28, "23:30")), now);
const won = L.wins(before, after);
eq(won[0], { kind: "goal", name: "Fifty today" }, "fifty first");
ok(!won.some(x => x.id === "day-50"), "first fifty day folded into the fifty win");
ok(won.some(x => x.id === "total-100") === false && after.total === 86, "86 total: no 100 yet");
const w2 = L.wins(L.stats({}, now), L.stats(L.parseLog(L.addToLog(L.EMPTY_NOTE, "2026-12-20", 25, "08:00")), now));
eq(w2.map(x => x.name), ["25 in one set", "Minimum done"], "top set milestone only, then minimum");
const nu = L.nextUp(before);
ok(nu.length === 4 && nu[0].share >= nu[3].share, "next up sorted");
eq(nu.find(x => x.kind === "total").name, "100 push-ups all time", "next total");
eq(nu.find(x => x.kind === "streak").left, 1, "streak 2 -> 3 needs 1");

// status words
eq([0, 16, 20, 22, 50, 61].map(L.status), [
  "Nothing yet today. Start with 5.", "4 to the minimum.", "Minimum done. 30 to fifty.",
  "Minimum done. 28 to fifty.", "Fifty. Day done.", "Fifty plus 11. Day done."], "status");

console.log(`logic: ${pass} checks passed${note === sample ? " (sample note)" : " (real vault note read)"}`);

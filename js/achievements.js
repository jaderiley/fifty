// Fifty: every achievement there is. Data only, no DOM. logic.js works out which are earned.
// Nothing about them is stored: they are replayed from the push-up log each time, so
// correcting the log corrects the badges too.
//
// Each one: { id, group, metric, at, name, what, tier 1-5, label }
// metric is a number logic.js counts up day by day; the badge is earned when it reaches `at`.
(function (root) {
  "use strict";

  const TIERS = ["", "Bronze", "Silver", "Gold", "Ruby", "Diamond"];
  const GROUPS = [
    { id: "total", name: "All time", shape: "seal" },
    { id: "set", name: "One set", shape: "hex" },
    { id: "day", name: "One day", shape: "shield" },
    { id: "streak", name: "Streaks", shape: "peak" },
    { id: "show", name: "Showing up", shape: "round" },
    { id: "big", name: "Big weeks and months", shape: "octagon" },
    { id: "sets", name: "Set count", shape: "flathex" },
    { id: "moves", name: "Combos", shape: "notch" },
    { id: "clock", name: "Time of day", shape: "round" },
    { id: "lucky", name: "Exact numbers", shape: "octagon" },
    { id: "dates", name: "Special days", shape: "notch" },
  ];

  const ALL = [];
  const num = n => n.toLocaleString("en-US").replace(/,/g, " ");
  const short = n => n < 1000 ? String(n) : `${Math.floor(n / 100) / 10}k`;

  // a ladder of the same thing: cuts are where silver, gold, ruby and diamond start
  function track(group, metric, what, cuts, rows) {
    for (const [at, name] of rows) {
      ALL.push({ id: `${metric}-${at}`, group, metric, at, name, what: what(num(at)), tier: 1 + cuts.filter(c => at >= c).length, label: short(at) });
    }
  }
  // a one-off
  function one(group, metric, label, name, what, tier) {
    ALL.push({ id: metric, group, metric, at: 1, name, what, tier: tier || 1, label });
  }

  track("total", "total", n => n === "1" ? "Your first push-up" : `${n} push-ups all time`, [500, 2500, 10000, 36500], [
    [1, "First rep"], [50, "Fifty down"], [100, "Triple digits"], [250, "Quarter grand"], [500, "Half a grand"],
    [750, "Heavy traffic"], [1000, "The grand"], [1500, "Grand and a half"], [2000, "Two grand"], [2500, "Floor friend"],
    [3000, "Three grand"], [4000, "Four grand"], [5000, "Five grand"], [6000, "Six grand"], [7300, "A year of twenties"],
    [10000, "Ten thousand club"], [12500, "No brakes"], [15000, "Fifteen grand"], [18250, "A year of fifties"], [25000, "Quarter to a hundred"],
    [36500, "Two years of fifties"], [50000, "Fifty thousand"], [75000, "Iron floor"], [100000, "Six figures"],
  ]);
  track("set", "set", n => `${n} in one set`, [20, 35, 50, 75], [
    [5, "High five"], [10, "Double digits"], [15, "Warmed up"], [20, "Minimum in one"], [25, "Quarter ton"], [30, "Dirty thirty"],
    [35, "Shaking arms"], [40, "Forty straight"], [45, "So close"], [50, "The whole wall"], [60, "A minute's worth"],
    [70, "Seventy straight"], [75, "Three quarters"], [80, "Eighty straight"], [90, "Nearly there"], [100, "One hundred. One set."],
  ]);
  track("day", "day", n => `${n} in one day`, [50, 100, 200, 400], [
    [10, "On the board"], [20, "Minimum done"], [25, "Plus five"], [30, "Thirty up"], [35, "Pushing it"], [40, "Two minimums"], [45, "Five short"],
    [50, "First fifty day"], [60, "Overtime"], [75, "Day and a half"], [100, "Century"], [125, "Century plus"], [150, "Three walls"],
    [200, "Four walls"], [250, "Five walls"], [300, "This is Sparta"], [400, "Eight walls"], [500, "Ten walls"],
  ]);
  track("streak", "streak", n => `20 or more, ${n} days in a row`, [10, 30, 100, 365], [
    [2, "Back again"], [3, "Hat-trick"], [4, "Four on the trot"], [5, "Working week"], [7, "One full week"], [10, "Ten straight"], [14, "Two weeks"],
    [21, "Habit forming"], [30, "Thirty days"], [40, "Forty days"], [50, "Fifty of them"], [60, "Two months"], [75, "Hard seventy-five"], [90, "Quarter year"],
    [100, "Hundred days"], [150, "Won't stop"], [200, "Can't stop"], [250, "Two fifty"], [300, "Three hundred days"],
    [365, "The whole year"], [500, "Five hundred days"], [730, "Two whole years"], [1000, "Thousand days"],
  ]);
  track("streak", "fiftyStreak", n => `50 or more, ${n} days in a row`, [3, 7, 21, 50], [
    [2, "Double fifty"], [3, "Triple fifty"], [5, "Five fifties"], [7, "Week of fifties"], [10, "Ten fifties"], [14, "Fortnight of fifties"],
    [21, "Blackjack"], [30, "Month of fifties"], [50, "Fifty by fifty"], [75, "Seventy-five fifties"], [100, "Hundred fifties"], [365, "Year of fifties"],
  ]);
  track("show", "daysMin", n => n === "1" ? "Your first day at 20 or more" : `${n} days at 20 or more`, [25, 100, 300, 730], [
    [1, "Day one"], [5, "Five good days"], [10, "Ten good days"], [25, "Regular"], [50, "Local"], [75, "Part of the furniture"], [100, "Hundred good days"],
    [150, "One fifty"], [200, "Two hundred up"], [300, "Three hundred up"], [365, "Year's worth"], [500, "Lifer"], [730, "Two years' worth"], [1000, "Thousand good days"],
  ]);
  track("show", "fifties", n => `${n} days at 50 or more`, [10, 50, 100, 250], [
    [3, "Three fifty days"], [5, "Five fifty days"], [10, "Ten fifty days"], [15, "Fifteen fifty days"], [25, "Wall builder"], [50, "Fifty fifty days"],
    [75, "Bricklayer"], [100, "Hundred fifty days"], [200, "Master builder"], [365, "Skyscraper"],
  ]);
  track("show", "perfectWeeks", n => `${n === "1" ? "A full week" : n + " full weeks"}, Monday to Sunday, all 20 or more`, [2, 8, 26, 52], [
    [1, "Clean week"], [2, "Two clean weeks"], [4, "Four clean weeks"], [8, "Eight clean weeks"], [12, "Twelve clean weeks"], [26, "Half a year clean"], [52, "Fifty-two clean weeks"],
  ]);
  track("show", "perfectMonths", n => `20 or more every day of ${n === "1" ? "a calendar month" : n + " calendar months"}`, [1, 1, 6, 12], [
    [1, "Clean month"], [3, "Clean quarter"], [6, "Clean half"], [12, "Clean dozen"],
  ]);
  track("show", "weekends", n => `20 or more on both days of ${n === "1" ? "a weekend" : n + " weekends"}`, [4, 26, 52], [
    [1, "No days off"], [4, "Weekend worker"], [10, "Weekend regular"], [26, "Weekend warrior"], [52, "Year of weekends"],
  ]);
  track("show", "mondays", n => `20 or more on ${n} Mondays`, [10, 26, 52], [
    [3, "Monday person"], [10, "Never miss a Monday"], [26, "Monday machine"], [52, "Mondays are yours"],
  ]);
  track("big", "week", n => `${n} in one week, Monday to Sunday`, [200, 350, 500, 1000], [
    [75, "Rolling"], [100, "Hundred week"], [140, "Seven twenties"], [175, "Seven twenty-fives"], [200, "Two hundred week"], [250, "Big week"], [300, "Bigger week"],
    [350, "Seven fifties"], [400, "Four hundred week"], [500, "Monster week"], [700, "Seven centuries"], [1000, "Thousand week"],
  ]);
  track("big", "month", n => `${n} in one calendar month`, [750, 1500, 2500, 5000], [
    [150, "Month under way"], [300, "Solid month"], [500, "Five hundred month"], [620, "Month of twenties"], [750, "Strong month"], [1000, "Thousand month"], [1250, "Heavy month"],
    [1550, "Fifty a day month"], [2000, "Two thousand month"], [2500, "Huge month"], [3100, "Hundred a day month"], [5000, "Unreal month"],
  ]);
  track("sets", "setsTotal", n => `${n} sets logged`, [50, 200, 1000, 2500], [
    [5, "Five sets in"], [10, "Ten sets in"], [25, "Twenty-five sets"], [50, "Fifty sets"], [100, "Hundred sets"], [200, "Two hundred sets"],
    [365, "Set a day"], [500, "Five hundred sets"], [1000, "Thousand sets"], [2500, "Set in stone"],
  ]);
  track("sets", "setsDay", n => `${n} sets in one day`, [5, 8, 12, 20], [
    [3, "Three rounds"], [4, "Four rounds"], [5, "Five rounds"], [6, "Six rounds"], [8, "Eight rounds"], [10, "Ten rounds"], [12, "Championship rounds"], [20, "All day long"],
  ]);
  track("sets", "tens", n => `${n} sets of 10 or more in one day`, [3, 5, 10], [
    [2, "Two tens"], [3, "Three tens"], [5, "Five tens"], [10, "Ten by ten"],
  ]);
  track("sets", "twenties", n => `${n} sets of 20 or more in one day`, [2, 3, 5, 10], [
    [2, "Two twenties"], [3, "Three twenties"], [5, "Hundred the hard way"], [10, "Ten twenties"],
  ]);

  one("moves", "backToBack", "2x", "Back to back", "Two sets within 5 minutes");
  one("moves", "ladder3", "3↑", "Ladder up", "Three sets in a row in one day, each bigger than the last", 2);
  one("moves", "ladder5", "5↑", "Tall ladder", "Five sets in a row in one day, each bigger than the last", 4);
  one("moves", "drop3", "3↓", "Drop set", "Three sets in a row in one day, each smaller than the last");
  one("moves", "drop5", "5↓", "Long way down", "Five sets in a row in one day, each smaller than the last", 3);
  one("moves", "same3", "3=", "Copy, paste", "Three sets of the same size in a row, 10 or more each", 2);
  one("moves", "twoAndDone", "50/2", "Two and done", "Reach 50 in a day in two sets or fewer", 3);
  one("moves", "double", "x2", "Double up", "Do double what you did yesterday (yesterday 10 or more)", 2);
  one("moves", "triple", "x3", "Triple up", "Do triple what you did yesterday (yesterday 10 or more)", 3);
  track("moves", "rising", n => `${n} days in a row, each one more than the day before`, [4, 5, 7, 10], [
    [3, "Climbing"], [4, "Still climbing"], [5, "Stairway"], [7, "Up all week"], [10, "No ceiling"],
  ]);
  track("moves", "dayRecords", n => n === "1" ? "Beat your best day" : `Beat your best day ${n} times`, [3, 5, 10, 20], [
    [1, "New best day"], [3, "Moving the bar"], [5, "Record breaker"], [10, "Broken record"], [20, "Own worst enemy"],
  ]);
  track("moves", "setRecords", n => n === "1" ? "Beat your best set" : `Beat your best set ${n} times`, [3, 5, 10, 20], [
    [1, "New best set"], [3, "Getting stronger"], [5, "Much stronger"], [10, "Different animal"], [20, "Who is this"],
  ]);
  one("moves", "comeback3", "3d", "Back at it", "20 or more after 3 or more days off");
  one("moves", "comeback7", "7d", "The comeback", "20 or more after a week or more off", 2);

  one("clock", "before8", "<8", "Morning set", "A set before 08:00");
  one("clock", "before7", "<7", "Early bird", "A set before 07:00");
  one("clock", "before6", "<6", "Before the alarm", "A set before 06:00", 2);
  one("clock", "before5", "<5", "Stupid early", "A set between 04:00 and 05:00", 3);
  one("clock", "lunch", "12-2", "Lunch break", "A set between 12:00 and 14:00");
  one("clock", "after22", "22+", "Night shift", "A set after 22:00");
  one("clock", "after23", "23+", "Last call", "A set after 23:00", 2);
  one("clock", "midnight", "00+", "Go to bed", "A set between 00:00 and 04:00", 3);
  one("clock", "minBy8", "20<8", "Done by breakfast", "20 or more before 08:00", 2);
  one("clock", "fiftyByNoon", "50<12", "Free afternoon", "50 or more before 12:00", 3);
  one("clock", "fiftyBy8", "50<8", "Day already won", "50 or more before 08:00", 4);
  one("clock", "allDay", "3/3", "Morning, noon and night", "A set before 12:00, one before 17:00 and one after, all in one day", 2);
  track("clock", "earlyDays", n => `A set before 08:00 on ${n} days`, [15, 30, 100, 200], [
    [5, "Five mornings"], [15, "Morning person"], [30, "Month of mornings"], [100, "Sunrise club"],
  ]);

  const exact = (n, name, tier) => one("lucky", "hit" + n, String(n), name, `Land on exactly ${n} for the day after a set`, tier);
  exact(21, "Blackjack 21"); exact(33, "Thirty-three"); exact(42, "The answer"); exact(50, "On the nose", 2); exact(55, "Double nickel", 2);
  exact(66, "Clickety click", 2); exact(69, "Nice", 2); exact(77, "Lucky sevens", 2); exact(88, "Two fat ladies", 3); exact(99, "One short", 3);
  exact(100, "Bang on a hundred", 3); exact(111, "Triple ones", 3); exact(123, "One, two, three", 3); exact(222, "Triple twos", 5);

  const date = (id, label, name, what, tier) => one("dates", id, label, name, what, tier);
  date("d12-24", "24/12", "Night before", "20 or more on Christmas Eve");
  date("d12-25", "25/12", "Before the turkey", "20 or more on Christmas Day", 3);
  date("d12-26", "26/12", "Burn the leftovers", "20 or more on the Day of Goodwill", 2);
  date("d12-31", "31/12", "Out with a bang", "20 or more on New Year's Eve", 2);
  date("d01-01", "1/1", "Resolution kept", "20 or more on New Year's Day", 3);
  date("d02-14", "14/2", "Self love", "20 or more on Valentine's Day");
  date("d02-29", "29/2", "Leap day", "20 or more on 29 February", 5);
  date("d03-21", "21/3", "Human Rights Day", "20 or more on 21 March");
  date("d04-27", "27/4", "Freedom Day", "20 or more on 27 April");
  date("d05-01", "1/5", "Still working", "20 or more on Workers' Day");
  date("d06-16", "16/6", "Youth Day", "20 or more on 16 June");
  date("mandela", "67", "Sixty-seven", "67 or more on Mandela Day, 18 July", 4);
  date("d09-24", "24/9", "Braai Day", "20 or more on Heritage Day");
  date("d10-31", "31/10", "No tricks", "20 or more on Halloween");
  date("friday13", "F13", "Not superstitious", "20 or more on a Friday the 13th", 2);
  date("birthday1", "1 yr", "One year in", "20 or more on 19 December, a year after you started", 4);
  track("dates", "months", n => `20 or more in ${n} different months of the year`, [6, 9, 12], [
    [3, "Three months seen"], [6, "Half the calendar"], [9, "Three seasons"], [12, "Every month"],
  ]);

  // the title at the top of the page, by how many are earned
  const RANKS = [
    [0, "Rookie"], [15, "Starter"], [30, "Regular"], [50, "Grinder"], [75, "Contender"], [100, "Machine"],
    [130, "Beast"], [160, "Legend"], [200, "Myth"], [235, "Not human"], [ALL.length, "Finished the game"],
  ];

  const api = { ALL, GROUPS, TIERS, RANKS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FiftyAchievements = api;
})(typeof globalThis !== "undefined" ? globalThis : this);

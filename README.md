# Fifty

Jade's push-up app: fifty a day, twenty is the minimum. Installable web app (GitHub Pages), no build step, no dependencies.

Live: https://jaderiley.github.io/fifty/

- Every set is saved on the phone first, then written into the push-up log in Jade's private notes repo through the GitHub API, using a fine-grained key that only lives on the phone. This repo holds no key and no data.
- `js/achievements.js` lists every achievement; `js/logic.js` reads and edits the log lines and works out which are earned by replaying the log (nothing is stored, so correcting the log corrects the badges); `js/app.js` is the app; `sw.js` keeps it working offline (bump `VERSION` there on every change).
- Tests: `node tests/logic.test.js` and `node tests/e2e.js` (Playwright against a fake GitHub; screenshots in `tests/shots/`).

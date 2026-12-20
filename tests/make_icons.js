// node tests/make_icons.js : draws the app icons from HTML with the app's own font.
const path = require("path");
const { chromium } = require("playwright");
const EXE = "C:/Users/jadea/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe";
const font = "data:font/woff2;base64," + require("fs").readFileSync(path.resolve(__dirname, "../fonts/barlow-condensed-800.woff2")).toString("base64");
const html = (size, safe) => `<!doctype html><html><head><style>
@font-face{font-family:B;src:url(${font}) format("woff2");font-weight:800}
html,body{margin:0;width:${size}px;height:${size}px;background:#1630C9;overflow:hidden}
.w{position:absolute;inset:0;display:grid;place-items:center;align-content:center;gap:${size*0.035}px;transform:scale(${safe})}
.n{font:800 ${size*0.56}px/0.8 B;color:#FFD84A;letter-spacing:-0.02em}
.row{display:grid;grid-template-columns:repeat(5,1fr);gap:${size*0.022}px;width:${size*0.5}px}
.row i{display:block;aspect-ratio:1;border-radius:${size*0.022}px;background:#FFD84A}
.row i:nth-child(even){background:#FFC21F}
.row i:nth-child(5){background:rgba(255,255,255,.2)}
</style></head><body><div class="w"><div class="n">50</div><div class="row"><i></i><i></i><i></i><i></i><i></i></div></div></body></html>`;
(async () => {
  const b = await chromium.launch({ executablePath: EXE });
  for (const [name, size, safe] of [["icon-180", 180, 1], ["icon-192", 192, 1], ["icon-512", 512, 1], ["icon-maskable-512", 512, 0.78]]) {
    const p = await b.newPage({ viewport: { width: size, height: size } });
    await p.setContent(html(size, safe));
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: path.resolve(__dirname, `../icons/${name}.png`) });
    await p.close();
  }
  await b.close();
  console.log("icons written");
})();

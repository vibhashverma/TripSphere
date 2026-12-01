// Renders docs/architecture/*.mmd to PNG + SVG using mermaid inside headless Chromium (Playwright). Run: node scripts/render-diagrams.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'apps/web/package.json'));
const { chromium } = require('@playwright/test');
const mermaidJs = fs.readFileSync(path.join(root, 'node_modules/mermaid/dist/mermaid.min.js'), 'utf8');
const dir = path.join(root, 'docs/architecture');

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2 });
await page.setContent('<html><body style="margin:0;background:white"><div id="out"></div></body></html>');
await page.addScriptTag({ content: mermaidJs });
await page.evaluate(() => window.mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'loose', er: { useMaxWidth: false }, flowchart: { useMaxWidth: false, htmlLabels: true }, sequence: { useMaxWidth: false }, state: { useMaxWidth: false } }));
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.mmd'))) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  const svg = await page.evaluate(async (code) => { const { svg } = await window.mermaid.render('d' + Math.random().toString(36).slice(2), code); document.getElementById('out').innerHTML = svg; return svg; }, src);
  fs.writeFileSync(path.join(dir, f.replace('.mmd', '.svg')), svg);
  const el = await page.$('#out svg');
  await el.screenshot({ path: path.join(dir, f.replace('.mmd', '.png')) });
  console.log('rendered', f);
}
await browser.close();

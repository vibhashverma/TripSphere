// Builds reports/project-explanation/TripSphere_Complete_Project_Explanation.pdf from the .md (cover, TOC, headers/footers, page numbers). node scripts/build-pdf.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(root, 'apps/web/package.json'));
const { chromium } = req('@playwright/test');
const { marked } = createRequire(path.join(root, 'package.json'))('marked');
const dir = path.join(root, 'reports/project-explanation');
const md = fs.readFileSync(path.join(dir, 'TripSphere_Complete_Project_Explanation.md'), 'utf8');

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const heads = [...md.matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => ({ n: m[1], t: m[2] }));
let body = marked.parse(md).replace(/<h2>(\d+)\. ([^<]+)<\/h2>/g, (_, n, t) => `<h2 id="s${n}">${n}. ${t}</h2>`);
body = body.replace(/src="\.\.\/\.\.\/([^"]+)"/g, (_, p) => `src="${pathToFileURL(path.join(root, p)).href}"`);
const toc = heads.filter((h) => h.n !== '1' && h.n !== '2').map((h) => `<li><a href="#s${h.n}">${h.n}. ${h.t}</a></li>`).join('');
// first section (Cover) becomes the cover page; section 2 becomes the generated TOC
body = body.replace(/<h2 id="s1"[^>]*>1\. Cover<\/h2>/, '<div class="cover"><h1>TripSphere</h1><h2 class="sub">Complete Project Explanation</h2><p>Project 11 · Travel Search, Hotel Inventory &amp; Reservation Platform</p><p class="small">Synthetic data · Sandbox payments · Honest status of mocks and unverified items included</p><p class="small">Version 1.0.0 · Generated from <code>TripSphere_Complete_Project_Explanation.md</code></p></div><div class="pb"></div>').replace(/<\/div><div class="pb"><\/div><p>TripSphere[^]*?<\/p>/, '</div><div class="pb"></div>');
body = body.replace(/<h2 id="s2"[^>]*>2\. Table of contents<\/h2>[\s\S]*?(?=<h2 id="s3")/, `<h2 id="s2">Table of contents</h2><ol class="toc">${toc}</ol><div class="pb"></div>`);

const html = `<!doctype html><meta charset="utf-8"><style>
@page{size:A4;margin:22mm 16mm}
body{font:10.5pt/1.5 "Segoe UI",system-ui,sans-serif;color:#0f172a}
h2{color:#0a6b62;border-bottom:1px solid #d4f4ef;padding-bottom:2px;margin-top:20px;page-break-after:avoid}
img{max-width:100%;max-height:150mm;display:block;margin:8px auto;border:1px solid #e2e8f0;border-radius:4px}
table{border-collapse:collapse;width:100%;font-size:9.5pt;margin:8px 0}th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:left}th{background:#eefbf9}
code{background:#f1f5f9;padding:0 3px;border-radius:3px;font-size:9.5pt}pre{background:#f1f5f9;padding:8px;overflow:auto;font-size:9pt}
.cover{height:230mm;display:flex;flex-direction:column;justify-content:center;text-align:center}.cover h1{font-size:54pt;color:#0a6b62;margin:0}.cover .sub{border:0;font-size:24pt;color:#334155}.small{color:#64748b;font-size:10pt}
.toc{list-style:none;padding:0;columns:2;font-size:9.5pt;line-height:1.5}.toc a{color:#0f172a;text-decoration:none}.pb{page-break-after:always}
</style><body>${body}</body>`;

const out = path.join(dir, 'TripSphere_Complete_Project_Explanation.pdf');
const b = await chromium.launch();
const p = await b.newPage();
const htmlPath = path.join(dir, '_build.html');
fs.writeFileSync(htmlPath, html);
await p.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
await p.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
await p.pdf({ path: out, format: 'A4', printBackground: true, displayHeaderFooter: true,
  headerTemplate: '<div style="font:8px sans-serif;color:#64748b;width:100%;padding:0 16mm;display:flex;justify-content:space-between"><span>TripSphere — Complete Project Explanation</span><span>Project 11</span></div>',
  footerTemplate: '<div style="font:8px sans-serif;color:#64748b;width:100%;padding:0 16mm;display:flex;justify-content:space-between"><span>Synthetic data · sandbox payments</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>',
  margin: { top: '22mm', bottom: '18mm', left: '16mm', right: '16mm' } });
await b.close();
fs.rmSync(htmlPath);
console.log('wrote', out, (fs.statSync(out).size / 1024).toFixed(0) + ' KB');

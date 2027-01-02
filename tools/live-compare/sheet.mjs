// sheet.mjs <out.jpg> <row height> <columns> <picture>...  : puts pictures side by side.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const pw = createRequire(import.meta.url)(execSync('npm root -g').toString().trim() + '/playwright');
const [out, h, cols, ...files] = process.argv.slice(2);
const b = await pw.chromium.launch();
const p = await b.newPage({ viewport: { width: 400, height: 300 } });
await p.setContent(`<body style="margin:0;background:#dfe5e5;width:max-content"><div style="display:grid;grid-template-columns:repeat(${cols},max-content);gap:16px;padding:16px;align-items:start">${files.map((f) => `<img style="height:${h}px;border-radius:8px" src="data:image/${f.endsWith('g') && f.endsWith('jpg') ? 'jpeg' : 'png'};base64,${readFileSync(f).toString('base64')}">`).join('')}</div>`);
const box = await p.evaluate(() => ({ width: document.body.scrollWidth, height: document.body.scrollHeight }));
await p.setViewportSize(box);
await p.screenshot({ path: out, type: 'jpeg', quality: 82 });
await b.close();

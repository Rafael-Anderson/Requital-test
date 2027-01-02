// Compares two folders made by look.mjs. Prints page names and counts; with --show also the
// first differing lines (shop content: for your own eyes, not for a public log).
import { readdirSync, readFileSync, existsSync } from 'node:fs';
const [a, b] = process.argv.slice(2);
const show = process.argv.includes('--show');
const read = (d, f) => JSON.parse(readFileSync(`${d}/${f}`, 'utf8'));
let pages = 0, differ = 0, answers = 0, answersDiffer = 0;
// What may differ by itself: the clock and the build's own file names.
const SKIP = /nonce|csrf|serverTime|generatedAt/i;
const clean = (v) => JSON.stringify(v, (k, x) => (SKIP.test(k) ? undefined : x));
for (const f of readdirSync(a).filter((x) => x.endsWith('.json')).sort()) {
  if (!existsSync(`${b}/${f}`)) { console.log('MISSING after', f); differ++; continue; }
  const x = read(a, f), y = read(b, f);
  if (f.endsWith('.answers.json')) {
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      answers++;
      if (clean(x[k]) === clean(y[k])) continue;
      answersDiffer++;
      console.log('answer differs', f.replace('.answers.json', ''), k.slice(0, 120), x[k] ? '' : '(new)', y[k] ? '' : '(gone)');
      if (show) console.log('  ', clean(x[k])?.slice(0, 400), '\n  ', clean(y[k])?.slice(0, 400));
    }
    continue;
  }
  pages++;
  const why = [];
  for (const k of ['status', 'path', 'title', 'wide', 'text']) if (x[k] !== y[k]) why.push(k);
  const s = new Set(x.rows), t = new Set(y.rows);
  const gone = (x.rows ?? []).filter((r) => !t.has(r)), come = (y.rows ?? []).filter((r) => !s.has(r));
  if (gone.length || come.length) why.push(`elements -${gone.length} +${come.length}`);
  if (!why.length) continue;
  differ++;
  console.log('page differs', f.replace('.json', ''), why.join(', '));
  if (show) for (const r of [...gone.slice(0, 4).map((r) => '  - ' + r), ...come.slice(0, 4).map((r) => '  + ' + r)]) console.log(r.slice(0, 220));
}
console.log(`pages: ${differ} differ of ${pages}; public answers: ${answersDiffer} differ of ${answers}`);

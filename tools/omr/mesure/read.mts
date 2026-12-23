// Lit les pages brutes avec le vrai code de l'app : portées, modèle, mesures.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const [,, root, app, model, only] = process.argv;
const imp = (p: string) => import(pathToFileURL(app + p).href);
const st = await imp('/src/services/omr/staves.ts'); const pg = await imp('/src/services/omr/page.ts'), de = await imp('/src/services/omr/decode.ts'), as = await imp('/src/services/omr/assemble.ts');
const ort = await import(pathToFileURL(app + '/node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs').href);
ort.env.wasm.numThreads = Number(process.env.TH ?? 1); 
const ses = await ort.InferenceSession.create(new Uint8Array(fs.readFileSync(model)), {executionProviders: ['wasm']});
const pages = JSON.parse(fs.readFileSync(root + '/raw/pages.json', 'utf8')).filter((p: any) => !only || p.name.startsWith(only));
const joined: any[] = []; let T = 0, M = 0, O = 0; const dump: any = {};
for (const p of pages) {
  const pre = pg.preparePage(new Uint8Array(fs.readFileSync(root + '/' + p.f)), p.w, p.h); const staves = pre.staves; const lines: any[] = []; const t0 = performance.now();
  for (const s of staves) {
    const c = s.crop;
    const r = await ses.run({staff: new ort.Tensor('float32', c.data, [1, 1, 288, c.width])});
    const symbols = de.readStaff({grid: r.grid.data, lanes: r.lanes.data, cols: r.lanes.dims[2]});
    lines.push({page: pages.indexOf(p) + 1, toPage: (x: number, step: number) => { const q = st.cropToPage(s.track, x, st.CROP.midY - (step * st.CROP.space) / 2); return {x: q.x, y: q.y}; }, symbols, gap: s.gap, indent: s.indent});
    if (process.env.GAP) { const t = symbols.find((q: any) => q.kind === 'time'); const last = symbols[symbols.length - 1]; if (t || s.gap > 1.2 || s.indent > 1.5 || (last?.kind === 'bar' && last.bar !== 'single')) console.log('   ', lines.length - 1, 'gap', s.gap.toFixed(2), 'retrait', s.indent.toFixed(1), t ? t.time.join('/') + '@' + Math.round(t.x) : '', 'fin', last?.bar ?? last?.kind); }
  }
  const ms = performance.now() - t0; T += ms;
  if (process.env.KEYS) lines.slice(0, 3).forEach((l: any) => { const k = l.symbols.find((q: any) => q.kind === 'key'); console.log('  clé', k?.p, k?.costs.map((c: number) => +c.toFixed(1)).join(' ')); });
  const keep = as.violinStaves(lines.map((l: any) => l.symbols)); const good = lines.filter((_: any, i: number) => keep[i]); if (process.env.JOIN) { joined.push(...good.map((l: any) => ({...l, page: pages.indexOf(p) + 1}))); if (p !== pages[pages.length - 1]) continue; } const secs = as.assembleScore(process.env.JOIN ? joined : good); dump[p.name] = secs.map((q: any) => ({...q, places: q.notes.map((n: any) => q.places.get(n.id) ?? null)}));
  const ok = secs.reduce((n: number, s: any) => n + s.measures.filter((m: any) => m.ok).length, 0), all = secs.reduce((n: number, s: any) => n + s.measures.length, 0);
  M += all; O += ok;
  console.log(p.name.padEnd(14), `${ok}/${all} mesures`, secs.map((s: any) => `[${s.time.join('/')}${s.timeFound ? '' : '?'} clé ${s.sharpsOrFlats} ${s.notes.length} notes ; à revoir ${s.measures.filter((m: any) => !m.ok).map((m: any) => m.number + ':' + m.beats.toFixed(2)).join(' ')}]`).join(' '), Math.round(ms / staves.length), 'ms/portée');
}
console.log('TOTAL', O, '/', M, (100 * O / M).toFixed(1) + ' %');
fs.writeFileSync(root + '/read.json', JSON.stringify(dump));

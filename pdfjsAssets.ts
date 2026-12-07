/**
 * Publie les fichiers annexes de pdf.js sous <base>/pdfjs/ :
 * - wasm/ : décodeurs d'images JBIG2 et JPEG 2000. Les scans d'IMSLP sont en JBIG2 ;
 *   sans ce décodeur, leurs pages s'affichent en blanc et aucune portée n'est trouvée.
 * - standard_fonts/ : polices des PDF qui ne les embarquent pas.
 * quickjs-eval (≈ 470 ko) n'est pas publié : il ne sert qu'aux scripts des formulaires PDF
 * (pdf.sandbox), que la lecture de partition n'utilise jamais. Le service worker
 * n'a donc pas à le télécharger à l'installation.
 */
import fs from 'fs';
import path from 'path';
import type {Plugin} from 'vite';

const ROOT = path.resolve('node_modules/pdfjs-dist');
const DIRS = ['wasm', 'standard_fonts'];
const WANTED = /\.(wasm|js|pfb|ttf)$/;
const UNUSED = /^quickjs/;

function listAssets(): Array<{rel: string; abs: string}> {
  const out: Array<{rel: string; abs: string}> = [];
  for (const dir of DIRS) {
    const absDir = path.join(ROOT, dir);
    if (!fs.existsSync(absDir)) continue;
    for (const f of fs.readdirSync(absDir)) {
      if (WANTED.test(f) && !UNUSED.test(f)) out.push({rel: `${dir}/${f}`, abs: path.join(absDir, f)});
    }
  }
  return out;
}

export function pdfjsAssets(): Plugin {
  return {
    name: 'larchet-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0];
        const i = url.indexOf('/pdfjs/');
        if (i < 0) return next();
        const rel = decodeURIComponent(url.slice(i + '/pdfjs/'.length));
        const asset = listAssets().find((a) => a.rel === rel);
        if (!asset) return next();
        res.setHeader('Content-Type', rel.endsWith('.wasm') ? 'application/wasm' : rel.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        fs.createReadStream(asset.abs).pipe(res);
      });
    },
    generateBundle() {
      for (const a of listAssets()) {
        this.emitFile({type: 'asset', fileName: `pdfjs/${a.rel}`, source: fs.readFileSync(a.abs)});
      }
    },
  };
}

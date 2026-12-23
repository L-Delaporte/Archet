"""Fabrique des portées étiquetées : python build.py <graine> <secondes> <dossier> <part LilyPond>"""
import sys, os, random, time, json, glob, shutil
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np, cv2, resvg_py
import lily, vero
from labels import staff_labels, UP, DOWN, MARGIN_X
SP = 20
F = 'C:/Windows/Fonts/'
SER = [('times.ttf', 'timesbd.ttf', 'timesi.ttf', 'timesbi.ttf', 'Times New Roman'), ('georgia.ttf', 'georgiab.ttf', 'georgiai.ttf', 'georgiaz.ttf', 'Georgia'), ('pala.ttf', 'palab.ttf', 'palai.ttf', 'palabi.ttf', 'Palatino Linotype'), ('cambriab.ttf', 'cambriai.ttf', 'cambriaz.ttf', 'constan.ttf', 'Constantia')]
def raster(svg, pg, rng):
    sps = [s['sp'] for s in pg['staves']]
    if not sps: return None, 0
    W = round(pg['w'] / max(sps) * SP)
    if W > 5200: return None, 0
    f = rng.choice(SER)
    svg = svg.replace('Times, Tinos, serif', f[4]).replace('font-family="serif"', 'font-family="%s"' % f[4])
    b = bytes(resvg_py.svg_to_bytes(svg_string=svg, width=W, background='white', dpi=96, skip_system_fonts=True, font_files=[F + x for x in f[:4] if os.path.exists(F + x)], serif_family=f[4]))
    im = cv2.imdecode(np.frombuffer(b, np.uint8), 0)
    return im, im.shape[1] / pg['w']
def put(pg, im, k, out, idx, src):
    n = 0
    for s in pg['staves']:
        sp = s['sp'] * k
        lab = staff_labels(s)
        if len(lab['ev']) < 3: continue
        f = SP / sp; x0 = s['x0'] * k - MARGIN_X * sp; x1 = s['x1'] * k + MARGIN_X * sp; y0 = s['mid'] * k - UP * sp; y1 = s['mid'] * k + DOWN * sp
        w = round((x1 - x0) * f); h = round((UP + DOWN) * SP)
        M = np.float32([[f, 0, -x0 * f], [0, f, -y0 * f]])
        c = cv2.warpAffine(im, M, (w, h), flags=cv2.INTER_AREA if f < 1 else cv2.INTER_LINEAR, borderValue=255)
        ok, png = cv2.imencode('.png', c, [cv2.IMWRITE_PNG_COMPRESSION, 4]); b = png.tobytes()
        lab['o'] = out.tell(); lab['n'] = len(b); lab['w'] = w; lab['src'] = src; out.write(b); idx.write(json.dumps(lab, separators=(',', ':')) + '\n'); n += 1
    return n
def main(seed, secs, dst, share):
    rng = random.Random(seed); os.makedirs(dst, exist_ok=True); tmp = os.path.join(dst, 'tmp%d' % seed); t0 = time.time(); n = 0; tl = 0
    with open(f'{dst}/s{seed}.bin', 'wb') as out, open(f'{dst}/s{seed}.jsonl', 'w') as idx:
        while time.time() - t0 < secs:
            try:
                if tl <= share * (time.time() - t0):
                    a = time.time(); os.makedirs(tmp, exist_ok=True)
                    for f in glob.glob(tmp + '/*'): os.remove(f)
                    doc = lily.Doc()
                    for b in range(5): lily.make_book(doc, rng, 'b%d' % b)
                    open(tmp + '/x.ly', 'w', encoding='utf-8').write('\n'.join(doc.lines)); r = lily.run(tmp + '/x.ly', tmp)
                    for f in glob.glob(tmp + '/*.svg'):
                        pg = lily.parse_svg(f, doc.map); im, k = raster(open(f, encoding='utf-8').read(), pg, rng)
                        if im is not None: n += put(pg, im, k, out, idx, 'l')
                    tl += time.time() - a
                else:
                    for svg, pg in vero.render(rng, rng.randint(30, 110)):
                        im, k = raster(svg, pg, rng)
                        if im is not None: n += put(pg, im, k, out, idx, 'v')
            except Exception as e: print('!', seed, type(e).__name__, str(e)[:150], flush=True)
            out.flush(); idx.flush()
    shutil.rmtree(tmp, ignore_errors=True); print('fini', seed, n, flush=True)
if __name__ == '__main__': main(int(sys.argv[1]), float(sys.argv[2]), sys.argv[3], float(sys.argv[4]))

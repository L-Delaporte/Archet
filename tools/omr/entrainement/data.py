"""Portées d'entraînement : abîmées à la volée pour ressembler à des scans, avec leurs cibles."""
import json, glob, os, random
import numpy as np, cv2, torch
from torch.utils.data import Dataset
SP0 = 20; SP = 16; UP0 = 11.0; MID = 164; H = 288; ST = 8; ROWS = H // ST; R0 = 20
EV = ['none', 'note', 'rest', 'mrest', 'bar', 'clef', 'key', 'time']
BARS = ['|', '||', '|.', ':|.', '.|:', ':..:']; BARX = {'.|:-|.': '.|:', ':|]': ':|.', ';': '|', '!': '|', '.|:-||': '.|:'}
CLEFS = ['clefs.G', 'clefs.F', 'clefs.C']
TIMES = ['4/4', 'C', '3/4', '2/4', '6/8', 'C|', '3/8', '9/8', '12/8', '2/2', '3/2', '5/4', '6/4']
FLAGS = ['stac', 'acc', 'ten', 'ss', 'se', 'tie', 'trill', 'ferm']
cv2.setNumThreads(0)

def smooth_noise(rng, h, w, cell):
    gh, gw = max(2, int(h / cell) + 2), max(2, int(w / cell) + 2)
    return cv2.resize(rng.standard_normal((gh, gw)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)

def degrade(im, rng, hard=1.0):
    """im : encre 0..1 (1 = noir), à SP0 px par interligne, déjà placée. Rend une image du même cadre."""
    h, w = im.shape; mode = rng.random()
    s = rng.uniform(.42, 1.0) if rng.random() < .8 else 1.0           # finesse du scan
    a = cv2.resize(im, (max(8, int(w * s)), max(8, int(h * s))), interpolation=cv2.INTER_AREA)
    hh, ww = a.shape; u = SP0 * s                                        # px par interligne
    if mode < .12: pass                                                   # PDF numérique net
    else:
        a = cv2.GaussianBlur(a, (0, 0), u * rng.uniform(.02, .11))
        t = rng.uniform(.26, .66)                                         # seuil : encre grasse ou maigre
        t = t + smooth_noise(rng, hh, ww, u * rng.uniform(4, 20)) * rng.uniform(0, .10)      # encrage inégal
        t = t + smooth_noise(rng, hh, ww, max(1.2, u * rng.uniform(.08, .25))) * rng.uniform(0, .17)  # bords rongés
        g = rng.uniform(3, 6) if rng.random() < .3 else rng.uniform(10, 40)
        a = 1 / (1 + np.exp(-g * (a - t))).astype(np.float32)
        if rng.random() < .35:                                            # traits effacés
            m = smooth_noise(rng, hh, ww, u * rng.uniform(.5, 2)); a = a * (m < rng.uniform(1.3, 2.6))
        if rng.random() < .35:                                            # poussières
            for _ in range(int(rng.integers(1, 40))):
                y, x = int(rng.integers(0, hh)), int(rng.integers(0, ww)); r_ = max(1, int(u * rng.uniform(.03, .14)))
                cv2.circle(a, (x, y), r_, 1.0 if rng.random() < .75 else 0.0, -1)
        if rng.random() < .06:                                            # rayures
            for _ in range(int(rng.integers(1, 4))):
                y = int(rng.integers(0, hh)); cv2.line(a, (int(rng.integers(0, ww)), y), (int(rng.integers(0, ww)), y + int(rng.integers(-8, 8))), 1.0, 1)
        if rng.random() < .3: a = cv2.GaussianBlur(a, (0, 0), u * rng.uniform(.02, .09))
    if rng.random() < .3: a = a + rng.standard_normal(a.shape).astype(np.float32) * rng.uniform(.01, .08)
    a = a * rng.uniform(.65, 1.0)
    if rng.random() < .2: a = a + np.abs(smooth_noise(rng, hh, ww, u * 12)) * rng.uniform(0, .12)
    if rng.random() < .2:
        q = cv2.imencode('.jpg', (np.clip(1 - a, 0, 1) * 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, int(rng.integers(35, 90))])[1]
        a = 1 - cv2.imdecode(q, 0).astype(np.float32) / 255
    return cv2.resize(a, (w, h), interpolation=cv2.INTER_LINEAR if s < 1 else cv2.INTER_AREA)

def complete(line):
    """Faux si une mesure n'a aucune étiquette : passage à deux voix des premières séries, mal relevé."""
    k, seen = 0, False
    for e in json.loads(line)['ev']:
        if e['t'] == 'bar':
            if seen and k == 0: return False
            seen, k = True, 0
        elif e['t'] in ('note', 'rest', 'mrest'): k += 1
    return True

class Staves(Dataset):
    def __init__(s, root, width=1024, val=False, aug=True):
        s.root, s.width, s.aug, s.val = root, width, aug, val; s.idx = []; s.fh = {}
        for f in sorted(glob.glob(root + '/s*.jsonl')):
            for i, l in enumerate(open(f)):
                if (i % 50 == 0) != val: continue
                if l.endswith('\n') and complete(l): s.idx.append((f[:-6] + '.bin', l))
    def __len__(s): return len(s.idx)
    def raw(s, i):
        f, l = s.idx[i]; d = json.loads(l)
        if f not in s.fh: s.fh[f] = open(f, 'rb')
        s.fh[f].seek(d['o']); im = cv2.imdecode(np.frombuffer(s.fh[f].read(d['n']), np.uint8), 0)
        return 1 - im.astype(np.float32) / 255, d
    def __getitem__(s, i):
        im, d = s.raw(i); seed = i if s.val else np.random.randint(1 << 31); rng = np.random.default_rng(seed)
        h, w = im.shape; W = s.width
        fx = SP / SP0 * (rng.uniform(.9, 1.1) if s.aug else 1); fy = SP / SP0 * (rng.uniform(.965, 1.035) if s.aug else 1)
        tot = w * fx
        if tot > W and s.width < 4000:
            r = rng.random(); x0 = 0 if r < .5 else (tot - W if r < .65 else rng.uniform(0, tot - W))
        else: x0 = -rng.uniform(0, max(1, min(24, W - tot))) if s.aug else 0
        if s.aug: im = degrade(im, rng)
        X, Y = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
        dy = 0; dx = 0
        if s.aug:
            dy = rng.normal(0, .07) * SP + (X / W - .5) * rng.normal(0, .12) * SP
            a = rng.uniform(0, .09) * SP; dy = dy + cv2.resize(smooth_noise(rng, 2, W, SP * rng.uniform(8, 30))[:1], (W, H)) * a
            dx = cv2.resize(rng.standard_normal((2, max(2, W // 160))).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC) * rng.uniform(0, .1) * SP + (Y - MID) * rng.normal(0, .015)
            if rng.random() < .5: dy = dy + cv2.resize(smooth_noise(rng, 4, W, SP * rng.uniform(1.5, 4))[:2], (W, H), interpolation=cv2.INTER_CUBIC) * rng.uniform(0, .055) * SP
        q = (Y - MID + dy) / fy / SP0
        if s.aug and rng.random() < .65:  # gravure à la main : l'espacement dérive hors de la portée
            st = [np.clip(rng.normal(.035, .05) + cv2.resize(rng.standard_normal((2, max(2, W // 90))).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC) * rng.uniform(0, .05), -.08, .2) + 1 for _ in range(2)]
            q = np.where(q > 2, 2 + (q - 2) / st[0], np.where(q < -2, -2 + (q + 2) / st[1], q))
        mx = ((X + x0 + dx) / fx).astype(np.float32); my = ((q + UP0) * SP0).astype(np.float32)
        out = cv2.remap(im, mx, my, cv2.INTER_LINEAR, borderValue=0)
        if s.aug and rng.random() < .12:  # bord de page ou texte coupé
            out[: int(rng.integers(0, 40))] = 0
        T = W // ST
        px = lambda x: x * SP0 * fx - x0   # interlignes -> px
        hm = np.zeros((ROWS, T), np.int64); hw = np.ones((ROWS, T), np.float32); ac = np.full((ROWS, T), -1, np.int64)
        for x, p, t, a in d['heads']:
            c = int(px(x) // ST); r = R0 - p
            if not (0 <= r < ROWS and 0 <= c < T): continue
            for cc in (c - 1, c + 1):
                if 0 <= cc < T and hm[r, cc] == 0: hw[r, cc] = 0
            hm[r, c] = t + 1; hw[r, c] = 1; 
            if t < 3: ac[r, c] = a
        ev = np.zeros(T, np.int64); ew = np.ones(T, np.float32); A = {k: np.full(T, -1, np.int64) for k in ('log', 'dots', 'tup', 'finger', 'bow', 'mr', 'bar', 'clef', 'key', 'time')}
        fl = np.full((len(FLAGS), T), -1, np.float32)
        for e in d['ev']:
            c = int(px(e['x']) // ST); t = e['t']
            if not 0 <= c < T: continue
            if t == 'bar':
                b = BARX.get(e['b'], e['b'])
                if b not in BARS: continue
                A['bar'][c] = BARS.index(b)
            elif t == 'clef': A['clef'][c] = CLEFS.index(e['c']) if e['c'] in CLEFS else 0
            elif t == 'key': A['key'][c] = e['k'] + 7
            elif t == 'time':
                if e['m'] not in TIMES: continue
                A['time'][c] = TIMES.index(e['m'])
            elif t == 'mrest': A['mr'][c] = min(e['n'], 20)
            else:
                A['log'][c] = min(e['log'], 6); A['dots'][c] = min(e['dots'], 2); A['tup'][c] = e['tup']
                if t == 'note':
                    A['finger'][c] = e['f'] + 1 if 'f' in e else 0; A['bow'][c] = {'down': 1, 'up': 2}.get(e.get('bow'), 0)
                    for j, k in enumerate(FLAGS): fl[j, c] = e.get(k, 0)
            for cc in (c - 1, c + 1):
                if 0 <= cc < T and ev[cc] == 0: ew[cc] = 0
            ev[c] = EV.index(t); ew[c] = 1
        return dict(x=torch.from_numpy(out[None].astype(np.float32)), hm=torch.from_numpy(hm), hw=torch.from_numpy(hw), ac=torch.from_numpy(ac), ev=torch.from_numpy(ev), ew=torch.from_numpy(ew), fl=torch.from_numpy(fl), **{k: torch.from_numpy(v) for k, v in A.items()})

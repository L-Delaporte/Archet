"""Musique de violon inventée, sous une forme abstraite que LilyPond et Verovio savent graver.

Une hauteur est un indice diatonique d = octave*7 + degré (Do=0) ; la ligne du milieu (Si4) vaut 34.
"""
from fractions import Fraction as F
import random

MID = 34
SHARP = [3, 0, 4, 1, 5, 2, 6]
FLAT = [6, 2, 5, 1, 4, 0, 3]
Q = F(1, 4)

def key_alter(key, degree):
    if key > 0 and degree in SHARP[:key]: return 1
    if key < 0 and degree in FLAT[:-key]: return -1
    return 0

# (log, points, n-olet) ; log : 0 ronde, 1 blanche, 2 noire, 3 croche, 4 double, 5 triple
def dur(log, dots=0, tup=None):
    d = F(1, 2 ** log)
    d = d * (2 - F(1, 2 ** dots))
    if tup: d = d * F(tup[1], tup[0])
    return d

T = (3, 2)
def n(log, dots=0): return ('n', log, dots, None)
def r(log, dots=0): return ('r', log, dots, None)
def tup(num, den, items): return [(k, l, d, (num, den, i, len(items))) for i, (k, l, d, _) in enumerate(items)]

# Cellules d'un temps de noire, avec un poids et une densité (0 calme … 3 très dense)
SIMPLE1 = [
    ([n(2)], 6, 0), ([n(3), n(3)], 8, 1), ([n(4)] * 4, 9, 2), ([n(3, 1), n(4)], 4, 1),
    ([n(3), n(4), n(4)], 3, 2), ([n(4), n(4), n(3)], 3, 2), ([n(4), n(3), n(4)], 1.2, 2),
    (tup(3, 2, [n(3)] * 3), 3.5, 1), (tup(6, 4, [n(4)] * 6), .8, 3), ([n(5)] * 8, .7, 3),
    ([r(2)], 1.6, 0), ([r(3), n(3)], 1.2, 1), ([n(3), r(3)], 1.2, 1), ([n(4), r(4), n(4), r(4)], .3, 2),
    ([r(4), n(4), n(4), n(4)], .7, 2), ([n(3, 1), n(5), n(5)], .5, 2), ([n(4, 1), n(5), n(4, 1), n(5)], .4, 3),
    ([n(4), r(4), n(3)], .25, 2), ([n(3), r(4), n(4)], .25, 2), ([r(3), n(4), n(4)], .4, 2),
    (tup(3, 2, [r(3), n(3), n(3)]), .25, 1), (tup(3, 2, [n(2), n(3)]), .3, 1), (tup(3, 2, [n(4)] * 3) + [n(3)], .25, 3),
    ([n(4), n(4), n(5), n(5), n(5), n(5)], .25, 3), ([n(4), n(5), n(5), n(4), n(4)], .15, 3), (tup(5, 4, [n(4)] * 5), .1, 3),
    ([n(3, 2), n(5)], .2, 2), ([n(4), n(4), r(3)], .3, 2),
]
SIMPLE2 = [
    ([n(1)], 8, 0), ([n(2, 1), n(3)], 6, 0), ([n(3), n(2), n(3)], 2, 1), ([n(2, 1), n(4), n(4)], 1.5, 1),
    ([r(1)], .8, 0), ([n(3), n(2, 1)], .6, 1), (tup(3, 2, [n(2)] * 3), .4, 0), ([n(2, 2), n(4)], .3, 1),
    ([n(3), n(3), n(3), n(3)], 2, 1),
]
SIMPLE3 = [([n(1, 1)], 6, 0), ([n(1), n(2)], 3, 0), ([n(2), n(1)], 2, 0), ([r(1, 1)], .3, 0)]
SIMPLE4 = [([n(0)], 5, 0), ([n(1, 1), n(2)], 4, 0), ([n(1, 1), n(3), n(3)], 1, 1)]
COMP1 = [
    ([n(3)] * 3, 8, 1), ([n(2, 1)], 4, 0), ([n(2), n(3)], 5, 0), ([n(4)] * 6, 5, 3), ([n(3, 1), n(4), n(3)], 2.5, 1),
    ([n(3), n(4), n(4), n(4), n(4)], 1, 2), ([n(3), n(2)], .5, 0), ([r(2, 1)], .5, 0), ([n(2), r(3)], .7, 0),
    ([n(3), r(3), n(3)], .5, 1), ([r(3), n(3), n(3)], .8, 1), ([n(3), n(3), n(4), n(4)], 1, 2), ([n(4), n(4), n(3), n(3)], 1, 2),
    ([n(3), r(3), r(3)], .4, 0), ([r(2), n(3)], .4, 0),
]
TIMES = [('4/4', 4, 4, 10), ('C', 4, 4, 9), ('3/4', 3, 4, 9), ('2/4', 2, 4, 8), ('6/8', 6, 8, 6), ('C|', 2, 2, 4), ('3/8', 3, 8, 2.5),
         ('9/8', 9, 8, 1.5), ('12/8', 12, 8, 1.5), ('2/2', 2, 2, .7), ('3/2', 3, 2, .6), ('5/4', 5, 4, .4), ('6/4', 6, 4, .4)]
WORDS = ['cresc.', 'dim.', 'dolce', 'espress.', 'rit.', 'a tempo', 'poco rit.', 'semplice', 'marcato', 'cantabile', 'leggiero',
         'con forza', 'decresc.', 'restez', 'segue', 'simile', 'ritard.', 'tranquillo', 'grazioso', 'spiccato', 'pizz.', 'arco', 'sul G',
         'III', 'II', 'IIIª', 'ten.', 'legato', 'en serrant', 'M.', 'Sp.', 'Fr.', 'G.B.', 'al talone']
HEADS = ['Allegro', 'Andante', 'Moderato', 'Allegretto', 'Adagio', 'Allegro non troppo', 'Allegro moderato', 'Presto', 'Largo', 'Tempo di Menuetto']

def wchoice(rng, items, w): return rng.choices(items, weights=w)[0]

class Walk:
    """Ligne mélodique : enchaîne gammes, arpèges, notes répétées, bariolages et sauts."""
    def __init__(s, rng, lo, hi):
        s.r, s.lo, s.hi = rng, lo, hi
        s.d = rng.randint(lo + 2, min(hi - 2, lo + 14)); s.q = []
    def next(s):
        if not s.q: s.refill()
        s.d = max(s.lo, min(s.hi, s.q.pop(0)))
        return s.d
    def refill(s):
        r = s.r; k = r.random(); d = s.d; L = r.randint(3, 9)
        sg = 1 if (r.random() < .5 or d < s.lo + 3) and d < s.hi - 3 else -1
        if k < .38: s.q = [d + sg * (i + 1) for i in range(L)]
        elif k < .55: s.q = [d + sg * st for st in r.choice([[2, 4, 7, 4, 2], [2, 4, 2, 0], [3, 5, 7, 9], [2, 4, 7, 9, 11], [-2, 1, 3]])]
        elif k < .63: s.q = [d] * r.randint(2, 6)
        elif k < .73:
            b = d - r.randint(2, 9); s.q = [x for i in range(L) for x in (b, d + r.randint(-1, 2))]
        elif k < .83: s.q = [x for i in range(L // 2 + 1) for x in (d + sg * i, d + sg * (i + 2))]
        elif k < .9: s.q = [d + 1, d, d - 1, d]
        else: s.q = [d + r.randint(-9, 9) for _ in range(r.randint(1, 5))]

def make_piece(rng, nmeas):
    key = wchoice(rng, list(range(-6, 7)), [.7, 1, 1.6, 2.6, 4, 6, 6, 7, 7, 5, 3.5, 1.4, .8])
    tm = wchoice(rng, TIMES, [t[3] for t in TIMES])
    dens = rng.choice([0, 1, 1, 2, 2, 2, 3])
    rng_hi = wchoice(rng, [41, 44, 48, 52], [5, 3, 1.6, .6]); lo = wchoice(rng, [25, 29, 32], [6, 2, 1])
    st = dict(slur=rng.choice([0, .15, .35, .6]), stac=rng.choice([0, .03, .12, .4]), acc=rng.choice([.01, .04, .09, .18, .3]),
              chord=wchoice(rng, [0, .04, .2, .7], [6, 3, 1.3, .4]), finger=rng.choice([0, .05, .15, .35, .7]), bow=rng.choice([0, 0, .04, .15]),
              accent=rng.choice([0, 0, .05, .12]), ten=rng.choice([0, 0, 0, .06]), trill=rng.choice([0, 0, .02, .05]), grace=rng.choice([0, 0, .02, .06]),
              dyn=rng.choice([0, .15, .4]), word=rng.choice([0, .08, .25]), hair=rng.choice([0, .1, .3]), tie=rng.choice([0, .03, .1]),
              ferm=rng.choice([0, .01, .03]), rep=rng.choice([0, 0, .5, .8]), uniform=rng.random() < .35, tupnum=rng.choice([1, 1, .6, .2, .05]),
              etude=rng.random() < .3, kch=rng.choice([0, 0, .05, .12]), tch=rng.choice([0, 0, .05, .15]), mrest=rng.choice([0, 0, 0, .05]),
              courtesy=rng.choice([0, 0, .02]), trem=rng.choice([0, 0, 0, 0, .1, .9]), restez=rng.choice([0, 0, .1, .3]), cue=rng.choice([0, 0, 0, .04]),
              voices=rng.choice([0, 0, .2, .6, .95]), tutti=rng.choice([0, 0, .03, .08]), orn=rng.choice([0, 0, .03, .08]), flag=rng.choice([0, 0, .03]), rehearsal=rng.choice([0, 0, .05]), volta=rng.choice([0, 0, 0, .3]))
    walk = Walk(rng, lo, rng_hi)
    out = dict(style=st, measures=[]); cur = tm; slur_left = 0; tie_from = None
    motif = None; tutti_left = 0; small = rng.random() < .6
    def cells_for(tm):
        name, b, u, _ = tm
        if u == 8: return [('c', 1)] * (b // 3) if rng.random() < .97 else [('c', 1)] * (b // 3)
        beats = b * 4 // u; res = []
        while beats:
            m = 1 if dens >= 2 and rng.random() < .85 else wchoice(rng, [1, 2, 3, 4], [6, 2.6, .8 if beats == 3 else .15, .8])
            m = min(m, beats); res.append(('s', m)); beats -= m
        return res
    def pick(kind, m):
        tab = COMP1 if kind == 'c' else {1: SIMPLE1, 2: SIMPLE2, 3: SIMPLE3, 4: SIMPLE4}[m]
        return wchoice(rng, [c[0] for c in tab], [c[1] * (.18 ** abs(c[2] - dens) if m == 1 else 1) + .02 * c[1] for c in tab])
    for mi in range(nmeas):
        me = dict(events=[], bar='|', key=None, time=None)
        if mi == 0: me['key'] = key; me['time'] = cur
        elif rng.random() < st['kch']:
            key = max(-6, min(6, key + rng.choice([-4, -3, 3, 4, 1, -1]))); me['key'] = key; me['bar_before'] = '||'
        elif rng.random() < st['tch']:
            cur = wchoice(rng, TIMES, [t[3] for t in TIMES]); me['time'] = cur; motif = None
        if tutti_left > 0: tutti_left -= 1
        elif rng.random() < (st['tutti'] * (6 if mi == 0 else 1)): tutti_left = rng.choice([1, 1, 2, 3, 4, 6])
        if tutti_left > 0: me['tutti'] = 1 + small; slur_left = 0; tie_from = None
        if not tutti_left and mi and rng.random() < st['mrest']:
            me['events'] = [dict(k='mr', n=rng.choice([1, 1, 1, 2, 3, 4, 8, 12, 18]))]; out['measures'].append(me); slur_left = 0; tie_from = None; continue
        if motif is not None and (st['uniform'] or rng.random() < .35): seq = motif
        else:
            if st['etude'] and motif is None:
                c = pick('c', 1) if cur[2] == 8 else pick('s', 1)
                seq = [list(c) for _ in cells_for(cur)] if cur[2] == 8 else [list(c) for _ in range(cur[1] * 4 // cur[2])]
            else: seq = [list(pick(k, m)) for k, m in cells_for(cur)]
            motif = seq
        if not tutti_left and rng.random() < .012: seq = [[r(0)]]; me['events'] = [dict(k='mr', n=1)]; out['measures'].append(me); slur_left = 0; tie_from = None; continue
        for bi, cell in enumerate(seq):
            for ci, (k, lg, dots, tp) in enumerate(cell):
                e = dict(k=k, log=lg, dots=dots, tup=tp, beat=bi, art=[])
                if tp and tp[2] == 0: e['tupshow'] = rng.random() < st['tupnum']
                elif tp: e['tupshow'] = me['events'][-1].get('tupshow', True)
                if k == 'r':
                    slur_left = 0; tie_from = None; me['events'].append(e); continue
                if tie_from is not None and rng.random() < .97:
                    e['ps'] = [tuple(p) for p in tie_from]; tie_from = None
                else:
                    tie_from = None
                    d = walk.next(); ds = [d]
                    if rng.random() < st['chord']:
                        for _ in range(wchoice(rng, [1, 2, 3], [6, 1.5, .8])):
                            x = ds[-1] + wchoice(rng, [1, 2, 3, 4, 5, 6, 7], [.5, 3, 2, 1.5, 3, .7, 2])
                            if x <= rng_hi + 1: ds.append(x)
                    e['ps'] = []
                    for x in ds:
                        a = key_alter(key, x % 7)
                        if rng.random() < st['acc']:
                            a2 = a + rng.choice([-1, 1]); a = a2 if abs(a2) <= (2 if rng.random() < .12 else 1) else a
                        e['ps'].append((x, a))
                if rng.random() < st['courtesy']: e['cour'] = rng.choice(['!', '?'])
                long = lg <= 2
                if rng.random() < st['stac'] and not (long and rng.random() < .5): e['art'].append('stac')
                elif rng.random() < st['accent']: e['art'].append(rng.choice(['accent', 'accent', 'marcato']))
                elif rng.random() < st['ten']: e['art'].append('ten')
                if rng.random() < st['finger']: e['finger'] = rng.choice([0, 1, 1, 2, 2, 3, 3, 4, 4])
                if rng.random() < st['bow']: e['bow'] = rng.choice(['down', 'up'])
                if long and rng.random() < st['trill'] * 3: e['trill'] = True
                if rng.random() < st['ferm']: e['ferm'] = True
                if not tp and rng.random() < st['trem'] and lg in (1, 2, 3, 4): e['trem'] = rng.choice([1, 1, 1, 2, 3]) if lg <= 3 else 1
                if rng.random() < st['cue']: e['cue'] = e['ps'][-1][0] + rng.choice([-6, -4, -3, 3, 4, 5])
                if rng.random() < st['orn']: e['orn'] = rng.choice(['prall', 'mordent', 'turn', 'tracc', 'tracc'])
                if rng.random() < st['flag']: e['flag'] = True
                if rng.random() < st['grace']:
                    gd = e['ps'][-1][0] + rng.choice([-1, 1, 1, 2]); m_ = rng.choice([1, 1, 1, 2, 3])
                    e['grace'] = [(gd - j if j else gd, key_alter(key, (gd - j) % 7)) for j in range(m_)]; e['gslash'] = m_ == 1 and rng.random() < .6
                if rng.random() < st['dyn'] * .25: e['dyn'] = rng.choice(['p', 'f', 'mf', 'pp', 'ff', 'mp', 'sf', 'fz', 'fp'])
                if rng.random() < st['word'] * .2: e['word'] = rng.choice(WORDS); e['wup'] = rng.random() < .3
                # liaisons
                if slur_left > 0:
                    slur_left -= 1
                    if slur_left == 0: e['se'] = True
                elif rng.random() < st['slur']:
                    slur_left = rng.choice([1, 1, 2, 3, 3, 5, 7, 7, 11, 15]); e['ss'] = True
                me['events'].append(e)
                if rng.random() < st['tie'] and lg <= 4:
                    e['tie'] = True; tie_from = e['ps']
        if rng.random() < st['hair'] and len(me['events']) > 2:
            a = rng.randrange(0, len(me['events']) - 1); b = rng.randrange(a + 1, len(me['events']))
            me['hair'] = (a, b, rng.choice('<>'))
        if rng.random() < st['restez'] and len(me['events']) > 3:
            a = rng.randrange(0, len(me['events']) - 2); me['restez'] = (a, rng.randrange(a + 1, len(me['events'])), rng.random() < .8, rng.choice(['', '', '1', '2', '3', 'III']))
        if rng.random() < st['rehearsal']: me['mark'] = True
        if me.get('tutti'):
            for e in me['events']:
                e['tutti'] = True
                for q in ('ss', 'se', 'tie', 'cue', 'finger', 'bow', 'trem'): e.pop(q, None)
            slur_left = 0; tie_from = None; me.pop('restez', None)
            ns = [i for i, e in enumerate(me['events']) if e['k'] == 'n']
            if len(ns) > 2 and rng.random() < .5:
                i = rng.randrange(0, len(ns) - 1); j = rng.randrange(i + 1, len(ns))
                if ns[j] - ns[i] == j - i: me['events'][ns[i]]['ss'] = True; me['events'][ns[j]]['se'] = True
        # deuxième voix, plus grave, en valeurs longues : seule la mélodie est à lire
        elif rng.random() < st['voices'] and cur[2] in (4, 8) and all(e['k'] == 'n' and len(e['ps']) == 1 for e in me['events']):
            low = max(25, min(e['ps'][0][0] for e in me['events']) - rng.choice([2, 3, 4, 5, 7])); n_ = cur[1]
            if low <= min(e['ps'][0][0] for e in me['events']) - 2:
                if cur[2] == 8: full = {6: [(1, 1)], 3: [(2, 1)], 9: [(1, 1), (2, 1)], 12: [(1, 1), (1, 1)]}.get(n_); part = [(2, 1), rng.choice([[(2, 1)], [(2, 0), (3, 0)]])]
                else: full = {4: [(0, 0)], 3: [(1, 1)], 2: [(1, 0)]}.get(n_); part = None
                r_ = rng.random(); beats = n_ // 3 if cur[2] == 8 else n_
                if full and r_ < .5: v = full
                elif cur[2] == 8: v = [x for i in range(beats) for x in rng.choice([[(2, 1)], [(2, 1)], [(2, 0), (3, 0)]])]
                elif n_ == 4 and r_ < .8: v = [(1, 0), (1, 0)]
                else: v = [(2, 0)] * n_
                stay = rng.random() < .6; me['low'] = [(low if stay else max(25, low + rng.choice([0, 0, 1, -1])), l_, d_) for l_, d_ in v]; me['lowtie'] = stay and rng.random() < .4
        if mi and mi % 8 == 7 and rng.random() < st['rep']: me['bar'] = rng.choice([':|.', '||', ':|.', ':..:'])
        out['measures'].append(me)
    # liaisons et tenues restées ouvertes
    last = None; op = None; seqev = [e for m in out['measures'] for e in m['events']]
    for i, e in enumerate(seqev):
        if e['k'] != 'n' or e.get('tutti'):
            if op is not None:
                if last is not None and last is not op: last['se'] = True
                else: op.pop('ss', None)
                op = None
            if last is not None: last.pop('tie', None)
            last = None if e.get('tutti') else last
            continue
        if last is not None and last.get('tie') and [tuple(p) for p in last['ps']] != [tuple(p) for p in e['ps']]: last.pop('tie')
        if e.get('se') and op is None: e.pop('se')
        if e.get('se'): op = None
        if e.get('ss'):
            if op is not None: e.pop('ss')
            else: op = e
        last = e
    if op is not None:
        if last is not op: last['se'] = True
        else: op.pop('ss', None)
    if last is not None: last.pop('tie', None)
    out['measures'][-1]['bar'] = rng.choice(['|.', '|.', '||', ':|.', '|'])
    # barres de reprise de début
    for i in range(1, nmeas):
        if out['measures'][i - 1]['bar'] in ('||',) and rng.random() < .3: out['measures'][i - 1]['bar'] = '.|:'
    return out

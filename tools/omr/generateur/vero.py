"""Même musique gravée par Verovio (Leipzig, Bravura, Gootville, Leland, Petaluma)."""
import re, xml.etree.ElementTree as ET
import verovio
from fractions import Fraction as F
from music import make_piece, HEADS, key_alter
ACC = {1: 's', -1: 'f', 0: 'n', 2: 'x', -2: 'ff'}
ACCN = {'s': '1/2', 'f': '-1/2', 'n': '0', 'x': '1', 'ff': '-1', 'ss': '1'}
_tk = None
def tk():
    global _tk
    if _tk is None: verovio.enableLog(verovio.LOG_OFF); _tk = verovio.toolkit()
    return _tk
def ksig(k): return '0' if k == 0 else '%d%s' % (abs(k), 's' if k > 0 else 'f')
def meter(t):
    nm, b, u, _ = t
    return 'meter.count="%d" meter.unit="%d"' % (b, u) + (' meter.sym="common"' if nm == 'C' else ' meter.sym="cut"' if nm == 'C|' else '')

def to_mei(piece, rng):
    info = {}; cnt = [0]
    def nid(x):
        cnt[0] += 1; i = 'z%d' % cnt[0]; info[i] = x; return i
    key = piece['measures'][0]['key']; tm = piece['measures'][0]['time']
    body = []; open_slur = None; open_tie = None; mats = {}; tail = []
    pend = ''  # changement d'armure ou de mesure
    ctrl_all = []
    for mi, me in enumerate(piece['measures']):
        if mi and (me['key'] is not None or me['time']):
            if me['key'] is not None: key = me['key']
            if me['time']: tm = me['time']
            body.append('<scoreDef %s%s/>' % ('key.sig="%s" ' % ksig(key) if me['key'] is not None else '', meter(tm) if me['time'] else ''))
        mats = {}; ctrl = []; lay = []; ids = []
        comp = tm[2] == 8
        ev = me['events']; groups = []
        for i, e in enumerate(ev):
            if groups and e['k'] != 'mr' and groups[-1][0].get('beat') == e.get('beat') and groups[-1][0]['k'] != 'mr': groups[-1].append(e)
            else: groups.append([e])
        def note_xml(d, a, extra, idx, mid, forced=None):
            o = d // 7; nm = 'cdefgab'[d % 7]; base = mats.get(d, key_alter(key, d % 7)); s = ''
            if forced: s = ' accid="%s"' % ACC[a]
            elif a != base: s = ' accid="%s"' % ACC[a]
            elif a: s = ' accid.ges="%s"' % ACC[a]
            mats[d] = a
            return '<note xml:id="%s" pname="%s" oct="%d"%s%s' % (idx, nm, o, s, extra)
        for g in groups:
            beamable = [e for e in g if e['k'] in 'nr']
            wantbeam = sum(1 for e in g if e['k'] == 'n' and e['log'] >= 3) > 1 and all(e['log'] >= 3 for e in beamable)
            xs = []; tup = g[0].get('tup')
            if wantbeam: xs.append('<beam>')
            tupopen = False
            for e in g:
                t = e.get('tup')
                if t and t[2] == 0:
                    vis = 'true' if e.get('tupshow') else 'false'
                    xs.append('<tuplet num="%d" numbase="%d" num.visible="%s" bracket.visible="%s">' % (t[0], t[1], vis, 'false' if vis == 'false' or wantbeam else rng.choice(['true', 'false'])))
                if e['k'] == 'mr':
                    i = nid(e); xs.append('<multiRest xml:id="%s" num="%d"/>' % (i, e['n']) if e['n'] > 1 else '<mRest xml:id="%s"/>' % i); ids.append(i); continue
                dd = 'dur="%d"%s%s' % (2 ** e['log'], ' dots="%d"' % e['dots'] if e['dots'] else '', ' stem.mod="%dslash"' % e['trem'] if e.get('trem') else '')
                if e['k'] == 'r':
                    i = nid(e); xs.append('<rest xml:id="%s" %s/>' % (i, dd)); ids.append(i)
                else:
                    if e.get('grace'):
                        gl = {1: 8, 2: 16, 3: 16}[len(e['grace'])]
                        if len(e['grace']) > 1: xs.append('<beam>')
                        for d, a in e['grace']:
                            xs.append(note_xml(d, a, ' dur="%d" grace="%s"%s' % (gl, 'unacc' if e.get('gslash') else 'acc', ' stem.mod="1slash"' if e.get('gslash') else ''), nid(('grace',)), None) + '/>')
                        if len(e['grace']) > 1: xs.append('</beam>')
                    i = nid(e); ids.append(i)
                    tied = e.get('_tied')
                    art = ' artic="%s"' % ' '.join({'stac': 'stacc', 'accent': 'acc', 'marcato': 'marc', 'ten': 'ten'}[a] for a in e['art']) if e['art'] else ''
                    if len(e['ps']) == 1:
                        d, a = e['ps'][0]
                        if tied: mats[d] = a if d in mats or a == key_alter(key, d % 7) else mats.get(d, a)
                        xs.append(note_xml(d, a, ' %s%s' % (dd, art), i, None, e.get('cour') and not tied) + '/>'); e['_nids'] = [i]
                    else:
                        xs.append('<chord xml:id="%s" %s%s>' % (i, dd, art)); e['_nids'] = []
                        for d, a in e['ps']:
                            j = nid(('chordnote', e)); xs.append(note_xml(d, a, '', j, None) + '/>'); e['_nids'].append(j)
                        xs.append('</chord>')
                    if tied is not None and tied: 
                        for a_, b_ in zip(tied, e['_nids']): ctrl.append('<tie startid="#%s" endid="#%s"/>' % (a_, b_))
                    if e.get('se') and open_slur: ctrl_all.append((open_slur[0], '<slur startid="#%s" endid="#%s"/>' % (open_slur[1], i))); open_slur = None
                    if e.get('ss'): open_slur = (mi, i)
                    if 'finger' in e: ctrl.append('<fing startid="#%s" place="%s">%d</fing>' % (e['_nids'][-1], rng.choice(['above', 'above', 'above', 'below']), e['finger']))
                    if e.get('bow'): ctrl.append('<ARTBOW %s %s/>' % (i, e['bow']))
                    if e.get('trill'): ctrl.append('<trill startid="#%s"/>' % i)
                    if e.get('orn') in ('prall', 'mordent'): ctrl.append('<mordent startid="#%s"/>' % i)
                    if e.get('orn') == 'turn': ctrl.append('<turn startid="#%s"/>' % i)
                    if e.get('ferm'): ctrl.append('<fermata startid="#%s"/>' % i)
                    if e.get('dyn'): ctrl.append('<dynam startid="#%s">%s</dynam>' % (i, e['dyn']))
                    if e.get('word'): ctrl.append('<dir startid="#%s" place="%s">%s</dir>' % (i, 'above' if e.get('wup') else 'below', e['word']))
                if t and t[2] == t[3] - 1: xs.append('</tuplet>')
            if wantbeam: xs.append('</beam>')
            lay.append(''.join(xs))
            for e in g:
                e['_done'] = 1
        for i, e in enumerate(ev):
            if e.get('tie') and i + 1 < len(ev): ev[i + 1]['_tied'] = None
        if me.get('hair') and max(me['hair'][:2]) < len(ids) and ev[0]['k'] != 'mr':
            a, b, h = me['hair']; ctrl.append('<hairpin form="%s" startid="#%s" endid="#%s"/>' % ('cres' if h == '<' else 'dim', ids[a], ids[b]))
        s = ''.join(lay)
        # coups d'archet : articulations de la note
        for c in [c for c in ctrl if c.startswith('<ARTBOW')]:
            _, i, w = c[:-2].split(' ')
            def add(m):
                tag = m.group(0); v = 'dnbow' if w == 'down' else 'upbow'
                return tag.replace('artic="', 'artic="%s ' % v) if 'artic="' in tag else tag + ' artic="%s"' % v
            s = re.sub(r'<(?:note|chord) xml:id="%s"[^/>]*' % i, add, s)
        ctrl = [c for c in ctrl if not c.startswith('<ARTBOW')]
        bar = {'|.': 'end', '||': 'dbl', ':|.': 'rptend', '|': None, ':..:': 'rptboth', '.|:': 'rptstart'}[me['bar']]
        if mi + 1 < len(piece['measures']) and piece['measures'][mi + 1].get('bar_before'): bar = bar or 'dbl'
        body.append(['<measure n="%d"%s><staff n="1"><layer n="1">%s</layer></staff>%s' % (mi + 1, ' right="%s"' % bar if bar else '', s, ''.join(ctrl)), mi]); me['_bar'] = bar
    out = ''
    for b in body:
        if isinstance(b, str): out += b
        else: out += b[0] + ''.join(x for m, x in ctrl_all if m == b[1]) + '</measure>'
    m0 = piece['measures'][0]
    mei = '<?xml version="1.0" encoding="UTF-8"?><mei xmlns="http://www.music-encoding.org/ns/mei" meiversion="5.0"><music><body><mdiv><score><scoreDef key.sig="%s" %s><staffGrp><staffDef n="1" lines="5" clef.shape="G" clef.line="2"/></staffGrp></scoreDef><section>%s</section></score></mdiv></body></music></mei>' % (ksig(m0['key']), meter(m0['time']), out)
    return mei, info

def link_ties(piece):
    prev = None
    for m in piece['measures']:
        for e in m['events']:
            if prev is not None and prev.get('tie') and e['k'] == 'n': e['_tieprev'] = prev
            prev = e

NSV = '{http://www.w3.org/2000/svg}'
def render(rng, nm):
    piece = make_piece(rng, nm)
    for me in piece["measures"]:
        me.pop("tutti", None); me.pop("low", None)
        for e in me["events"]: e.pop("tutti", None)
    # les notes tenues : l'altération n'est pas réécrite
    prev = None
    for m in piece['measures']:
        for e in m['events']:
            e['_tied'] = None; prev = e
    # les liaisons de tenue sont posées après coup, avec les identifiants connus
    mei, info = to_mei(piece, rng)
    ties = []; prev = None; mi = 0
    for m in piece['measures']:
        for e in m['events']:
            if prev is not None and prev.get('tie') and e['k'] == 'n':
                for a, b in zip(prev['_nids'], e['_nids']): ties.append((prev['_m'], '<tie startid="#%s" endid="#%s"/>' % (a, b)))
            e['_m'] = mi; prev = e
        mi += 1
    if ties:
        parts = mei.split('</measure>')
        for m_, x in ties: parts[m_] += x
        mei = '</measure>'.join(parts)
    t = tk(); scale = 100
    pw = rng.choice([1700, 1900, 2100, 2300, 2700]); 
    t.setOptions(dict(font=rng.choice(['Leipzig', 'Leipzig', 'Bravura', 'Gootville', 'Leland', 'Leland', 'Petaluma']), pageWidth=pw, pageHeight=int(pw * rng.uniform(1.25, 1.42)), scale=scale, header='none', footer='none', breaks='auto',
        spacingLinear=rng.uniform(.14, .3), spacingNonLinear=rng.uniform(.5, .65), staffLineWidth=rng.uniform(.1, .25), stemWidth=rng.uniform(.12, .35), barLineWidth=rng.uniform(.18, .5), beamMaxSlope=rng.choice([5, 10, 20]),
        spacingSystem=rng.randint(3, 10), pageMarginLeft=rng.randint(30, 120), pageMarginRight=rng.randint(30, 120), pageMarginTop=rng.randint(30, 120), slurMidpointThickness=rng.uniform(.4, 1.1), slurEndpointThickness=rng.uniform(.1, .3),
        justifyVertically=rng.random() < .4, minLastJustification=.4, dynamDist=rng.uniform(.5, 1.5), multiRestStyle=rng.choice(['auto', 'default', 'block', 'symbols']), fingeringScale=rng.uniform(.6, .9), mnumInterval=rng.choice([0, 1, 5]), graceFactor=rng.uniform(.65, .8), tupletNumHead=rng.random() < .3))
    if not t.loadData(mei): return []
    res = []
    for p in range(1, t.getPageCount() + 1):
        svg = t.renderToSVG(p); pg = parse(svg, info)
        if pg: res.append((svg, pg))
    return res

def parse(svg, info):
    root = ET.fromstring(re.sub(r'xmlns:xlink="[^"]*"', 'xmlns:xlink="http://www.w3.org/1999/xlink"', svg))
    inner = next((g for g in root.iter(NSV + 'svg') if g.get('class') == 'definition-scale'), root)
    vb = [float(x) for x in inner.get('viewBox').split()]
    pm = next(g for g in inner.iter(NSV + 'g') if g.get('class') == 'page-margin')
    ox, oy = [float(x) for x in re.findall(r'[-\d.]+', pm.get('transform'))]
    widths = {}
    XL = '{http://www.w3.org/1999/xlink}href'
    def uses(g):
        r = []
        for u in g.iter(NSV + 'use'):
            tr = u.get('transform') or ''; m = re.search(r'translate\(([-\d.]+),\s*([-\d.]+)\)', tr); sc = re.search(r'scale\(([-\d.]+)', tr)
            x, y = (float(m[1]), float(m[2])) if m else (float(u.get('x')), float(u.get('y')))
            r.append((x + ox, y + oy, (u.get(XL) or '')[1:5], float(sc[1]) if sc else .72))
        return r
    def lines(g):
        r = []
        for p in g.iter(NSV + 'path'):
            v = [float(x) for x in re.findall(r'-?[\d.]+', p.get('d') or '')]
            if len(v) >= 4: r.append((v[0] + ox, v[1] + oy, v[2] + ox, v[3] + oy))
        return r
    staves = []
    for sysm in (g for g in inner.iter(NSV + 'g') if g.get('class') == 'system'):
        lin = {}; its = []; mids = None
        for g in sysm.iter(NSV + 'g'):
            c = (g.get('class') or '').split(' ')[0]; i = g.get('id')
            if c == 'staff':
                for ch in g:
                    if ch.tag == NSV + 'path':
                        v = [float(x) for x in re.findall(r'-?[\d.]+', ch.get('d'))]
                        lin.setdefault(v[1] + oy, []).extend([v[0] + ox, v[2] + ox])
            elif c in ('note',):
                u = [h for k in g if (k.get('class') or '').startswith('notehead') for h in uses(k)]
                if u: its.append(('head', u[0], info.get(i)))
                for k in g:
                    if (k.get('class') or '').startswith('accid'):
                        w = [q for q in uses(k)]; w = [q for q in w if q[2] in ('E260', 'E261', 'E262', 'E263', 'E264')]
                        if w: its.append(('acc', w[0], {'E260': '-1/2', 'E261': '0', 'E262': '1/2', 'E263': '1', 'E264': '-1'}[w[0][2]]))
            elif c == 'rest': 
                u = uses(g)
                if u: its.append(('rest', u[0], info.get(i)))
            elif c in ('mRest', 'multiRest'):
                u = uses(g); xs = [q[0] for q in u]
                for v in g.iter(NSV + 'rect'): xs += [float(v.get('x')) + ox, float(v.get('x')) + float(v.get('width')) + ox]
                for v in g.iter(NSV + 'polygon'): xs += [float(q.split(',')[0]) + ox for q in v.get('points').split()]
                if xs: its.append(('mrest', (min(xs), 0, '', .72, max(xs)), info.get(i)))
            elif c == 'clef':
                u = uses(g)
                if u: its.append(('clef', u[0], None))
            elif c == 'keySig':
                u = uses(g)
                if u: its.append(('key', u[0] + (max(q[0] for q in u),), sum({'E262': 1, 'E260': -1}.get(q[2], 0) for q in u)))
            elif c == 'meterSig':
                u = uses(g)
                if u:
                    codes = [q[2] for q in u]; nm = {'E08A': 'C', 'E08B': 'C|'}.get(codes[0])
                    if not nm:
                        ys = sorted(set(round(q[1]) for q in u)); top = ''.join(str(int(q[2], 16) - 0xE080) for q in u if round(q[1]) == ys[0]); bot = ''.join(str(int(q[2], 16) - 0xE080) for q in u if round(q[1]) == ys[-1]); nm = top + '/' + bot
                    its.append(('time', u[0] + (max(q[0] for q in u),), nm))
            elif c == 'barLine':
                xs = [q[0] for q in lines(g)] + [q[0] for q in uses(g)]
                for v in g.iter(NSV + 'rect'): xs += [float(v.get('x')) + ox, float(v.get('x')) + float(v.get('width')) + ox]
                for v in g.iter(NSV + 'ellipse'): xs.append(float(v.get('cx')) + ox)
                if xs:
                    st_ = [(float(re.findall(r'-?[\d.]+', q.get('d'))[0]), float(q.get('stroke-width') or 0)) for q in g.iter(NSV + 'path')]
                    thin = [a for a, w in st_ if w < 60]; thick = [a for a, w in st_ if w >= 60]; dots = [q[0] - ox for q in uses(g)]
                    if dots and thick:
                        L = any(d < min(a for a, _ in st_) for d in dots); R = any(d > max(a for a, _ in st_) for d in dots)
                        b = ':..:' if L and R else ':|.' if L else '.|:'
                    else: b = '|.' if thick else '||' if len(thin) > 1 else '|'
                    its.append(('bar', (min(xs), 0, '', .72, max(xs)), b))
        if len(lin) != 5: continue
        ys = sorted(lin); mid = ys[2]; sp = (ys[4] - ys[0]) / 4
        st = dict(mid=mid, sp=sp, x0=min(min(v) for v in lin.values()), x1=max(max(v) for v in lin.values()), items=[])
        for k, q, inf in its:
            it = dict(kind=k, x0=q[0], x1=q[0])
            if k == 'head':
                it['p'] = round((mid - q[1]) / sp * 2); lg = {'E0A2': 0, 'E0A3': 1}.get(q[2], 2); w = {0: 1.69, 1: 1.18, 2: 1.18}[lg] * sp * q[3] / .72; it['pr'] = [str(it['p']), str(lg)]; it['x'] = q[0] + w / 2; it['w'] = w
                e = inf
                if isinstance(e, tuple) and e[0] == 'chordnote': e = e[1]
                it['info'] = e; it['line'] = id(e)
            elif k == 'acc': it['p'] = round((mid - q[1]) / sp * 2); it['pr'] = [inf]; it['info'] = None; it['line'] = -1
            elif k == 'rest': it['info'] = inf; it['pr'] = [str(inf['log'])] if inf else ['2']
            elif k == 'mrest': it['info'] = inf; it['x1'] = q[4]; it['pr'] = []
            elif k == 'clef': it['pr'] = [{'E050': 'clefs.G', 'E062': 'clefs.F', 'E05C': 'clefs.C'}.get(q[2], 'clefs.G')]; it['info'] = None
            elif k == 'key': it['x1'] = q[4]; it['pr'] = []; it['info'] = ('key', inf)
            elif k == 'time': it['x1'] = q[4]; it['pr'] = []; it['info'] = ('time', inf)
            elif k == 'bar': it['x1'] = q[4]; it['pr'] = [inf]
            st['items'].append(it)
        st['items'].sort(key=lambda i: i.get('x', i['x0'])); staves.append(st)
    return dict(w=vb[2], h=vb[3], staves=staves)

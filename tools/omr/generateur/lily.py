"""Grave une musique abstraite avec LilyPond et relève la position de chaque symbole dans le SVG."""
import os, random, re, subprocess, sys, xml.etree.ElementTree as ET
from fractions import Fraction as F
from music import make_piece, HEADS, key_alter, dur
LILY = os.path.join(os.path.dirname(__file__), '..', 'lily', 'lilypond-2.24.4', 'bin', 'lilypond.exe')
NAMES = 'cdefgab'; ALT = {0: '', 1: 's', -1: 'f', 2: 'x', -2: 'ff'}
KEYMAJ = {-6: 'gf', -5: 'df', -4: 'af', -3: 'ef', -2: 'bf', -1: 'f', 0: 'c', 1: 'g', 2: 'd', 3: 'a', 4: 'e', 5: 'b', 6: 'fs'}
def pn(d, a):
    o = d // 7 - 3
    return NAMES[d % 7] + ALT[a] + ("'" * o if o >= 0 else ',' * -o)

HEAD = r'''\version "2.24.0"
\language "english"
#(define (loc grob) (let* ((ev (event-cause grob)) (o (and ev (ly:event-property ev 'origin #f)))) (if (ly:input-location? o) (cadr (ly:input-file-line-char-column o)) -1)))
#(define ((tag name . props) grob)
  (list (cons 'class (string-append "L_" name " " (format #f "~a" (loc grob)) (apply string-append (map (lambda (p) (format #f " ~a" (ly:grob-property grob p))) props))))))
tags = {
 \override Staff.StaffSymbol.output-attributes = #(tag "staff")
 \override Staff.NoteHead.output-attributes = #(tag "head" 'staff-position 'duration-log 'style)
 \override Staff.Accidental.output-attributes = #(tag "acc" 'alteration)
 \override Staff.AccidentalCautionary.output-attributes = #(tag "acc" 'alteration)
 \override Staff.Rest.output-attributes = #(tag "rest" 'duration-log)
 \override Staff.MultiMeasureRest.output-attributes = #(tag "mrest")
 \override Staff.BarLine.output-attributes = #(tag "bar" 'glyph-name)
 \override Staff.Clef.output-attributes = #(tag "clef" 'glyph-name)
 \override Staff.KeySignature.output-attributes = #(tag "key" 'alteration-alist)
 \override Staff.KeyCancellation.output-attributes = #(tag "keyc")
 \override Staff.TimeSignature.output-attributes = #(tag "time")
}
'''
class Doc:
    def __init__(s): s.lines = HEAD.rstrip('\n').split('\n'); s.map = {}
    def add(s, t, info=None):
        s.lines.append(t)
        if info is not None: s.map[len(s.lines)] = info

def emit_events(doc, piece, rng):
    st = piece['style']
    for me in piece['measures']:
        if me.get('bar_before'): doc.add('\\bar "%s"' % me['bar_before'])
        if me['key'] is not None: doc.add('\\key %s \\major' % KEYMAJ[me['key']], ('key', me['key']))
        if me['time']:
            nm, b, u, _ = me['time']
            doc.add('\\once \\numericTimeSignature' if False else ('\\numericTimeSignature' if nm in ('4/4', '2/2') else '\\defaultTimeSignature'))
            doc.add('\\time %d/%d' % (b, u), ('time', nm)); ln = F(b, u)
        hair = me.get('hair'); rz = me.get('restez'); low = me.get('low')
        if me.get('mark'): doc.add('\\mark \\default')
        if low: doc.add('<< {')
        if me.get('tutti'): doc.add('<< { \\oneVoice ' + (rng.choice(['\\teeny', '\\tiny', '\\small']) if me['tutti'] == 2 else ''))
        for i, e in enumerate(me['events']):
            t = e.get('tup')
            if t and t[2] == 0:
                if not e.get('tupshow'): doc.add('\\once \\omit TupletNumber \\once \\omit TupletBracket')
                doc.add('\\tuplet %d/%d {' % (t[0], t[1]))
            d = ('' if e['k'] == 'mr' else str(2 ** e['log']) + '.' * e['dots'])
            if e['k'] == 'mr': doc.add('R1*%d/%d*%d' % (ln.numerator, ln.denominator, e['n']), e)
            elif e['k'] == 'r': doc.add('r' + d, e)
            else:
                if e.get('grace'):
                    g = e['grace']; gl = {1: '8', 2: '16', 3: '16'}[len(g)]
                    cmd = '\\slashedGrace' if e.get('gslash') else '\\grace'
                    if rng.random() < .3 and len(g) == 1: cmd = '\\acciaccatura' if e.get('gslash') else '\\appoggiatura'
                    if e.get('ss') or e.get('se'): cmd = '\\grace' if cmd in ('\\acciaccatura', '\\appoggiatura') else cmd
                    doc.add('%s {' % cmd)
                    for dd, a in g: doc.add(pn(dd, a) + gl, ('grace',))
                    doc.add('}')
                s = [pn(x, a) + (e.get('cour') or '') for x, a in e['ps']]
                if e.get('cue'):
                    s.append("\\tweak style #'%s \\tweak font-size #%d %s" % (rng.choice(['harmonic-black', 'harmonic', 'default']), rng.choice([-5, -4, -6]), pn(e['cue'], 0))); e['cuepos'] = e['cue'] - 34
                body = (s[0] if len(s) == 1 and not e.get('cue') else '<' + ' '.join(s) + '>') + d
                if e.get('trem'): body += ':%d' % (2 ** (max(e['log'], 2) + e['trem']))
                if e.get('orn') == 'tracc': body += '^\\markup { \\teeny %s }' % rng.choice(['\\sharp', '\\natural', '\\flat']) + ('\\trill' if not e.get('trill') else '')
                elif e.get('orn'): body += '\\' + e['orn']
                if e.get('flag'): body += '\\flageolet'
                if rz and rz[1] == i: body += '\\stopTextSpan'
                if rz and rz[0] == i:
                    doc.add("\\once \\override TextSpanner.style = #'%s \\once \\override TextSpanner.bound-details.left.text = \\markup { \\bold \\small \"%s\" }" % ('line' if rz[2] else 'dashed-line', rz[3])); body += '\\startTextSpan'
                for a in e['art']: body += {'stac': '-.', 'accent': '->', 'marcato': '-^', 'ten': '--'}[a]
                if 'finger' in e: body += rng.choice(['-', '-', '^', '_']) + str(e['finger'])
                if e.get('bow'): body += '\\' + e['bow'] + 'bow'
                if e.get('trill'): body += '\\trill'
                if e.get('ferm'): body += '\\fermata'
                if e.get('dyn'): body += '\\' + e['dyn']
                if e.get('word'): body += ('^' if e.get('wup') else '_') + '\\markup { \\%s "%s" }' % (rng.choice(['italic', 'italic', 'small \\italic', 'bold', 'small']), e['word'])
                if e.get('tie'): body += '~'
                if e.get('se'): body += ')'
                if e.get('ss'): body += '('
                if hair and hair[1] == i: body += '\\!'
                if hair and hair[0] == i: body += '\\' + hair[2]
                doc.add(body, e); hair_ok = True
            if e['k'] != 'n' and hair and i in hair[:2]:
                doc.lines[-1] += ('\\!' if hair[1] == i else '\\' + hair[2])
            if t and t[2] == t[3] - 1: doc.add('}')
        if low:
            doc.add('} \\\\ {')
            for q, (x, l_, d_) in enumerate(low): doc.add(pn(x, 0) + str(2 ** l_) + '.' * d_ + ('~' if me.get('lowtie') and q < len(low) - 1 else ''), ('voix2',))
            doc.add('} >>')
        if me.get('tutti'):
            doc.add('} \\\\ { \\normalsize \\override MultiMeasureRest.staff-position = #%d' % (rng.choice([-7, -6, -5, -8]) if rng.random() < .6 else rng.choice([4, 5, 6, 3])))
            doc.add('R1*%d/%d' % (ln.numerator, ln.denominator), dict(k='mr', n=1)); doc.add('} >>')
        if me['bar'] != '|': doc.add('\\bar "%s"' % me['bar'])
        else: doc.add('|')

def style(rng):
    o = []
    # au niveau de la portée : une deuxième voix garde ainsi le même dessin
    A = lambda t: o.append(re.sub(r'\\override (?!Staff\.|Score\.)', r'\\override Staff.', t))
    A('\\override Staff.StaffSymbol.thickness = #%.2f' % rng.choice([.6, .8, 1, 1, 1.2, 1.5, 1.9]))
    A('\\override Stem.thickness = #%.2f' % rng.uniform(.7, 2.2))
    A('\\override Beam.beam-thickness = #%.2f' % rng.uniform(.42, .68))
    if rng.random() < .4: A('\\override Beam.length-fraction = #%.2f' % rng.uniform(.95, 1.25))
    if rng.random() < .3: A('\\override Beam.damping = #%d' % rng.choice([2, 4, 100]))
    A('\\override Slur.thickness = #%.2f' % rng.uniform(.8, 2.6)); A('\\override Tie.thickness = #%.2f' % rng.uniform(.8, 2.4))
    if rng.random() < .45: A("\\override Rest.style = #'classical")
    if rng.random() < .25: A("\\override Rest.style = #'z")
    if rng.random() < .5: A('\\override TupletBracket.tuplet-slur = ##t')
    if rng.random() < .3: A('\\override TupletBracket.bracket-visibility = ##%s' % rng.choice('tf'))
    if rng.random() < .3: A('\\override Fingering.font-size = #%d' % rng.choice([-7, -4, -3, -2]))
    if rng.random() < .25: A('\\override Staff.BarLine.hair-thickness = #%.2f' % rng.uniform(1, 3))
    if rng.random() < .3: A('\\override Stem.length-fraction = #%.2f' % rng.uniform(.85, 1.15))
    if rng.random() < .25: A('\\set Staff.fingeringOrientations = #\'(%s)' % rng.choice(['left', 'up', 'down', 'right']))
    if rng.random() < .2: A('\\dynamicUp')
    if rng.random() < .1: A('\\slurDown')
    if rng.random() < .1: A('\\slurUp')
    if rng.random() < .5: A('\\override StemTremolo.beam-thickness = #%.2f \\override StemTremolo.slope = #%.2f \\override StemTremolo.beam-width = #%.2f' % (rng.uniform(.35, .6), rng.uniform(0, .4), rng.uniform(1, 1.7)))
    if rng.random() < .15: A('\\stemUp')
    if rng.random() < .15: A('\\override Beam.auto-knee-gap = #1')
    if rng.random() < .3: A('\\set beamExceptions = #\'()')
    return o

def make_book(doc, rng, name, size='full'):
    ss = rng.choice([14, 15, 16, 17, 18, 18, 20, 20, 22])
    nm = rng.randint(24, 80) if size == 'full' else rng.randint(4, 14)
    piece = make_piece(rng, nm)
    nev = sum(len(m['events']) for m in piece['measures']) + nm; sysc = max(2, -(-nev // rng.randint(16, 62))) if rng.random() < .75 else 0
    piano = size == 'full' and rng.random() < .12
    doc.add('\\bookOutputName "%s"' % name); doc.add('\\book {')
    doc.add('\\paper { #(set-paper-size "%s") indent = %s\\mm tagline = ##f print-page-number = ##%s %s left-margin = %d\\mm right-margin = %d\\mm ragged-last = ##%s ragged-right = ##f ragged-bottom = ##%s system-system-spacing.basic-distance = #%.1f system-system-spacing.minimum-distance = #%.1f system-system-spacing.padding = #%.1f }' % (
        rng.choice(['a4', 'letter', 'a4', '9x12' if False else 'a4']), rng.choice(['0', '0', '8', '15']), rng.choice('tf'), 'system-count = #%d' % sysc if sysc and not piano else '', rng.randint(6, 18), rng.randint(6, 18), rng.choice('tf'), rng.choice('tf'),
        rng.uniform(8, 15), rng.uniform(6.5, 9), rng.uniform(.2, 2)))
    if rng.random() < .5: doc.add('\\header { title = "%s" composer = "%s" }' % (rng.choice(['Concerto.', 'ETUDE', 'Studies', 'Sonate', 'Violino.', 'N° 3.']), rng.choice(['J. B. A.', 'H. K.', 'Op. 45', 'R. K.'])))
    doc.add('#(set-global-staff-size %d)' % ss if False else '')
    doc.add('\\score { ' + ('<<' if piano else ''))
    doc.add('\\new Staff %s {' % ('\\with { \\magnifyStaff #%.2f }' % rng.choice([.7, .8]) if piano and rng.random() < .7 else ''))
    doc.add('\\tags \\compressMMRests {')
    for l in style(rng): doc.add(l)
    if rng.random() < .6: doc.add('\\tempo "%s"' % rng.choice(HEADS))
    if rng.random() < .25: doc.add('\\set Score.barNumberVisibility = #all-bar-numbers-visible')
    if rng.random() < .4: doc.add('\\omit Score.BarNumber')
    doc.add('\\clef treble')
    emit_events(doc, piece, rng)
    doc.add('} }')
    if piano:
        doc.add('\\new PianoStaff <<')
        for clef, (lo, hi) in (('treble', (28, 42)), ('bass', (16, 30))):
            doc.add('\\new Staff { \\tags \\compressMMRests { \\clef %s' % clef)
            ln = None; key = 0
            for me in piece['measures']:
                if me['key'] is not None: key = me['key']; doc.add('\\key %s \\major' % KEYMAJ[key], ('key', key))
                if me['time']:
                    doc.add('\\numericTimeSignature' if me['time'][0] in ('4/4', '2/2') else '\\defaultTimeSignature')
                    doc.add('\\time %d/%d' % me['time'][1:3], ('time', me['time'][0])); ln = me['time']
                if me['events'][0]['k'] == 'mr': doc.add('R1*%d/%d*%d' % (ln[1], ln[2], me['events'][0]['n']), me['events'][0]); doc.add('|'); continue
                u = {2: 1, 4: 2, 8: 3}[ln[2]]; cnt = ln[1]
                mode = rng.random()
                for i in range(cnt):
                    if rng.random() < .15: e = dict(k='r', log=u, dots=0, tup=None, art=[]); doc.add('r%d' % 2 ** u, e); continue
                    b = rng.randint(lo, hi - 5); ds = sorted(set([b] + [b + rng.choice([2, 4, 5, 7]) for _ in range(rng.choice([0, 1, 2, 2]))]))
                    e = dict(k='n', log=u, dots=0, tup=None, art=[], ps=[(x, key_alter(key, x % 7)) for x in ds])
                    doc.add(('<' + ' '.join(pn(*p) for p in e['ps']) + '>') + str(2 ** u), e)
                doc.add('\\bar "%s"' % me['bar'] if me['bar'] != '|' else '|')
            doc.add('} }')
        doc.add('>>')
    sp = rng.choice([1.0, 1.0, .8, 1.3]); 
    doc.add('%s \\layout { #(layout-set-staff-size %d) \\context { \\Score \\override SpacingSpanner.spacing-increment = #%.2f \\override SpacingSpanner.shortest-duration-space = #%.2f %s } } }' % (
        '>>' if piano else '', ss, rng.uniform(.8, 1.4), rng.uniform(1.4, 2.3), '\\override SpacingSpanner.uniform-stretching = ##t' if rng.random() < .15 else ''))
    doc.add('}')
    return piece

NS = '{http://www.w3.org/2000/svg}'
TR = re.compile(r'translate\(([-\d.]+),\s*([-\d.]+)\)')
def parse_svg(path, linemap):
    root = ET.parse(path).getroot()
    vb = [float(x) for x in root.get('viewBox').split()]
    staves = []; items = []
    for g in root.iter(NS + 'g'):
        c = g.get('class') or ''
        if not c.startswith('L_'): continue
        parts = c[2:].split(' '); kind = parts[0]; line = int(parts[1]); info = linemap.get(line)
        pts = []
        for sub in g.iter(NS + 'g'):
            m = TR.match(sub.get('transform') or '')
            if not m: continue
            x, y = float(m[1]), float(m[2]); w = 0; sc = .004
            for ch in sub:
                if ch.tag == NS + 'rect': w = float(ch.get('width')); 
                if ch.tag == NS + 'line': w = float(ch.get('x2'))
                if ch.tag == NS + 'path':
                    mm = re.match(r'scale\(([\d.]+)', ch.get('transform') or '')
                    if mm: sc = float(mm[1])
            pts.append((x, y, w, sc))
        if not pts: continue
        if kind == 'staff':
            ys = sorted(p[1] for p in pts)
            if len(ys) == 5: staves.append(dict(mid=ys[2], sp=(ys[4] - ys[0]) / 4, x0=min(p[0] for p in pts), x1=max(p[0] + p[2] for p in pts), items=[]))
        else: items.append((kind, line, info, parts[2:], pts))
    for kind, line, info, pr, pts in items:
        x0 = min(p[0] for p in pts); x1 = max(p[0] + p[2] for p in pts); y = sum(p[1] for p in pts) / len(pts)
        it = dict(kind=kind, x0=x0, x1=x1, line=line, pr=pr)
        if kind == 'head':
            p = int(pr[0]); x, yy, _, sc = pts[0]
            stf = min(staves, key=lambda s: abs(yy + p * s['sp'] / 2 - s['mid']))
            if abs(yy + p * stf['sp'] / 2 - stf['mid']) > .3 * stf['sp']: continue
            it['p'] = p; lg = int(pr[1]); w = {0: 1.96, 1: 1.38}.get(lg, 1.31) * sc / .004; it['x'] = x + w / 2; it['w'] = w
        else:
            stf = min(staves, key=lambda s: abs(y - s['mid']))
            if kind == 'acc': it['p'] = round((stf['mid'] - y) / stf['sp'] * 2)
        if kind == 'key':
            j = ' '.join(pr); info = ('key', -j.count('-1/2') if '-1/2' in j else j.count('1/2'))
        it['info'] = info; stf['items'].append(it)
    for s in staves: s['items'].sort(key=lambda i: i.get('x', i['x0']))
    staves.sort(key=lambda s: s['mid'])
    return dict(w=vb[2], h=vb[3], staves=staves)

def run(lypath, cwd):
    return subprocess.run([LILY, '-dbackend=svg', '-dno-point-and-click', '-s', '-o', cwd, lypath], capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=600)

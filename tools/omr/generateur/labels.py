"""Étiquettes d'une portée, en interlignes depuis le bord gauche du découpage."""
MARGIN_X = 2.0     # interlignes gardés à gauche et à droite
UP, DOWN = 11.0, 9.0  # interlignes gardés au-dessus / au-dessous de la ligne du milieu, avec marge pour les déformations
ALT = {'1/2': 1, '-1/2': 2, '0': 3, '1': 4, '-1': 5}
def staff_labels(s):
    sp = s['sp']; X = lambda x: round((x - s['x0']) / sp + MARGIN_X, 3)
    ev = {}; heads = []; accs = []; out = []
    keyc = None
    its = s['items']; keys = [i for i in its if i['kind'] == 'key']
    for i in its:
        k = i['kind']; info = i.get('info')
        if k == 'head':
            g = isinstance(info, tuple) and info[0] == 'grace' or (isinstance(info, dict) and info.get('tutti')) or (isinstance(info, dict) and info.get('cuepos') == i['p'] and len(i['pr']) > 2 and all(i['p'] != x - 34 for x, _ in info['ps']))
            lg = int(i['pr'][1]); t = 3 if g else {0: 2, 1: 1}.get(lg, 0)
            heads.append([X(i['x']), i['p'], t, 0]); 
            if not g and isinstance(info, dict): ev.setdefault((i['line']), [info, []])[1].append(X(i['x']))
        elif k == 'acc': accs.append((X(i['x0']), i['p'], ALT.get(i['pr'][0], 0)))
        elif k == 'rest' and isinstance(info, dict) and info.get('tutti'): pass
        elif k == 'rest':
            l = info['log'] if isinstance(info, dict) else int(i['pr'][0]); out.append(dict(t='rest', x=X(i['x0']) + .55, log=l, dots=info['dots'] if isinstance(info, dict) else 0, tup=_tup(info)))
        elif k == 'mrest': out.append(dict(t='mrest', x=(X(i['x0']) + X(i['x1'])) / 2, n=info.get('n', 1) if isinstance(info, dict) else 1))
        elif k == 'bar':
            if i['pr'] and i['pr'][0]: out.append(dict(t='bar', x=(X(i['x0']) + X(i['x1'])) / 2, b=i['pr'][0]))
        elif k == 'clef': out.append(dict(t='clef', x=X(i['x0']) + 1.3, c=i['pr'][0]))
        elif k == 'key':
            v = info[1] if isinstance(info, tuple) and info[0] == 'key' else None
            if v is not None: out.append(dict(t='key', x=(X(i['x0']) + X(i['x1'])) / 2 + .5, k=v))
        elif k == 'keyc':
            if not any(abs(q['x0'] - i['x1']) < 4 * sp for q in keys): out.append(dict(t='key', x=(X(i['x0']) + X(i['x1'])) / 2 + .4, k=0))
        elif k == 'time':
            v = info[1] if isinstance(info, tuple) and info[0] == 'time' else None
            if v: out.append(dict(t='time', x=(X(i['x0']) + X(i['x1'])) / 2 + .8, m=v))
    for x, p, a in accs:
        c = [h for h in heads if h[1] == p and 0 < h[0] - x < 6]
        if c: min(c, key=lambda h: h[0])[3] = a
    for info, xs in ev.values():
        xs.sort(); x = xs[len(xs) // 2] if len(xs) != 2 else xs[0]
        d = dict(t='note', x=x, log=info['log'], dots=info['dots'], tup=_tup(info))
        a = info['art']
        for k, v in (('stac', 'stac' in a), ('acc', 'accent' in a or 'marcato' in a), ('ten', 'ten' in a), ('ss', info.get('ss')), ('se', info.get('se')), ('tie', info.get('tie')), ('trill', info.get('trill')), ('ferm', info.get('ferm'))):
            if v: d[k] = 1
        if info.get('trem'): d['trem'] = info['trem']
        if 'finger' in info: d['f'] = info['finger']
        if info.get('bow'): d['bow'] = info['bow']
        out.append(d)
    out.sort(key=lambda o: o['x'])
    return dict(heads=heads, ev=out)
def _tup(info):
    if not isinstance(info, dict) or not info.get('tup'): return 0
    n = info['tup'][0]
    return {3: 1, 6: 2}.get(n, 3)

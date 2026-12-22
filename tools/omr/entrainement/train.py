import sys, os, time, math, json, torch, torch.nn.functional as F
sys.path.insert(0, os.path.dirname(__file__))
from torch.utils.data import DataLoader
from data import Staves
from model import Net, split1
def ce(o, t, w=None): 
    if (t >= 0).sum() == 0: return (o.float() * 0).sum()
    return F.cross_entropy(o.float(), t, ignore_index=-1)
def fce(o, t, w, gamma=2., pos=1.):
    lp = F.log_softmax(o.float(), 1); l = -lp.gather(1, t.unsqueeze(1)).squeeze(1); p = torch.exp(-l)
    n = (t > 0).sum().clamp(min=1); return (l * (1 - p) ** gamma * w * (1 + (t > 0) * (pos - 1))).sum() / n
def losses(two, one, b):
    o = split1(one); L = {}
    L['hm'] = fce(two[:, :5], b['hm'], b['hw'], pos=2) * 2; L['ac'] = ce(two[:, 5:], b['ac'])
    L['ev'] = fce(o['ev'], b['ev'], b['ew'], pos=2) * 2
    for k, w in dict(log=1.5, dots=1, tup=.7, finger=.5, bow=.3, mr=.2, bar=.5, clef=.3, key=.7, time=.5).items(): L[k] = ce(o[k], b[k]) * w
    m = b['fl'] >= 0; L['fl'] = (F.binary_cross_entropy_with_logits(o['fl'].float(), b['fl'].clamp(min=0), reduction='none') * m).sum() / m.sum().clamp(min=1) * 2
    return L
@torch.no_grad()
def evaluate(net, dl, dev):
    net.eval(); c = dict(gt=0, det=0, ok=0, pit=0, dur=0, acc=0, evgt=0, evdet=0, evok=0, key=0, keyn=0, slur=0, slurn=0, fin=0)
    for b in dl:
        b = {k: v.to(dev) for k, v in b.items()}
        with torch.autocast('cuda', dtype=torch.float16): two, one = net(b['x'])
        o = split1(one.float()); hp = two[:, :5].float().softmax(1); s, t = hp[:, 1:].max(1); s = s
        mx = F.max_pool2d(s.unsqueeze(1), (1, 3), 1, (0, 1)).squeeze(1); det = (s > .5) & (s >= mx)
        gt = (b['hm'] > 0) & (b['hm'] < 4); ng = b['hm'] == 4
        d2 = det & (t < 3)
        near = F.max_pool2d(gt.float().unsqueeze(1), (1, 3), 1, (0, 1)).squeeze(1) > 0; dn = F.max_pool2d(d2.float().unsqueeze(1), (1, 3), 1, (0, 1)).squeeze(1) > 0
        c['gt'] += gt.sum().item(); c['det'] += d2.sum().item(); c['ok'] += (d2 & near).sum().item(); c['pit'] += (gt & dn).sum().item()
        a = b['ac'] >= 0; c['acc'] += ((two[:, 5:].argmax(1) == b['ac']) & a).sum().item(); c['accn'] = c.get('accn', 0) + a.sum().item()
        n = b['log'] >= 0; good = (o['log'].argmax(1) == b['log']) & (o['dots'].argmax(1) == b['dots']) & n; c['dur'] += good.sum().item(); c['evgt'] += n.sum().item()
        e = b['ev'] > 0; es, et = o['ev'].softmax(1)[:, 1:].max(1); em = F.max_pool1d(es.unsqueeze(1), 3, 1, 1).squeeze(1); ed = (es > .5) & (es >= em)
        en = F.max_pool1d(e.float().unsqueeze(1), 3, 1, 1).squeeze(1) > 0; c['evdet'] += ed.sum().item(); c['evok'] += (ed & en).sum().item(); c['evn'] = c.get('evn', 0) + e.sum().item()
        k = b['key'] >= 0; c['key'] += ((o['key'].argmax(1) == b['key']) & k).sum().item(); c['keyn'] += k.sum().item()
        m = b['fl'][:, 3:6] >= 0; c['slur'] += (((o['fl'][:, 3:6] > 0).float() == b['fl'][:, 3:6]) & m).all(1).logical_and(m[:, 0]).sum().item(); c['slurn'] += m[:, 0].sum().item()
        f = b['finger'] >= 0; c['fin'] += ((o['finger'].argmax(1) == b['finger']) & f).sum().item()
    net.train()
    return dict(prec=c['ok'] / max(1, c['det']), rap=c['pit'] / c['gt'], alter=c['acc'] / c['accn'], duree=c['dur'] / c['evgt'], evp=c['evok'] / max(1, c['evdet']), evr=c['evok'] / c['evn'], cle=c['key'] / max(1, c['keyn']), liaison=c['slur'] / c['slurn'], doigt=c['fin'] / c['slurn'])
def main():
    root, out, steps, bs = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]); init = sys.argv[5] if len(sys.argv) > 5 else None
    lr0 = float(sys.argv[6]) if len(sys.argv) > 6 else 1.5e-3
    dev = 'cuda'; torch.backends.cudnn.benchmark = True
    net = Net().to(dev); 
    if init: net.load_state_dict(torch.load(init, map_location=dev)['net'])
    ema = Net().to(dev); ema.load_state_dict(net.state_dict())
    opt = torch.optim.AdamW(net.parameters(), lr=lr0, weight_decay=.02); sc = torch.amp.GradScaler('cuda')
    vd = DataLoader(torch.utils.data.Subset(Staves(root, val=True), range(0, min(400, len(Staves(root, val=True))))), 8, num_workers=2, persistent_workers=True)
    it = 0; t0 = time.time(); run = {}
    while it < steps:
        ds = Staves(root); print('portées', len(ds), flush=True)
        for b in DataLoader(ds, bs, shuffle=True, num_workers=9, drop_last=True, pin_memory=True, prefetch_factor=4):
            lr = lr0 * min(1, (it + 1) / 500) * (.5 + .5 * math.cos(math.pi * it / steps)) + 1e-6
            for g in opt.param_groups: g['lr'] = lr
            b = {k: v.to(dev, non_blocking=True) for k, v in b.items()}
            with torch.autocast('cuda', dtype=torch.float16): two, one = net(b['x'])
            L = losses(two, one, b); l = sum(L.values()); opt.zero_grad(set_to_none=True); sc.scale(l).backward(); sc.unscale_(opt); torch.nn.utils.clip_grad_norm_(net.parameters(), 5.); sc.step(opt); sc.update()
            with torch.no_grad():
                m = min(.999, (it + 1) / (it + 50))
                for a, q in zip(ema.state_dict().values(), net.state_dict().values()):
                    if a.dtype.is_floating_point: a.lerp_(q, 1 - m)
                    else: a.copy_(q)
            for k, v in L.items(): run[k] = run.get(k, 0) * .98 + v.detach() * .02
            it += 1
            if it % 200 == 0: print(it, round(time.time() - t0), 'lr %.2e' % lr, ' '.join(f'{k}={float(v):.3f}' for k, v in run.items()), 'mem', round(torch.cuda.max_memory_allocated() / 1e9, 1), flush=True)
            if it % 1500 == 0 or it == steps:
                print('  val', {k: round(v, 4) for k, v in evaluate(ema, vd, dev).items()}, flush=True); torch.save(dict(net=ema.state_dict(), it=it), out)
            if it >= steps: break
if __name__ == '__main__': main()

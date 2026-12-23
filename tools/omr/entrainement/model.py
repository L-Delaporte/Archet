import torch, torch.nn as nn, torch.nn.functional as F
ROWS = 36
HEADS1D = dict(ev=8, log=7, dots=3, tup=4, finger=6, bow=3, mr=21, bar=6, clef=3, key=15, time=13, fl=8)
class CB(nn.Sequential):
    def __init__(s, a, b, k=3, st=1, g=1): super().__init__(nn.Conv2d(a, b, k, st, k // 2, groups=g, bias=False), nn.BatchNorm2d(b), nn.ReLU(inplace=True))
class Blk(nn.Module):
    def __init__(s, c, e=2, k=7):
        super().__init__(); s.dw = nn.Conv2d(c, c, k, 1, k // 2, groups=c, bias=False); s.n = nn.BatchNorm2d(c); s.p1 = nn.Conv2d(c, c * e, 1); s.p2 = nn.Conv2d(c * e, c, 1, bias=False); s.n2 = nn.BatchNorm2d(c)
    def forward(s, x): return x + s.n2(s.p2(F.relu(s.p1(s.n(s.dw(x))))))
class Net(nn.Module):
    def __init__(s, c=(24, 48, 112, 192), n=(1, 5, 5), d=288):
        super().__init__()
        s.s1 = CB(1, c[0], 3, 2); s.s2 = nn.Sequential(CB(c[0], c[1], 3, 2), *[Blk(c[1]) for _ in range(n[0])])
        s.s3 = nn.Sequential(CB(c[1], c[2], 3, 2), *[Blk(c[2]) for _ in range(n[1])])
        s.s4 = nn.Sequential(CB(c[2], c[3], 3, 2), *[Blk(c[3]) for _ in range(n[2])])
        s.lat = nn.Conv2d(c[3], c[2], 1); s.fuse = nn.Sequential(Blk(c[2]), Blk(c[2]))
        s.sq = nn.Conv2d(c[2], 40, 1); s.col = nn.Sequential(nn.Conv1d(40 * ROWS, d, 1, bias=False), nn.BatchNorm1d(d), nn.ReLU(inplace=True))
        s.dr = nn.Dropout(.1); s.gru = nn.GRU(d, d // 2, 2, batch_first=True, bidirectional=True, dropout=.1)
        s.post = nn.Sequential(nn.Conv1d(d * 2, d, 3, padding=1), nn.ReLU(inplace=True))
        s.back = nn.Conv1d(d, c[2], 1)
        s.h2 = nn.Sequential(nn.Conv2d(c[2], c[2], 1), nn.ReLU(inplace=True), nn.Conv2d(c[2], 5 + 6, 1))
        s.h1 = nn.Conv1d(d, sum(HEADS1D.values()), 1)
    def forward(s, x):
        a = s.s3(s.s2(s.s1(x))); b = s.s4(a)
        f = s.fuse(a + F.interpolate(s.lat(b), scale_factor=2., mode='nearest'))
        q = s.sq(f); B, C, R, T = q.shape
        v = s.col(q.reshape(B, 40 * ROWS, -1)); g, _ = s.gru(s.dr(v).transpose(1, 2)); v = s.post(torch.cat([g.transpose(1, 2), v], 1))
        two = s.h2(f + s.back(v).unsqueeze(2))
        return two, s.h1(v)
def split1(o):
    r = {}; i = 0
    for k, n in HEADS1D.items(): r[k] = o[:, i:i + n]; i += n
    return r
if __name__ == '__main__':
    m = Net(); print(sum(p.numel() for p in m.parameters()) / 1e6)

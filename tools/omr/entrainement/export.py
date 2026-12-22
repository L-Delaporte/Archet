"""Exporte le modèle en ONNX, poids en demi-précision (deux fois plus léger, même lecture)."""
import sys, os; sys.path.insert(0, os.path.dirname(__file__))
import torch, onnx, numpy as np, onnxruntime as ort
from onnx import numpy_helper, helper, TensorProto
from model import Net
ck, out = sys.argv[1], sys.argv[2]
net = Net(); net.load_state_dict(torch.load(ck, map_location='cpu')['net']); net.eval()
x = torch.rand(1, 1, 288, 1024)
torch.onnx.export(net, x, out + '.32', input_names=['staff'], output_names=['grid', 'lanes'], dynamic_axes={'staff': {3: 'w'}, 'grid': {3: 'c'}, 'lanes': {2: 'c'}}, opset_version=17, dynamo=False)
m = onnx.load(out + '.32'); casts = []; g = m.graph
for t in list(g.initializer):
    if t.data_type != TensorProto.FLOAT or np.prod(t.dims) < 64: continue
    a = numpy_helper.to_array(t); name = t.name; g.initializer.remove(t)
    g.initializer.append(numpy_helper.from_array(a.astype(np.float16), name + '_h')); casts.append(helper.make_node('Cast', [name + '_h'], [name], to=TensorProto.FLOAT))
for c in reversed(casts): g.node.insert(0, c)
onnx.checker.check_model(m); onnx.save(m, out); 
a = ort.InferenceSession(out + '.32', providers=['CPUExecutionProvider']); b = ort.InferenceSession(out, providers=['CPUExecutionProvider'])
x = np.random.rand(1, 1, 288, 1600).astype(np.float32); p, q = a.run(None, {'staff': x}), b.run(None, {'staff': x})
with torch.no_grad(): r = net(torch.from_numpy(x))
print('ecart 16/32', [float(np.abs(i - j).max()) for i, j in zip(p, q)], 'torch', [float(np.abs(i - j.numpy()).max()) for i, j in zip(p, r)], 'taille', os.path.getsize(out) / 1e6, 'Mo'); os.remove(out + '.32')

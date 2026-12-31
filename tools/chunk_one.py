# 把超過 GitHub 100 MB 上限的 ONNX 模型切成多個外部資料檔，並寫進 config.json
# 用法：python chunk_one.py models/whisper-small decoder_model_merged_quantized
import onnx, os, sys, json
from onnx.external_data_helper import set_external_data
LIMIT = 90_000_000
d, n = sys.argv[1], sys.argv[2]
def inits(g):
    for t in g.initializer: yield t
    for node in g.node:
        for a in node.attribute:
            if a.type == onnx.AttributeProto.GRAPH: yield from inits(a.g)
            elif a.type == onnx.AttributeProto.GRAPHS:
                for sg in a.graphs: yield from inits(sg)
src = f'{d}/onnx/{n}.onnx'; base = f'{n}.onnx'
m = onnx.load(src)
chunk = 0; off = 0; fh = open(f'{d}/onnx/{base}_data', 'wb')
for t in inits(m.graph):
    if not t.HasField('raw_data') or len(t.raw_data) < 1024: continue
    b = t.raw_data
    if off and off + len(b) > LIMIT:
        fh.close(); chunk += 1; off = 0; fh = open(f'{d}/onnx/{base}_data_{chunk}', 'wb')
    set_external_data(t, location=f'{base}_data' + ('' if chunk == 0 else f'_{chunk}'), offset=off, length=len(b))
    fh.write(b); off += len(b)
    t.ClearField('raw_data'); t.data_location = onnx.TensorProto.EXTERNAL
fh.close()
onnx.save_model(m, src)
cfg = json.load(open(f'{d}/config.json'))
cfg.setdefault('transformers.js_config', {}).setdefault('use_external_data_format', {})[base] = chunk + 1
json.dump(cfg, open(f'{d}/config.json', 'w'), indent=1)
print(base, chunk + 1)

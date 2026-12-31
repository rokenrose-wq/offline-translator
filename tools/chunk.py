import onnx, os, json
from onnx.external_data_helper import set_external_data
def inits(g):
    # 只處理 initializer（含子圖）；Constant 節點的屬性張量放外部檔，瀏覽器版 ORT 讀不到
    for t in g.initializer: yield t
    for n in g.node:
        for a in n.attribute:
            if a.type==onnx.AttributeProto.GRAPH: yield from inits(a.g)
            elif a.type==onnx.AttributeProto.GRAPHS:
                for sg in a.graphs: yield from inits(sg)
LIMIT=90_000_000
src='onnx_q'; dst='models/nllb-6lang/onnx'
os.makedirs(dst, exist_ok=True)
import sys
NAMES=sys.argv[1:] or ['encoder_model_q4','decoder_model_merged_q4']
for f in os.listdir(dst):
    if any(f.startswith(n+'.') for n in NAMES): os.remove(os.path.join(dst,f))
counts={}
for n in NAMES:
    m=onnx.load(f'{src}/{n}.onnx')
    base=f'{n}.onnx'
    chunk=0; off=0; fh=open(f'{dst}/{base}_data','wb')
    for t in inits(m.graph):
        if not t.HasField('raw_data') or len(t.raw_data)<1024: continue
        b=t.raw_data
        if off and off+len(b)>LIMIT:
            fh.close(); chunk+=1; off=0; fh=open(f'{dst}/{base}_data_{chunk}','wb')
        name=f'{base}_data' + ('' if chunk==0 else f'_{chunk}')
        fh.write(b); set_external_data(t, location=name, offset=off, length=len(b)); off+=len(b)
        t.ClearField('raw_data'); t.data_location=onnx.TensorProto.EXTERNAL
    fh.close()
    onnx.save_model(m, f'{dst}/{base}')
    counts[base]=chunk+1
print(counts)
cfg=json.load(open('models/nllb-6lang/config.json'))
cfg.setdefault('transformers.js_config',{}).setdefault('use_external_data_format',{}).update(counts)
json.dump(cfg, open('models/nllb-6lang/config.json','w'), indent=1)

# 產生 models/manifest.json：每個模型要預先下載的大檔（ONNX 與分段資料）及大小
import os, json, sys
root = sys.argv[1] if len(sys.argv) > 1 else 'models'
out = {}
for m in sorted(os.listdir(root)):
    d = os.path.join(root, m, 'onnx')
    if not os.path.isdir(d): continue
    out[m] = {f'onnx/{f}': os.path.getsize(os.path.join(d, f)) for f in sorted(os.listdir(d)) if '_quantized.onnx' in f}
json.dump(out, open(os.path.join(root, 'manifest.json'), 'w'), indent=1)
print({k: round(sum(v.values()) / 1e6) for k, v in out.items()})

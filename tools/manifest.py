# 產生 models/manifest.json：每個模型要預先下載的大檔（ONNX 與分段資料）及大小
import os, json, sys
root = sys.argv[1] if len(sys.argv) > 1 else 'models'
out = {}
for m in sorted(os.listdir(root)):
    d = os.path.join(root, m, 'onnx')
    if not os.path.isdir(d): continue
    files = {f'onnx/{f}': os.path.getsize(os.path.join(d, f)) for f in sorted(os.listdir(d)) if '_quantized.onnx' in f}
    # 設定檔、詞表也要預先下載：離線 AI 辨識改成「需要時才載入」後，這些檔案不會在有網路時順便存到手機
    md = os.path.join(root, m)
    for f in sorted(os.listdir(md)):
        if f.endswith('.json'): files[f] = os.path.getsize(os.path.join(md, f))
    out[m] = files
json.dump(out, open(os.path.join(root, 'manifest.json'), 'w'), indent=1)
print({k: round(sum(v.values()) / 1e6) for k, v in out.items()})

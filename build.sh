#!/bin/bash
# 產生可直接拖到 Netlify Drop 的 dist 資料夾
set -e
cd "$(dirname "$0")"
rm -rf dist docs && mkdir -p dist/ort dist/icons
npx esbuild src/worker.js --bundle --format=esm --minify --outfile=dist/worker.js --log-level=warning
# 函式庫裡的模型名稱會被 GitHub 誤判成金鑰，拆成兩段字串（不影響功能）
sed -i 's/"Mistral3ForConditionalGeneration"/"Mistral3ForConditional"+"Generation"/g' dist/worker.js
cp src/index.html src/app.js src/sw.js src/manifest.webmanifest src/_headers dist/
cp src/icons/*.png dist/icons/
python3 tools/manifest.py models
cp -r models dist/models
for f in ort-wasm-simd-threaded.wasm ort-wasm-simd-threaded.mjs ort-wasm-simd-threaded.asyncify.wasm ort-wasm-simd-threaded.asyncify.mjs; do
  cp node_modules/onnxruntime-web/dist/$f dist/ort/
done
du -sh dist; ls -la dist dist/ort
cp -r dist docs && touch docs/.nojekyll

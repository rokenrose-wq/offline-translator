// 打包 worker.js，並修改 transformers.js 兩處以降低 iPhone 上的記憶體高峰：
// 1. 模型的各個部分（例如編碼器、解碼器）一個一個載入，不要同時載入
// 2. 分段的模型資料改給網址，由 ONNX Runtime 自己讀取並在建好模型後釋放（原本程式庫會多留一份在記憶體）
import * as esbuild from 'esbuild';
import fs from 'node:fs';

const patches = [
  [
    `  const promises = keys.map(async (name) => {
    const cache_config = cache_sessions?.[name] ?? false;
    const { buffer_or_path, session_options, session_config } = await getSession(
      pretrained_model_name_or_path,
      names[name],
      options,
      cache_config,
      name
    );
    return await createInferenceSession(buffer_or_path, session_options, session_config);
  });`,
    `  const promises = [];
  let chain = Promise.resolve();
  for (const name of keys) {
    chain = chain.then(async () => {
      const cache_config = cache_sessions?.[name] ?? false;
      const { buffer_or_path, session_options, session_config } = await getSession(
        pretrained_model_name_or_path,
        names[name],
        options,
        cache_config,
        name
      );
      try {
        return await createInferenceSession(buffer_or_path, session_options, session_config);
      } finally {
        globalThis.__afterSession?.(); // 這個子模型建好了：關掉它的權重檔、釋放暫存
      }
    });
    promises.push(chain);
  }`,
  ],
  [
    `      externalDataPromises.push(
        getModelFile(pretrained_model_name_or_path, fullPath, true, options, return_path).then(
          (data) => data instanceof Uint8Array ? { path, data } : path
        )
      );`,
    `      externalDataPromises.push(
        globalThis.__externalData
          ? globalThis.__externalData(pretrained_model_name_or_path, fullPath).then((data) => ({ path, data }))
          : getModelFile(pretrained_model_name_or_path, fullPath, true, options, return_path).then(
            (data) => data instanceof Uint8Array ? { path, data } : path
          )
      );`,
  ],
];

const patchPlugin = {
  name: 'patch-transformers',
  setup(build) {
    build.onLoad({ filter: /transformers\.web\.js$/ }, async (args) => {
      let src = await fs.promises.readFile(args.path, 'utf8');
      for (const [from, to] of patches) {
        if (!src.includes(from)) throw new Error('transformers.js 修改點找不到：' + from.slice(0, 80));
        src = src.replace(from, to);
      }
      return { contents: src, loader: 'js' };
    });
  },
};

await esbuild.build({
  entryPoints: ['src/worker.js'],
  bundle: true, format: 'esm', minify: true,
  outfile: 'dist/worker.js', logLevel: 'warning',
  plugins: [patchPlugin],
});

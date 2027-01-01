// public/ の画面ファイルをWorker本体に組み込む(wranglerが起動・公開時に自動実行する)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.md': 'text/markdown' };
const root = new URL('../public/', import.meta.url), files = {};
for (const e of readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!e.isFile()) continue;
  const path = `${e.parentPath}/${e.name}`.replaceAll('\\', '/').split('/public/').at(-1).replace(/^\/+/, '');
  const type = TYPES[extname(e.name)];
  if (!type) throw new Error(`未対応の種類のファイルです: ${path}`);
  files[`/${path}`] = { type: `${type}; charset=utf-8`, body: readFileSync(new URL(path, root), 'utf8') };
}
// 分割したファイルを、順番にではなくまとめて読み込ませる
const preload = Object.keys(files).filter((p) => p.endsWith('.js')).map((p) => `<link rel="modulepreload" href="${p}">\n`).join('');
files['/index.html'].body = files['/index.html'].body.replace('</head>', `${preload}</head>`);
files['/'] = files['/index.html'];
writeFileSync(new URL('../src/static.gen.js', import.meta.url), `export default ${JSON.stringify(files)};\n`);

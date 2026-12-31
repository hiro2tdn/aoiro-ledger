// バックアップを検査して復元用SQLを作る。 使い方: npm run restore:sql -- <file.json> <出力.sql>
// 復元先は、マイグレーション適用直後の空のデータベースに限る(データがあれば主キー重複で失敗する)。
import { readFileSync, writeFileSync } from 'node:fs';
import { checkBackup } from '../public/shared/core.js';

const [file, out] = process.argv.slice(2);
if (!file || !out) { console.error('使い方: npm run restore:sql -- <バックアップ.json> <出力.sql>'); process.exit(2); }
const COLS = ['seq', 'at', 'actor', 'kind', 'key', 'rev', 'op', 'reason', 'data'];
const lit = (v) => (typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
try {
  const b = JSON.parse(readFileSync(file, 'utf8'));
  checkBackup(b);
  writeFileSync(out, b.rows.map((r) => `INSERT INTO log (${COLS.join(', ')}) VALUES (${COLS.map((c) => lit(r[c])).join(', ')});\n`).join(''), { mode: 0o600 });
  console.log(`${b.rows.length}件の復元SQLを ${out} に作成しました`);
} catch (e) { console.error(`NG  ${e.message}`); process.exit(1); }

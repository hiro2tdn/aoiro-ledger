// バックアップを検査して復元用SQLを作る。 使い方: npm run restore:sql -- <file.json> <出力.sql> [帳簿番号]
// 帳簿番号を省くと1(管理者の帳簿)。2以降は、先に管理者メニューの「利用者の管理」で同じ番号の利用者を登録しておく。
// 復元先は、マイグレーション適用直後の空のデータベースに限る(データがあれば主キー重複で失敗する)。
import { readFileSync, writeFileSync } from 'node:fs';
import { checkBackup, LOG_COLS as COLS } from '../public/shared/core.js';

const [file, out, no = '1'] = process.argv.slice(2), id = Number(no);
if (!file || !out || !Number.isSafeInteger(id) || id < 1) { console.error('使い方: npm run restore:sql -- <バックアップ.json> <出力.sql> [帳簿番号]'); process.exit(2); }
const lit = (v) => (typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
try {
  const b = JSON.parse(readFileSync(file, 'utf8'));
  await checkBackup(b);
  writeFileSync(out, b.rows.map((r) => `INSERT INTO log (ledger, ${COLS.join(', ')}) VALUES (${id}, ${COLS.map((c) => lit(r[c])).join(', ')});\n`).join(''), { mode: 0o600 });
  console.log(`${b.rows.length}件の復元SQLを ${out} に作成しました`);
} catch (e) { console.error(`NG  ${e.message}`); process.exit(1); }

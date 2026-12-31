// バックアップファイルを検査し、照合用の件数・合計を表示する。古いファイルも渡すと、その時点までの内容が変わっていないか比べる。
// 使い方: npm run backup:verify -- <file.json> [古いfile.json]
import { readFileSync } from 'node:fs';
import { checkBackup, entriesOf, firstDiff, logHash, trialBalance } from '../public/shared/core.js';

const [file, old] = process.argv.slice(2);
if (!file) { console.error('使い方: npm run backup:verify -- <バックアップ.json> [古いバックアップ.json]'); process.exit(2); }
try {
  const b = JSON.parse(readFileSync(file, 'utf8')), state = await checkBackup(b);
  console.log(`OK  作成日時 ${b.exported_at}  操作ログ ${b.count}件`);
  console.log(`  指紋 ${await logHash(b.rows)}${b.hash ? '' : '(ファイルに記載なし)'}`);
  for (const y of [...state.years.keys()].sort().map(Number)) {
    const t = trialBalance(state, y);
    console.log(`  ${y}年度  仕訳 ${entriesOf(state, y).length}件(取消 ${entriesOf(state, y, true).length - entriesOf(state, y).length}件)  期末残高合計 借方 ${t.endD.toLocaleString('ja-JP')} / 貸方 ${t.endC.toLocaleString('ja-JP')}`);
  }
  if (old) {
    const o = JSON.parse(readFileSync(old, 'utf8'));
    if (!Array.isArray(o?.rows)) throw new Error('古いバックアップファイルの形式が違います');
    const n = firstDiff(o.rows, b.rows);
    if (n) throw new Error(`古いバックアップと内容が違います(最初の違い: 操作ログ${n}番、${o.rows[n - 1].kind} ${o.rows[n - 1].key})`);
    console.log(`OK  古いバックアップの${o.rows.length}件はすべて同じ内容です`);
  }
} catch (e) { console.error(`NG  ${e.message}`); process.exit(1); }

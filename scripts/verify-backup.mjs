// バックアップファイルを検査し、照合用の件数・合計を表示する。 使い方: npm run backup:verify -- <file.json>
import { readFileSync } from 'node:fs';
import { checkBackup, entriesOf, trialBalance } from '../public/shared/core.js';

const file = process.argv[2];
if (!file) { console.error('使い方: npm run backup:verify -- <バックアップ.json>'); process.exit(2); }
try {
  const b = JSON.parse(readFileSync(file, 'utf8')), state = checkBackup(b);
  console.log(`OK  作成日時 ${b.exported_at}  操作ログ ${b.count}件`);
  for (const y of [...state.years.keys()].sort().map(Number)) {
    const t = trialBalance(state, y);
    console.log(`  ${y}年度  仕訳 ${entriesOf(state, y).length}件(取消 ${entriesOf(state, y, true).length - entriesOf(state, y).length}件)  期末残高合計 借方 ${t.endD.toLocaleString('ja-JP')} / 貸方 ${t.endC.toLocaleString('ja-JP')}`);
  }
} catch (e) { console.error(`NG  ${e.message}`); process.exit(1); }

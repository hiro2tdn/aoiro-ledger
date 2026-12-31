import { jstNow, makeBackup } from '../public/shared/core.js';

const STATUS = 'status.json';

export async function readStatus(env) {
  return env.BACKUP.get(STATUS, 'json');
}

/**
 * Workers KVへ全ログを書き出す。前回から変更がなければ確認日時だけを更新する。
 * KVの読み取りは最大1分ほど古いことがあるが、その場合も余分に保存されるだけで欠落はしない。
 */
export async function runBackup(env, rows) {
  const now = jstNow(), seq = rows.length;
  const prev = await readStatus(env);
  // 復元等で別の内容になった場合も検出できるよう、末尾行の日時も比較する
  const lastAt = rows.at(-1)?.at ?? null;
  const saved = prev && prev.seq === seq && prev.lastAt === lastAt
    && (await env.BACKUP.list({ prefix: prev.key, limit: 1 })).keys.length > 0;
  let status;
  if (saved) status = { ...prev, checkedAt: now };
  else {
    const key = `backups/${now.slice(0, 4)}/ledger-${now.slice(0, 19).replace(/[-:]/g, '')}-${String(seq).padStart(6, '0')}.json`;
    await env.BACKUP.put(key, JSON.stringify(makeBackup(rows, now)));
    status = { key, seq, lastAt, savedAt: now, checkedAt: now };
  }
  await env.BACKUP.put(STATUS, JSON.stringify(status));
  return status;
}

import { jstNow, logHash, makeBackup, matchesMark } from '../public/shared/core.js';

const STATUS = 'status.json';

export async function readStatus(env) {
  return env.BACKUP.get(STATUS, 'json');
}

/** 前回の控え {seq, hash, key}。指紋を付ける前の状態しかなければ、保存済みのバックアップから計算する。 */
async function lastMark(env, prev) {
  if (!prev) return null;
  if (prev.mismatch) return prev.mismatch;
  if (prev.hash) return { seq: prev.seq, hash: prev.hash, key: prev.key };
  const file = await env.BACKUP.get(prev.key, 'json');
  return file && { seq: file.rows.length, hash: await logHash(file.rows), key: prev.key };
}

/**
 * Workers KVへ全ログを書き出す。前回から変更がなければ確認日時だけを更新する。
 * 前回の控えの時点までの内容が変わっていれば mismatch に控えを残し、利用者が理由を付けて解除するまで保持する。
 * KVの読み取りは最大1分ほど古いことがあるが、その場合も余分に保存されるだけで欠落はしない。
 */
export async function runBackup(env, readRows, resetReason = '') {
  // 控えより古いログと比べて誤検出しないよう、必ず控えを先に読む
  const prev = await readStatus(env), mark = await lastMark(env, prev), rows = await readRows();
  const now = jstNow(), seq = rows.length, hash = await logHash(rows);
  let mismatch = mark && !await matchesMark(rows, mark) ? { at: now, ...mark } : null;
  const resets = prev?.resets ?? [];
  if (mismatch && resetReason) {
    resets.push({ ...mismatch, resetAt: now, reason: resetReason });
    mismatch = null;
  }
  const saved = prev && prev.hash === hash
    && (await env.BACKUP.list({ prefix: prev.key, limit: 1 })).keys.length > 0;
  let { key, savedAt } = prev ?? {};
  if (!saved) {
    key = `backups/${now.slice(0, 4)}/ledger-${now.slice(0, 19).replace(/[-:]/g, '')}-${String(seq).padStart(6, '0')}.json`;
    savedAt = now;
    await env.BACKUP.put(key, JSON.stringify(await makeBackup(rows, now)));
  }
  const status = { key, seq, hash, savedAt, checkedAt: now, mismatch, resets };
  await env.BACKUP.put(STATUS, JSON.stringify(status));
  return status;
}

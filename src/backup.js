import { jstNow, logHash, makeBackup, matchesMark } from '../public/shared/core.js';
import { ADMIN_LEDGER, allRows, listLedgers } from './ledgers.js';

/** 帳簿ごとの保存場所 */
const dir = (id) => (id === ADMIN_LEDGER ? '' : `ledgers/${id}/`);

export async function readStatus(env, id) {
  return env.BACKUP.get(`${dir(id)}status.json`, 'json');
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
 * 前回の控えの時点までの内容が変わっていれば mismatch に控えを残し、管理者が理由を付けて解除するまで保持する。
 * KVの読み取りは最大1分ほど古いことがあるが、その場合も余分に保存されるだけで欠落はしない。
 */
export async function runBackup(env, id, resetReason = '') {
  // 控えより古いログと比べて誤検出しないよう、必ず控えを先に読む
  const prev = await readStatus(env, id), mark = await lastMark(env, prev), rows = await allRows(env.DB, id);
  const now = jstNow(), seq = rows.length, hash = await logHash(rows);
  let mismatch = mark && !await matchesMark(rows, mark) ? { at: now, ...mark } : null;
  const resets = prev?.resets ?? [];
  // ブラウザの控えだけが一致しないときも解除できるよう、mismatch がなくても記録する
  if (resetReason) {
    resets.push({ ...mismatch, resetAt: now, reason: resetReason });
    mismatch = null;
  }
  const saved = prev && prev.hash === hash
    && (await env.BACKUP.list({ prefix: prev.key, limit: 1 })).keys.length > 0;
  let { key, savedAt } = prev ?? {};
  if (!saved) {
    key = `${dir(id)}backups/${now.slice(0, 4)}/ledger-${now.slice(0, 19).replace(/[-:]/g, '')}-${String(seq).padStart(6, '0')}.json`;
    savedAt = now;
    await env.BACKUP.put(key, JSON.stringify(await makeBackup(rows, now)));
  }
  const status = { key, seq, hash, savedAt, checkedAt: now, mismatch, resets };
  await env.BACKUP.put(`${dir(id)}status.json`, JSON.stringify(status));
  return status;
}

/** すべての帳簿を保存する。1つが失敗しても残りを続け、最後にまとめて例外にする。 */
export async function backupAll(env) {
  const failed = [];
  const run = async (id) => {
    try {
      const s = await runBackup(env, id);
      if (s.mismatch) throw new Error(`操作ログが控えと一致しません(控え: ${s.mismatch.key})`);
      console.log(JSON.stringify({ message: 'backup checked', ledger: id, seq: s.seq, key: s.key }));
    } catch (e) { failed.push(`帳簿${id}: ${e?.message ?? e}`); }
  };
  await run(ADMIN_LEDGER); // 利用者の一覧を読めないときも、管理者の帳簿は保存する
  for (const l of await listLedgers(env.DB)) if (l.id !== ADMIN_LEDGER && l.count) await run(l.id);
  if (failed.length) throw new Error(failed.join(' / '));
}

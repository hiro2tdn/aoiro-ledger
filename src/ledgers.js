import { jstNow, LOG_COLS } from '../public/shared/core.js';

const COLS = LOG_COLS.join(', ');
/** 管理者(ADMIN_EMAIL)の帳簿 */
export const ADMIN_LEDGER = 1;

// log を読み書きするのはこのファイルだけ。必ず帳簿番号 id で絞り、ほかの帳簿の行を混ぜない
export const insertRows = (db, id, rows) => db.prepare(`INSERT INTO log (ledger, ${COLS}) SELECT ?1, ${LOG_COLS.map((c) => `value ->> '$.${c}'`).join(', ')} FROM json_each(?2)`).bind(id, JSON.stringify(rows));
export async function allRows(db, id) {
  return (await db.prepare(`SELECT ${COLS} FROM log WHERE ledger = ?1 ORDER BY seq`).bind(id).all()).results;
}
/** 番号やメールアドレスの重複で、登録できなかったか */
export const isDuplicate = (e) => /UNIQUE|PRIMARY KEY/i.test(String(e?.message));
/** 検証に必要な最新行だけを読む: マスタ全件と、操作対象年度の仕訳 */
export async function loadLatest(db, id, years) {
  const latest = `SELECT ${COLS} FROM log a WHERE a.ledger = ?1 AND NOT EXISTS (SELECT 1 FROM log b WHERE b.ledger = a.ledger AND b.kind = a.kind AND b.key = a.key AND b.rev = a.rev + 1)`;
  const stmts = [db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM log WHERE ledger = ?1').bind(id), db.prepare(`${latest} AND a.kind <> 'entry'`).bind(id)];
  for (const y of years) stmts.push(db.prepare(`${latest} AND a.kind = 'entry' AND a.key >= ?2 AND a.key < ?3`).bind(id, `${y}-`, `${y}.`));
  const [head, ...rest] = await db.batch(stmts);
  return { head: head.results[0].seq, rows: rest.flatMap((r) => r.results) };
}

/** 使える状態の利用者の帳簿の番号。登録がないか停止中なら null */
export async function ledgerOf(db, email) {
  return (await db.prepare('SELECT id FROM ledgers WHERE email = ?1 AND active = 1').bind(email).first())?.id ?? null;
}
/** すべての帳簿。count は操作ログの件数。停止中の帳簿も保存期間があるため含める */
export async function listLedgers(db, adminEmail) {
  const count = (id) => `(SELECT COUNT(*) FROM log WHERE ledger = ${id}) AS count`;
  const [own, others] = await db.batch([
    db.prepare(`SELECT ${count(ADMIN_LEDGER)}`),
    db.prepare(`SELECT id, email, active, created_at AS createdAt, ${count('ledgers.id')} FROM ledgers ORDER BY id`),
  ]);
  return [{ id: ADMIN_LEDGER, email: adminEmail, admin: true, active: true, count: own.results[0].count }, ...others.results.map((r) => ({ ...r, active: !!r.active }))];
}

/** 利用者の追加({email})、メールアドレスの変更({id, email})、停止・再開({id, active})。問題があれば説明を返す */
export async function saveLedger(db, body, adminEmail) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : null;
  if (email !== null && (email.length > 254 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email))) return 'メールアドレスが正しくありません';
  if (email !== null && email === adminEmail) return '管理者のメールアドレスです。管理者は登録しなくても使えます';
  let stmt;
  if (body?.id === undefined) {
    if (!email) return 'メールアドレスを入力してください';
    stmt = db.prepare(`INSERT INTO ledgers (id, email, created_at) SELECT COALESCE(MAX(id), ${ADMIN_LEDGER}) + 1, ?1, ?2 FROM ledgers`).bind(email, jstNow());
  } else {
    if (!Number.isSafeInteger(body.id) || (email === null) === (typeof body.active !== 'boolean')) return '操作が不正です';
    stmt = email !== null
      ? db.prepare('UPDATE ledgers SET email = ?2 WHERE id = ?1').bind(body.id, email)
      : db.prepare('UPDATE ledgers SET active = ?2 WHERE id = ?1').bind(body.id, body.active ? 1 : 0);
  }
  try {
    if (!(await stmt.run()).meta.changes) return '利用者が見つかりません';
  } catch (e) {
    if (isDuplicate(e)) return 'このメールアドレスは登録済みです';
    throw e;
  }
  return null;
}

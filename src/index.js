import { applyRow, buildState, checkBackup, jstNow, LOG_COLS, makeBackup, prepareOp } from '../public/shared/core.js';
import { authenticate } from './auth.js';
import { runBackup, readStatus } from './backup.js';
import files from './static.gen.js'; // scripts/build-static.mjs が生成

const COLS = LOG_COLS.join(', ');
const SECURITY = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
};
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers });
const MAX_BODY = 1_000_000, MAX_IMPORT = 20_000_000;
const insertRows = (db, rows) => db.prepare(`INSERT INTO log (${COLS}) SELECT ${LOG_COLS.map((c) => `value ->> '$.${c}'`).join(', ')} FROM json_each(?1)`).bind(JSON.stringify(rows));

export async function allRows(db) {
  return (await db.prepare(`SELECT ${COLS} FROM log ORDER BY seq`).all()).results;
}

/** 検証に必要な最新行だけを読む: マスタ全件と、操作対象年度の仕訳 */
async function loadLatest(db, years) {
  const latest = `SELECT ${COLS} FROM log a WHERE NOT EXISTS (SELECT 1 FROM log b WHERE b.kind = a.kind AND b.key = a.key AND b.rev = a.rev + 1)`;
  const stmts = [db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM log'), db.prepare(`${latest} AND a.kind <> 'entry'`)];
  for (const y of years) stmts.push(db.prepare(`${latest} AND a.kind = 'entry' AND a.key >= ?1 AND a.key < ?2`).bind(`${y}-`, `${y}.`));
  const [head, ...rest] = await db.batch(stmts);
  return { head: head.results[0].seq, rows: rest.flatMap((r) => r.results) };
}

const STALE = '別の画面でデータが更新されています。最新の内容を読み込みました。確認してもう一度実行してください。';

async function commit(request, env, actor) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ error: '形式が不正です' }, 415);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: 'データが大きすぎます' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: 'JSONが不正です' }, 400); }
  const ops = body?.ops;
  if (!Array.isArray(ops) || !ops.length || ops.length > 200) return json({ error: '操作がありません' }, 400);

  const years = new Set();
  for (const o of ops) if (o?.kind === 'entry') {
    const y = String(o.op === 'create' ? o.data?.year : o.key).slice(0, 4);
    if (/^\d{4}$/.test(y)) years.add(y);
  }
  const { head, rows } = await loadLatest(env.DB, years);
  if (body.baseSeq !== head) return json({ error: STALE, stale: true }, 409);

  const state = buildState(rows), at = jstNow(), out = [];
  for (const o of ops) {
    const { errors, row } = prepareOp(state, o);
    if (errors.length) return json({ error: errors.join('\n') }, 422);
    const full = { seq: head + out.length + 1, at, actor, ...row };
    applyRow(state, full);
    out.push(full);
  }
  try {
    // 1文で挿入するため全件成功か全件失敗のどちらかになる。seq は主キーなので同時書込みは必ず一方が失敗する。
    await insertRows(env.DB, out).run();
  } catch (e) {
    if (/UNIQUE|PRIMARY KEY/i.test(String(e?.message))) return json({ error: STALE, stale: true }, 409);
    throw e;
  }
  return json({ rows: out });
}

/** 書き出したファイルを、登録日時や履歴を保ったまま空の帳簿に取り込む。 */
async function importLog(request, env) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ error: '形式が不正です' }, 415);
  const raw = await request.text();
  if (raw.length > MAX_IMPORT) return json({ error: 'データが大きすぎます' }, 413);
  let rows;
  try {
    const b = JSON.parse(raw);
    await checkBackup(b);
    rows = b.rows;
  } catch (e) { return json({ error: `取り込めないファイルです: ${e.message}` }, 422); }
  if (!rows.length) return json({ error: 'データがありません' }, 422);
  // D1に一度に渡せる大きさ(2MB)に収まるよう分ける。batchは全体で1つのトランザクションになる
  const chunks = [[]];
  let size = 0;
  for (const r of rows) {
    const n = JSON.stringify(r).length * 3; // UTF-8での最大の長さ
    if (size + n > 1_500_000 && chunks.at(-1).length) { chunks.push([]); size = 0; }
    chunks.at(-1).push(r);
    size += n;
  }
  try { await env.DB.batch(chunks.map((c) => insertRows(env.DB, c))); } catch (e) {
    // seq は1から始まるため、1件でも登録があれば必ず重複して全体が失敗する
    if (/UNIQUE|PRIMARY KEY/i.test(String(e?.message))) return json({ error: '帳簿にデータがあるため取り込めません。取り込めるのは空の帳簿だけです。' }, 409);
    throw e;
  }
  return json({ count: rows.length });
}

async function handle(request, env) {
  const url = new URL(request.url);
  const who = await authenticate(request, env);
  if (!who.ok) return json({ error: who.error }, 403);
  const route = `${request.method} ${url.pathname}`;

  if (route === 'GET /api/backup') {
    const now = jstNow(), rows = await allRows(env.DB);
    return json(await makeBackup(rows, now), 200, { 'content-disposition': `attachment; filename="ledger-${now.slice(0, 10)}.json"` });
  }
  if (who.service) return json({ error: 'サービストークンではバックアップの取得だけができます' }, 403);
  if (request.method !== 'GET' && request.headers.get('origin') !== url.origin) return json({ error: '送信元が不正です' }, 403);

  if (route === 'GET /api/log') {
    const backup = await readStatus(env); // 控えより古いログを返さないよう先に読む
    return json({ rows: await allRows(env.DB), backup });
  }
  if (route === 'POST /api/commit') return commit(request, env, who.actor);
  if (route === 'POST /api/import') return importLog(request, env);
  if (route === 'POST /api/backup') {
    const body = await request.json().catch(() => null), reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
    return json({ backup: await runBackup(env, () => allRows(env.DB), reason) });
  }
  if (url.pathname.startsWith('/api/')) return json({ error: '見つかりません' }, 404);
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: '許可されていない操作です' }, 405);
  const file = Object.hasOwn(files, url.pathname) ? files[url.pathname] : null;
  if (!file) return json({ error: '見つかりません' }, 404);
  return new Response(request.method === 'HEAD' ? null : file.body, { headers: { 'content-type': file.type } });
}

export default {
  async fetch(request, env) {
    let res;
    try { res = await handle(request, env); } catch (e) {
      console.error(JSON.stringify({ message: 'request failed', path: new URL(request.url).pathname, error: String(e?.message ?? e) }));
      res = json({ error: 'サーバーでエラーが発生しました。登録できたか画面を再読込して確認してください。' }, 500);
    }
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(SECURITY)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  },
  async scheduled(_event, env) {
    // 失敗時は例外のまま終わらせ、Cronの実行履歴に失敗として残す
    const s = await runBackup(env, () => allRows(env.DB));
    if (s.mismatch) throw new Error(`操作ログが控えと一致しません(控え: ${s.mismatch.key})`);
    console.log(JSON.stringify({ message: 'backup checked', seq: s.seq, key: s.key }));
  },
};

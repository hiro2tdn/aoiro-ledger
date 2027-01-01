import { applyRow, buildState, checkBackup, jstNow, makeBackup, MAX_OPS, prepareOp } from '../public/shared/core.js';
import { authenticate } from './auth.js';
import { backupAll, runBackup, readStatus } from './backup.js';
import { ADMIN_LEDGER, allRows, insertRows, isDuplicate, listLedgers, loadLatest, saveLedger } from './ledgers.js';
import files from './static.gen.js'; // scripts/build-static.mjs が生成

const SECURITY = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
};
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers });
const MAX_BODY = 1_000_000, MAX_IMPORT = 20_000_000;

/** 利用者へ理由を返して終える、想定内のエラー */
class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }
async function readBody(request, max) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new Refused(415, '形式が不正です');
  const raw = await request.text();
  if (raw.length > max) throw new Refused(413, 'データが大きすぎます');
  return raw;
}

const STALE = '別の画面でデータが更新されています。最新の内容を読み込みました。確認してもう一度実行してください。';

async function commit(request, env, { actor, ledger }) {
  const raw = await readBody(request, MAX_BODY);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: 'JSONが不正です' }, 400); }
  const ops = body?.ops;
  if (!Array.isArray(ops) || !ops.length || ops.length > MAX_OPS) return json({ error: '操作がありません' }, 400);

  const years = new Set();
  for (const o of ops) if (o?.kind === 'entry') {
    const y = String(o.op === 'create' ? o.data?.year : o.key).slice(0, 4);
    if (/^\d{4}$/.test(y)) years.add(y);
  }
  const { head, rows } = await loadLatest(env.DB, ledger, years);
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
    await insertRows(env.DB, ledger, out).run();
  } catch (e) {
    if (isDuplicate(e)) return json({ error: STALE, stale: true }, 409);
    throw e;
  }
  return json({ rows: out });
}

/** 書き出したファイルを、登録日時や履歴を保ったまま空の帳簿に取り込む。 */
async function importLog(request, env, { ledger }) {
  const raw = await readBody(request, MAX_IMPORT);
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
  try { await env.DB.batch(chunks.map((c) => insertRows(env.DB, ledger, c))); } catch (e) {
    // seq は1から始まるため、1件でも登録があれば必ず重複して全体が失敗する
    if (isDuplicate(e)) return json({ error: '帳簿にデータがあるため取り込めません。取り込めるのは空の帳簿だけです。' }, 409);
    throw e;
  }
  return json({ count: rows.length });
}

const exists = async (env, id) => id === ADMIN_LEDGER || (await listLedgers(env.DB)).some((l) => l.id === id);

async function handle(request, env) {
  const url = new URL(request.url);
  const who = await authenticate(request, env);
  if (!who.ok) return json({ error: who.error }, 403);
  const route = `${request.method} ${url.pathname}`, adminEmail = env.ADMIN_EMAIL?.trim().toLowerCase() ?? who.actor;

  if (route === 'GET /api/backup') {
    const now = jstNow(), id = Number(url.searchParams.get('ledger') ?? who.ledger ?? ADMIN_LEDGER);
    // 利用者は管理者も含めて自分の帳簿だけ。すべての帳簿を取得できるのは保存用のトークンだけ
    if (who.service ? !await exists(env, id) : id !== who.ledger) return json({ error: '取得できない帳簿です' }, 403);
    return json(await makeBackup(await allRows(env.DB, id), now), 200, { 'content-disposition': `attachment; filename="ledger-${now.slice(0, 10)}.json"` });
  }
  if (who.service) {
    // 番号だけを返す。何も登録していない帳簿は保存の対象にしない
    if (route === 'GET /api/ledgers') return json({ ledgers: (await listLedgers(env.DB, adminEmail)).filter((l) => l.count).map((l) => l.id) });
    return json({ error: 'サービストークンではバックアップの取得だけができます' }, 403);
  }
  if (request.method !== 'GET' && request.headers.get('origin') !== url.origin) return json({ error: '送信元が不正です' }, 403);

  if (route === 'GET /api/log') {
    const backup = await readStatus(env, who.ledger); // 控えより古いログを返さないよう先に読む
    return json({ rows: await allRows(env.DB, who.ledger), backup, user: { email: who.actor, ledger: who.ledger, admin: who.admin } });
  }
  if (route === 'POST /api/commit') return commit(request, env, who);
  if (route === 'POST /api/import') return importLog(request, env, who);
  if (['GET /api/ledgers', 'POST /api/ledgers', 'POST /api/backup'].includes(route)) {
    if (!who.admin) return json({ error: '管理者だけができる操作です' }, 403);
    if (route !== 'GET /api/ledgers') {
      const body = await request.json().catch(() => null);
      if (route === 'POST /api/ledgers') {
        const error = await saveLedger(env.DB, body, adminEmail);
        if (error) return json({ error }, 422);
      } else {
        const id = body?.ledger ?? who.ledger, reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
        if (!await exists(env, id)) return json({ error: '帳簿が見つかりません' }, 404);
        return json({ backup: await runBackup(env, id, reason) });
      }
    }
    // 帳簿の内容は返さない
    const list = await listLedgers(env.DB, adminEmail);
    return json({ ledgers: await Promise.all(list.map(async (l) => ({ ...l, backup: await readStatus(env, l.id) }))) });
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
      if (e instanceof Refused) res = json({ error: e.message }, e.status);
      else {
        console.error(JSON.stringify({ message: 'request failed', path: new URL(request.url).pathname, error: String(e?.message ?? e) }));
        res = json({ error: 'サーバーでエラーが発生しました。登録できたか画面を再読込して確認してください。' }, 500);
      }
    }
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(SECURITY)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  },
  async scheduled(_event, env) {
    // 失敗時は例外のまま終わらせ、Cronの実行履歴に失敗として残す
    await backupAll(env);
  },
};

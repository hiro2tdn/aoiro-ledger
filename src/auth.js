import { createRemoteJWKSet, jwtVerify } from 'jose';

/**
 * アプリのアドレスと接続先の組み合わせが食い違っていないか。
 * `--env test` を付け忘れてテスト用アプリに本番のデータベースをつないだ場合や、その逆を止める。
 */
export function wrongEnv(hostname, env) {
  if (['localhost', '127.0.0.1'].includes(hostname)) return false;
  return hostname.startsWith('aoiro-ledger-test.') !== (env.APP_ENV === 'test');
}

const keySets = new Map(); // 公開鍵のキャッシュ(利用者の情報は持たない)

/**
 * Cloudflare Access が付けるJWTを検証する。設定不足・検証失敗はすべて拒否する。
 * 例外は localhost での実行時だけ(.dev.vars の LOCAL_NO_AUTH=1)。
 */
export async function authenticate(request, env) {
  if (env.LOCAL_NO_AUTH === '1' && ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname)) return { ok: true, actor: 'local' };
  const { TEAM_DOMAIN, POLICY_AUD, ALLOWED_EMAIL, BACKUP_CLIENT_ID } = env;
  if (!TEAM_DOMAIN || !POLICY_AUD || !ALLOWED_EMAIL) return { ok: false, error: 'Accessの設定(TEAM_DOMAIN / POLICY_AUD / ALLOWED_EMAIL)が未登録です' };
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return { ok: false, error: 'Cloudflare Accessを経由していません' };
  if (!keySets.has(TEAM_DOMAIN)) keySets.set(TEAM_DOMAIN, createRemoteJWKSet(new URL(`${TEAM_DOMAIN}/cdn-cgi/access/certs`)));
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keySets.get(TEAM_DOMAIN), { issuer: TEAM_DOMAIN, audience: POLICY_AUD }));
  } catch (e) {
    console.warn(JSON.stringify({ message: 'access jwt rejected', code: e?.code }));
    return { ok: false, error: '認証情報を確認できませんでした' };
  }
  const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : null;
  if (email && email === ALLOWED_EMAIL.trim().toLowerCase()) return { ok: true, actor: email };
  // NAS等からのバックアップ取得用サービストークン
  if (!email && BACKUP_CLIENT_ID && payload.common_name === BACKUP_CLIENT_ID) return { ok: true, service: true, actor: 'backup' };
  return { ok: false, error: 'このアカウントには利用権限がありません' };
}

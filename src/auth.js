import { createRemoteJWKSet, jwtVerify } from 'jose';
import { ADMIN_LEDGER, ledgerOf } from './ledgers.js';

const keySets = new Map(); // 公開鍵のキャッシュ(利用者の情報は持たない)

/**
 * Cloudflare Access が付けるJWTを検証する。設定不足・検証失敗はすべて拒否する。
 * ALLOWED_EMAIL の人が管理者。ほかの利用者は ledgers テーブルに登録された人だけで、使えるのは自分の帳簿だけ。
 * 例外は localhost での実行時だけ(.dev.vars の LOCAL_NO_AUTH=1)。
 */
export async function authenticate(request, env) {
  if (env.LOCAL_NO_AUTH === '1' && ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname)) return { ok: true, actor: 'local', admin: true, ledger: ADMIN_LEDGER };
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
  if (email && email === ALLOWED_EMAIL.trim().toLowerCase()) return { ok: true, actor: email, admin: true, ledger: ADMIN_LEDGER };
  const ledger = email && await ledgerOf(env.DB, email);
  if (ledger) return { ok: true, actor: email, admin: false, ledger };
  // Google Driveへの保存用サービストークン
  if (!email && BACKUP_CLIENT_ID && payload.common_name === BACKUP_CLIENT_ID) return { ok: true, service: true, actor: 'backup' };
  return { ok: false, error: 'このメールアドレスは利用者として登録されていないか、停止されています。アプリの管理者に確認してください。' };
}

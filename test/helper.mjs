import { execFileSync, spawn } from 'node:child_process';
import { ACCOUNTS } from '../public/shared/master.js';

/** 初期設定と同じ操作 */
export const setupOps = (y, scheme = '3wari') => [
  { kind: 'settings', op: 'create', data: { businessName: 'テスト商店' } }, { kind: 'year', op: 'create', key: String(y), data: { scheme } },
  ...ACCOUNTS.map((a) => ({ kind: 'account', op: 'create', key: a.code, data: a })),
];

const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
export const wr = (args) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: 'pipe', env });
/** 空のデータベースを dir に作って wrangler dev を起動し、止める関数を返す */
export async function startWorker(dir, port, vars) {
  wr(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', dir]);
  const proc = spawn('npx', ['wrangler', 'dev', '--port', String(port), '--persist-to', dir, '--test-scheduled', ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { detached: true, stdio: 'ignore', env });
  const stop = () => { try { process.kill(-proc.pid); } catch { /* 終了済み */ } };
  for (let i = 0; ; i++) {
    try { await fetch(`http://localhost:${port}`); return stop; } catch { if (i > 150) { stop(); throw new Error('wrangler dev が起動しません'); } await new Promise((r) => setTimeout(r, 200)); }
  }
}

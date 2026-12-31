// wrangler dev(workerd + ローカルD1/KV)に対する統合テスト
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { makeBackup } from '../public/shared/core.js';
import { setupOps } from './helper.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ledger-test-')), PORT = 18787, URL_ = `http://localhost:${PORT}`;
const wr = (args, opt = {}) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, ...opt });
let proc, jwks, key, team;

const token = (claims, { aud = 'aud1', k = key.privateKey } = {}) => new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(team).setAudience(aud).setIssuedAt().setExpirationTime('5m').sign(k);
const call = async (path, { jwt, body, origin = URL_, method } = {}) => {
  const res = await fetch(URL_ + path, { method: method ?? (body ? 'POST' : 'GET'), headers: { ...(jwt && { 'cf-access-jwt-assertion': jwt }), ...(body && { 'content-type': 'application/json', origin }) }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, get json() { return JSON.parse(text); } };
};

before(async () => {
  key = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(key.publicKey), kid: 'k1', alg: 'RS256' };
  jwks = createServer((_, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ keys: [jwk] })); });
  await new Promise((r) => jwks.listen(0, '127.0.0.1', r));
  team = `http://127.0.0.1:${jwks.address().port}`;
  wr(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', dir]);
  proc = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--persist-to', dir, '--test-scheduled', '--var', 'LOCAL_NO_AUTH:0', '--var', `TEAM_DOMAIN:${team}`, '--var', 'POLICY_AUD:aud1', '--var', 'ALLOWED_EMAIL:Me@Example.com', '--var', 'BACKUP_CLIENT_ID:nas.access'],
    { detached: true, stdio: 'ignore', env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
  for (let i = 0; ; i++) {
    try { await fetch(URL_); break; } catch { if (i > 150) throw new Error('wrangler dev が起動しません'); await new Promise((r) => setTimeout(r, 200)); }
  }
}, { timeout: 60000 });
after(() => { try { process.kill(-proc.pid); } catch { /* 終了済み */ } jwks?.close(); rmSync(dir, { recursive: true, force: true }); });

const sale = (amount) => ({ kind: 'entry', op: 'create', data: { year: 2027, date: '2027-01-05', source: null, description: "O'Reilly \"引用\"\n改行", partner: '甲社', lines: [{ side: 'D', account: '104', amount, tax: 'none' }, { side: 'C', account: '401', amount, tax: 'none' }] } });

test('認証: 本人以外は静的ファイルも含めて拒否する', async () => {
  const other = await generateKeyPair('RS256');
  for (const p of ['/', '/app.js', '/api/log', '/api/backup']) assert.equal((await call(p)).status, 403, p);
  for (const jwt of [await token({ email: 'other@example.com' }), await token({ email: 'me@example.com' }, { aud: 'x' }), await token({ email: 'me@example.com' }, { k: other.privateKey }), await token({ common_name: 'x.access' }), 'junk']) {
    assert.equal((await call('/api/log', { jwt })).status, 403);
  }
  const jwt = await token({ email: 'me@example.com' }), page = await call('/', { jwt });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
});

test('利用者ごとの帳簿: 自分の帳簿だけを読み書きでき、管理者の操作はできない', async () => {
  const boss = await token({ email: 'me@example.com' }), a = await token({ email: 'a@example.com' }), b = await token({ email: 'b@example.com' }), svc = await token({ common_name: 'nas.access' });
  const users = (body, jwt = boss) => call('/api/ledgers', { jwt, body });
  assert.equal((await call('/api/log', { jwt: a })).status, 403); // 登録前
  assert.equal((await users({ email: ' A@Example.com ' })).status, 200);
  const added = await users({ email: 'b@example.com' });
  assert.deepEqual(added.json.ledgers.map((l) => [l.id, l.email, l.count]), [[1, 'me@example.com', 0], [2, 'a@example.com', 0], [3, 'b@example.com', 0]]);
  for (const bad of [{ email: 'a@example.com' }, { email: 'me@example.com' }, { email: 'x' }, {}, { id: 1, active: false }, { id: 99, active: false }, { id: 3, email: 'a@example.com' }]) assert.equal((await users(bad)).status, 422, JSON.stringify(bad));

  // 同じ番号・同じ年度でも、互いに影響しない
  const commit = (jwt, baseSeq, ops) => call('/api/commit', { jwt, body: { baseSeq, ops } });
  const initA = await commit(a, 0, setupOps(2027)), n = initA.json.rows.length;
  assert.equal(initA.status, 200, initA.text);
  assert.equal((await commit(b, 0, setupOps(2027))).status, 200);
  assert.equal((await commit(a, n, [sale(111)])).json.rows[0].key, '2027-0001');
  assert.equal((await commit(b, n, [sale(222)])).json.rows[0].key, '2027-0001');
  assert.equal((await commit(a, n + 1, [{ kind: 'entry', op: 'delete', key: '2027-0001', reason: '重複' }])).status, 200);
  const log = async (jwt) => (await call('/api/log', { jwt })).json, la = await log(a), lb = await log(b);
  assert.deepEqual([la.rows.length, lb.rows.length, (await log(boss)).rows.length], [n + 2, n + 1, 0]);
  assert.ok(la.rows.every((r) => r.actor === 'a@example.com') && lb.rows.every((r) => r.actor === 'b@example.com'));
  assert.deepEqual([la.user, (await log(boss)).user.admin], [{ email: 'a@example.com', ledger: 2, admin: false }, true]);

  // ほかの帳簿と管理者の操作は、番号を指定しても拒否する。管理者も画面用のAPIではほかの帳簿を取得できない
  assert.deepEqual((await call('/api/backup', { jwt: a })).json.rows, la.rows);
  for (const [jwt, path] of [[a, '/api/backup?ledger=1'], [a, '/api/backup?ledger=3'], [a, '/api/ledgers'], [boss, '/api/backup?ledger=2'], [svc, '/api/backup?ledger=99'], [svc, '/api/backup?ledger=2.5']]) assert.equal((await call(path, { jwt })).status, 403, path);
  for (const [path, body] of [['/api/ledgers', { email: 'c@example.com' }], ['/api/ledgers', { id: 3, active: false }], ['/api/backup', { ledger: 2 }], ['/api/backup', { ledger: 3, reason: 'x' }]]) {
    assert.equal((await call(path, { jwt: a, body })).status, 403, path);
    assert.equal((await call(path, { jwt: svc, body })).status, 403, path);
  }
  assert.ok(!(await call('/api/ledgers', { jwt: boss })).text.includes('O\'Reilly'));

  // 保存用のトークンは全帳簿を取得できる。Cronは帳簿ごとに保存する
  assert.equal((await call('/api/ledgers', { jwt: svc })).text, '{"ledgers":[2,3]}'); // pull-backup.sh の読み取りと一致
  assert.deepEqual((await call('/api/backup?ledger=3', { jwt: svc })).json.rows, lb.rows);
  assert.equal((await fetch(`${URL_}/__scheduled?cron=15+18+*+*+*`)).status, 200);
  const [, s2, s3] = (await call('/api/ledgers', { jwt: boss })).json.ledgers.map((l) => l.backup);
  assert.deepEqual([s2.seq, s3.seq], [n + 2, n + 1]);
  assert.match(s2.key, /^ledgers\/2\/backups\//);
  assert.equal((await log(b)).backup.key, s3.key);
  assert.equal((await call('/api/backup', { jwt: boss, body: { ledger: 2, reason: 'ブラウザの控えだけの不一致' } })).json.backup.resets.length, 1);
  assert.equal((await log(b)).backup.resets.length, 0);

  // 取り込みは、ほかの帳簿にデータがあっても自分の帳簿が空ならできる
  await users({ email: 'c@example.com' });
  const c = await token({ email: 'c@example.com' });
  assert.equal((await call('/api/import', { jwt: a, body: await makeBackup(lb.rows, 'x') })).status, 409);
  assert.equal((await call('/api/import', { jwt: c, body: await makeBackup(lb.rows, 'x') })).status, 200);
  assert.deepEqual((await log(c)).rows, lb.rows);

  // 停止・アドレスの変更
  await users({ id: 3, active: false });
  assert.equal((await call('/api/log', { jwt: b })).status, 403);
  await users({ id: 3, active: true });
  await users({ id: 3, email: 'b2@example.com' });
  assert.equal((await call('/api/log', { jwt: b })).status, 403);
  assert.deepEqual((await log(await token({ email: 'b2@example.com' }))).rows, lb.rows);

  // 正本の変更・削除はできず、SQLでの復元は番号を指定した帳簿だけに入る
  const sql = (...x) => wr(['d1', 'execute', 'DB', '--local', '--persist-to', dir, ...x]);
  assert.throws(() => sql('--command', 'DELETE FROM log WHERE ledger = 2'), (e) => /append-only/.test(e.stdout + e.stderr));
  assert.throws(() => sql('--command', "UPDATE log SET reason = 'x' WHERE ledger = 2"), (e) => /append-only/.test(e.stdout + e.stderr));
  await users({ email: 'd@example.com' });
  const file = join(dir, 'u.json'), out = join(dir, 'u.sql');
  writeFileSync(file, JSON.stringify(await makeBackup(la.rows, 'x')));
  execFileSync('node', ['scripts/restore.mjs', file, out, '5']);
  sql('--file', out);
  assert.deepEqual((await log(await token({ email: 'd@example.com' }))).rows, la.rows);
});

test('登録・競合・検証・バックアップ・復元', async () => {
  const jwt = await token({ email: 'me@example.com' }), svc = await token({ common_name: 'nas.access' });
  const commit = (baseSeq, ops, o = {}) => call('/api/commit', { jwt, body: { baseSeq, ops }, ...o });
  assert.equal((await commit(0, setupOps(2027), { origin: 'https://evil.example' })).status, 403);
  const init = await commit(0, setupOps(2027));
  assert.equal(init.status, 200, init.text);
  const n = init.json.rows.length;
  assert.equal(init.json.rows[0].actor, 'me@example.com');

  // 同時に送っても、同じ番号で二重に登録されない
  const rs = await Promise.all([1, 2, 3].map((x) => commit(n, [sale(x * 100)])));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
  // 途中に不正があれば全体を取り消す
  const bad = sale(5); bad.data.lines[1].amount = 6;
  assert.equal((await commit(n + 1, [sale(700), bad])).status, 422);
  assert.equal((await commit(n + 1, [sale(700)])).status, 200);
  const upd = await commit(n + 2, [{ ...sale(800), op: 'update', key: '2027-0002', reason: '誤り' }, { kind: 'entry', op: 'delete', key: '2027-0001', reason: '重複' }]);
  assert.equal(upd.status, 200, upd.text);
  const log = (await call('/api/log', { jwt })).json;
  assert.equal(log.rows.length, n + 4);
  assert.equal(log.backup.seq, 0);

  // サービストークンはバックアップの取得だけ
  assert.equal((await call('/api/log', { jwt: svc })).status, 403);
  assert.equal((await call('/api/commit', { jwt: svc, body: { baseSeq: n + 4, ops: [sale(1)] } })).status, 403);
  const bk = await call('/api/backup', { jwt: svc });
  assert.equal(bk.status, 200);
  assert.ok(bk.text.startsWith('{"format":"aoiro-ledger-backup"')); // pull-backup.sh の判定と一致
  assert.deepEqual(bk.json.rows, log.rows);

  // Cronで保存し、変更がなければ増やさない
  const cron = () => fetch(`${URL_}/__scheduled?cron=15+18+*+*+*`);
  assert.equal((await cron()).status, 200);
  const s1 = (await call('/api/log', { jwt })).json.backup;
  assert.equal(s1.seq, n + 4);
  await cron();
  const s2 = (await call('/api/log', { jwt })).json.backup;
  assert.deepEqual([s2.key, s2.savedAt], [s1.key, s1.savedAt]);
  await commit(n + 4, [sale(900)]);
  assert.notEqual((await call('/api/backup', { jwt, body: {} })).json.backup.key, s1.key);

  // 指紋導入前の状態からは、保存済みのバックアップを控えにする
  const kv = (...a) => wr(['kv', 'key', ...a, '--binding', 'BACKUP', '--local', '--persist-to', dir]);
  const backup = async (body = {}) => (await call('/api/backup', { jwt, body })).json.backup;
  const good = await backup(), { hash: _h, mismatch: _m, resets: _r, ...legacy } = good;
  kv('put', 'status.json', JSON.stringify(legacy));
  assert.deepEqual([(await backup()).mismatch, (await backup()).hash], [null, good.hash]);
  kv('put', 'status.json', JSON.stringify(legacy));
  // トリガーを外した直接の書き換えを検出し、理由を付けて解除するまで警告を残す
  wr(['d1', 'execute', 'DB', '--local', '--persist-to', dir, '--command', "DROP TRIGGER log_no_update; UPDATE log SET at = '2020-01-01T00:00:00+09:00' WHERE ledger = 1 AND seq = 1"]);
  const bad1 = await backup();
  assert.deepEqual([bad1.mismatch.seq, bad1.mismatch.hash, bad1.mismatch.key], [good.seq, good.hash, good.key]);
  assert.notEqual(bad1.key, good.key);
  assert.equal((await backup()).mismatch.hash, good.hash);
  assert.notEqual((await cron()).status, 200);
  const fixed = await backup({ reason: 'テスト' });
  assert.deepEqual([fixed.mismatch, fixed.resets.length, fixed.resets[0].reason], [null, 1, 'テスト']);
  assert.equal((await cron()).status, 200);

  // 取り込みは空の帳簿だけ。壊れたファイルは拒否する
  const imp = (body, o = {}) => call('/api/import', { jwt, body, ...o });
  assert.equal((await imp(bk.json)).status, 409);
  assert.equal((await imp({ ...bk.json, hash: 'x' })).status, 422);
  assert.equal((await imp(bk.json, { jwt: svc })).status, 403);
  wr(['d1', 'execute', 'DB', '--local', '--persist-to', dir, '--command', 'DROP TRIGGER log_no_delete; DELETE FROM log WHERE ledger = 1']);
  // 分割されても順序と内容が保たれる
  const many = structuredClone(bk.json.rows), last = many.find((r) => r.kind === 'entry');
  for (let i = 0; i < 2500; i++) many.push({ ...last, seq: many.length + 1, key: `2027-${1000 + i}` });
  const big = await makeBackup(many, 'x');
  const done = await imp(big);
  assert.deepEqual([done.status, done.json.count], [200, many.length], done.text);
  assert.deepEqual((await call('/api/log', { jwt })).json.rows, many);

  // 復元の往復
  const file = join(dir, 'b.json'), sql = join(dir, 'r.sql'), dir2 = join(dir, 'restored');
  writeFileSync(file, bk.text);
  assert.match(execFileSync('node', ['scripts/verify-backup.mjs', file], { encoding: 'utf8' }), /OK .*操作ログ/);
  execFileSync('node', ['scripts/restore.mjs', file, sql]);
  const at = ['DB', '--local', '--persist-to', dir2];
  wr(['d1', 'migrations', 'apply', ...at]);
  wr(['d1', 'execute', ...at, '--file', sql]);
  const got = JSON.parse(wr(['d1', 'execute', ...at, '--json', '--command', 'SELECT * FROM log ORDER BY seq']))[0].results;
  assert.deepEqual(got, bk.json.rows.map((r) => ({ ledger: 1, ...r })));
  // 正本の変更・削除と、データがある場所への再復元はできない
  for (const c of ["UPDATE log SET reason = 'x' WHERE seq = 1", 'DELETE FROM log WHERE seq = 1']) assert.throws(() => wr(['d1', 'execute', ...at, '--command', c]), (e) => /append-only/.test(e.stdout + e.stderr));
  assert.throws(() => wr(['d1', 'execute', ...at, '--file', sql]));
});

test('テーブルの作り直し: これまでの操作ログを、帳簿1としてそのまま引き継ぐ', () => {
  const at = ['DB', '--local', '--persist-to', join(dir, 'migrate')], run = (...x) => wr(['d1', 'execute', ...at, ...x]);
  run('--file', 'migrations/0001_init.sql');
  run('--command', `INSERT INTO log VALUES (1, 't1', 'me', 'settings', 'main', 1, 'create', '', '{"businessName":"見本"}'), (2, 't2', 'me', 'settings', 'main', 2, 'update', 'O''Reilly', '{}')`);
  const rows = () => JSON.parse(run('--json', '--command', 'SELECT * FROM log ORDER BY seq'))[0].results, before = rows();
  run('--file', 'migrations/0002_ledgers.sql');
  assert.equal(before.length, 2);
  assert.deepEqual(rows(), before.map((r) => ({ ledger: 1, ...r })));
  assert.throws(() => run('--command', 'DELETE FROM log'), (e) => /append-only/.test(e.stdout + e.stderr));
});

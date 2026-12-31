import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { LOG_COLS, makeBackup } from '../public/shared/core.js';

const src = readFileSync(new URL('../scripts/google-drive-backup.gs', import.meta.url), 'utf8');
const row = (seq) => ({ seq, at: '2027-01-01T10:00:00+09:00', actor: 't', kind: 'settings', key: 'main', rev: seq, op: seq === 1 ? 'create' : 'update', reason: '', data: `{"businessName":"見本${seq}"}` });

/** Google Apps Scriptの代わり */
function gas(reply, ledgers = [1]) {
  const props = { LEDGER_URL: 'https://ledger.example/', CF_ACCESS_CLIENT_ID: 'id', CF_ACCESS_CLIENT_SECRET: 'secret' }, files = [], triggers = [], calls = [];
  let folder = null, n = 0;
  const makeFolder = () => (folder = {
    getId: () => 'F', isTrashed: () => false, createFile: (blob) => files.push({ name: blob.name, text: Buffer.from(blob.getBytes()).toString() }),
    getFilesByName: (name) => ({ hasNext: () => files.some((f) => f.name === name) }),
  });
  const builder = { timeBased: () => builder, onMonthDay: () => builder, atHour: () => builder, inTimezone: () => builder, create: () => triggers.push({ getHandlerFunction: () => 'backup' }) };
  const ctx = vm.createContext({
    console: { log() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, setProperties: (o) => Object.assign(props, o) }) },
    UrlFetchApp: { fetch: (url, o) => { calls.push({ url, o }); const [code, text] = url.endsWith('/api/ledgers') ? [200, JSON.stringify({ ledgers })] : reply(url); return { getResponseCode: () => code, getBlob: () => ({ getBytes: () => [...new Int8Array(Buffer.from(text))], setName(name) { this.name = name; return this; } }) }; } },
    DriveApp: { getFolderById: () => { if (!folder) throw new Error('none'); return folder; }, createFolder: makeFolder },
    ScriptApp: { getProjectTriggers: () => [...triggers], deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1), newTrigger: () => builder },
    Utilities: { formatDate: () => `20270101-04000${n++}` },
  });
  vm.runInContext(src, ctx);
  return { ctx, props, files, triggers, calls };
}

test('Google Driveへの保存: 変更があったときだけ保存し、毎月の実行は1つだけ登録する', async () => {
  let rows = [row(1)], text = JSON.stringify(await makeBackup(rows, 'x'));
  const g = gas(() => [200, text]);
  g.ctx.setup(); g.ctx.setup();
  assert.equal(g.files.length, 1);
  assert.equal(g.files[0].text, text);
  assert.equal(g.triggers.length, 1);
  assert.equal(g.calls[1].url, 'https://ledger.example/api/backup?ledger=1');
  assert.equal(g.calls[0].o.headers['CF-Access-Client-Secret'], 'secret');
  rows = [row(1), row(2)]; text = JSON.stringify(await makeBackup(rows, 'x'));
  g.ctx.backup();
  assert.equal(g.files.length, 2);
  g.files.pop();
  g.ctx.backup(); // 前回のファイルが消されていれば、もう一度保存する
  assert.equal(g.files.length, 2);
  assert.equal(vm.runInContext('LOG_COLS.join()', g.ctx), LOG_COLS.join());
});

test('Google Driveへの保存: 指紋の計算がアプリと同じ', () => {
  const g = gas(() => [200, '']);
  for (const n of [0, 1, 2, 18, 19, 21, 22, 54, 55, 56, 63, 64, 65, 1000, 200000]) {
    const s = 'a'.repeat(n) + (n % 2 ? '株式会社見本😀〜' : '');
    assert.equal(g.ctx.sha256(s), createHash('sha256').update(s, 'utf8').digest('hex'), String(n));
  }
});

test('Google Driveへの保存: 拒否・ログイン画面・破損は保存せず失敗にする', async () => {
  const good = await makeBackup([row(1)], 'x');
  for (const reply of [[403, '{}'], [302, ''], [200, '<html>'], [200, '{}'], [200, JSON.stringify({ ...good, rows: [row(2)] })], [200, JSON.stringify({ ...good, count: 2 })]]) {
    const g = gas(() => reply);
    assert.throws(() => g.ctx.setup());
    assert.deepEqual([g.files.length, g.triggers.length], [0, 0]);
  }
  const g = gas(() => [200, JSON.stringify(good)]);
  g.props.CF_ACCESS_CLIENT_SECRET = '';
  assert.throws(() => g.ctx.backup(), /CF_ACCESS_CLIENT_SECRET/);
});

test('Google Driveへの保存: 帳簿ごとに分け、1つが失敗しても残りを保存する', async () => {
  const text = async (n) => JSON.stringify(await makeBackup(Array.from({ length: n }, (_, i) => row(i + 1)), 'x'));
  const t1 = await text(1), t3 = await text(3), g = gas((url) => (url.endsWith('=1') ? [200, t1] : url.endsWith('=3') ? [200, t3] : [500, '']), [1, 2, 3]);
  assert.throws(() => g.ctx.backup(), /帳簿2/);
  assert.deepEqual(g.files.map((f) => f.text), [t1, t3]);
  assert.match(g.files[0].name, /^ledger-\d{8}-/);
  assert.match(g.files[1].name, /^ledger-3-/);
  assert.throws(() => g.ctx.backup(), /帳簿2/);
  assert.equal(g.files.length, 2); // 変更がない帳簿は増やさない
});

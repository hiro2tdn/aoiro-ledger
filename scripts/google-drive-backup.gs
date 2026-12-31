// 帳簿の全データを毎月Google Driveに保存する。Google Apps Scriptに貼り付けて使う。
// 設定の手順は「バックアップ・復元手順」の「2. 外部への自動保存の設定」にある。
// 必要なスクリプト プロパティ: LEDGER_URL, CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET
const FOLDER_NAME = '青色帳簿バックアップ';
const LOG_COLS = ['seq', 'at', 'actor', 'kind', 'key', 'rev', 'op', 'reason', 'data'];

/** 最初に1回だけ手動で実行する。すぐに1回保存し、成功したら毎月1日の実行を登録する。 */
function setup() {
  backup();
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === 'backup').forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('backup').timeBased().onMonthDay(1).atHour(4).inTimezone('Asia/Tokyo').create();
  console.log('毎月1日4時台の自動保存を登録しました');
}

/** 失敗したときは例外で終わる。Googleから失敗の通知メールが届く。 */
function backup() {
  const props = PropertiesService.getScriptProperties();
  const need = (k) => { const v = (props.getProperty(k) || '').trim(); if (!v) throw new Error(`スクリプト プロパティ ${k} が未設定です`); return v; };
  const url = need('LEDGER_URL').replace(/\/+$/, '');
  if (!/^https:\/\//.test(url)) throw new Error('LEDGER_URL は https:// で始まるアドレスにしてください');
  const res = UrlFetchApp.fetch(`${url}/api/backup`, {
    headers: { 'CF-Access-Client-Id': need('CF_ACCESS_CLIENT_ID'), 'CF-Access-Client-Secret': need('CF_ACCESS_CLIENT_SECRET') },
    followRedirects: false, muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error(`取得できませんでした(HTTP ${res.getResponseCode()})。トークンの期限とAccessのポリシーを確認してください`);
  const text = res.getContentText('UTF-8'), hash = verify(text);

  let folder = null;
  try { folder = DriveApp.getFolderById(props.getProperty('FOLDER_ID')); } catch (e) { /* 初回、または削除された */ }
  if (!folder || folder.isTrashed()) {
    folder = DriveApp.createFolder(FOLDER_NAME);
    props.setProperty('FOLDER_ID', folder.getId());
  }
  // 内容が前回と同じで、前回のファイルが残っていれば、新しいファイルは作らない
  const last = props.getProperty('LAST_NAME');
  if (last && props.getProperty('LAST_HASH') === hash && folder.getFilesByName(last).hasNext()) { console.log(`変更なし(最新: ${last})`); return; }
  const name = `ledger-${Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd-HHmmss')}.json`;
  folder.createFile(name, text, 'application/json');
  props.setProperties({ LAST_NAME: name, LAST_HASH: hash });
  console.log(`保存しました: ${name}`);
}

/** 件数と指紋(SHA-256)を確かめ、途中で切れたデータやログイン画面を保存しないようにする。指紋を返す。 */
function verify(text) {
  let b;
  try { b = JSON.parse(text); } catch (e) { throw new Error('取得した内容がバックアップではありません'); }
  if (!b || b.format !== 'aoiro-ledger-backup' || !Array.isArray(b.rows)) throw new Error('取得した内容がバックアップではありません');
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(b.rows.map((r) => LOG_COLS.map((c) => r[c]))), Utilities.Charset.UTF_8);
  const hash = bytes.map((n) => (n & 255).toString(16).padStart(2, '0')).join('');
  if (b.count !== b.rows.length || b.hash !== hash) throw new Error('取得したバックアップが壊れています');
  return hash;
}

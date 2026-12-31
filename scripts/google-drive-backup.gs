// すべての利用者の帳簿の全データを毎月Google Driveに保存する。Google Apps Scriptに貼り付けて使う。
// 設定の手順はREADME.mdの「Google Driveへの自動保存」にある。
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
  const fetchFile = (path) => {
    const res = UrlFetchApp.fetch(url + path, {
      headers: { 'CF-Access-Client-Id': need('CF_ACCESS_CLIENT_ID'), 'CF-Access-Client-Secret': need('CF_ACCESS_CLIENT_SECRET') },
      followRedirects: false, muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) throw new Error(`取得できませんでした(HTTP ${res.getResponseCode()})。トークンの期限とAccessのポリシーを確認してください`);
    return res.getBlob();
  };
  let ids;
  try { ids = JSON.parse(utf8(fetchFile('/api/ledgers').getBytes())).ledgers; } catch (e) { throw new Error(`帳簿の一覧を取得できませんでした: ${e.message}`); }
  if (!Array.isArray(ids) || !ids.length || !ids.every((id) => Number.isInteger(id))) throw new Error('帳簿の一覧の形式が違います');

  let folder = null;
  try { folder = DriveApp.getFolderById(props.getProperty('FOLDER_ID')); } catch (e) { /* 初回、または削除された */ }
  if (!folder || folder.isTrashed()) {
    folder = DriveApp.createFolder(FOLDER_NAME);
    props.setProperty('FOLDER_ID', folder.getId());
  }
  // 1つの帳簿が失敗しても残りを保存し、最後に失敗を知らせる
  const failed = [], now = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd-HHmmss');
  for (const id of ids) try { save(props, folder, id, fetchFile(`/api/backup?ledger=${id}`), now); } catch (e) { failed.push(`帳簿${id}: ${e.message}`); }
  if (failed.length) throw new Error(failed.join(' / '));
}

/** 1つの帳簿を保存する。帳簿1のファイル名と控えの名前には番号を付けない。 */
function save(props, folder, id, blob, now) {
  const hash = verify(blob.getBytes()), no = id === 1 ? '' : `${id}-`, key = id === 1 ? '' : `_${id}`;
  // 内容が前回と同じで、前回のファイルが残っていれば、新しいファイルは作らない
  const last = props.getProperty(`LAST_NAME${key}`);
  if (last && props.getProperty(`LAST_HASH${key}`) === hash && folder.getFilesByName(last).hasNext()) { console.log(`変更なし(最新: ${last})`); return; }
  const name = `ledger-${no}${now}.json`;
  folder.createFile(blob.setName(name)); // 受け取った内容をそのまま保存する
  props.setProperties({ [`LAST_NAME${key}`]: name, [`LAST_HASH${key}`]: hash });
  console.log(`保存しました: ${name}`);
}

/**
 * 件数と指紋(SHA-256)を確かめ、途中で切れたデータやログイン画面を保存しないようにする。指紋を返す。
 * アプリと同じ結果になるよう、文字の変換と指紋の計算にGoogleの機能を使わない。
 */
function verify(bytes) {
  let b;
  try { b = JSON.parse(utf8(bytes)); } catch (e) { throw new Error('取得した内容がバックアップではありません'); }
  if (!b || b.format !== 'aoiro-ledger-backup' || !Array.isArray(b.rows)) throw new Error('取得した内容がバックアップではありません');
  if (b.count !== b.rows.length) throw new Error(`取得したバックアップの件数が合いません(記載 ${b.count} / 実際 ${b.rows.length})`);
  const hash = sha256(JSON.stringify(b.rows.map((r) => LOG_COLS.map((c) => r[c]))));
  if (b.hash !== hash) throw new Error(`取得したバックアップの指紋が合いません(記載 ${String(b.hash).slice(0, 8)} / 計算 ${hash.slice(0, 8)} / ${b.count}件 / ${bytes.length}バイト)`);
  return hash;
}

const utf8 = (bytes) => decodeURIComponent(bytes.map((n) => `%${hex(n & 255, 2)}`).join(''));
const hex = (n, width) => n.toString(16).padStart(width, '0');

/** 文字列(UTF-8)のSHA-256 */
function sha256(str) {
  const s = unescape(encodeURIComponent(str)), len = s.length, words = new Uint32Array((((len + 8) >> 6) + 1) * 16);
  for (let i = 0; i < len; i++) words[i >> 2] |= s.charCodeAt(i) << (24 - (i % 4) * 8);
  words[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
  words[words.length - 2] = Math.floor(len / 0x20000000);
  words[words.length - 1] = len << 3;
  // 定数は、小さい素数の平方根・立方根の小数部分の先頭32ビット
  const h = [], k = [], frac = (x) => ((x - Math.floor(x)) * 0x100000000) | 0;
  for (let n = 2; k.length < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
    if (prime) { if (h.length < 8) h.push(frac(Math.sqrt(n))); k.push(frac(Math.cbrt(n))); }
  }
  const rot = (x, n) => (x >>> n) | (x << (32 - n)), w = new Int32Array(64);
  for (let p = 0; p < words.length; p += 16) {
    let [a, b, c, d, e, f, g, z] = h;
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = words[p + i];
      else {
        const x = w[i - 15], y = w[i - 2];
        w[i] = w[i - 16] + (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) + w[i - 7] + (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10));
      }
      const t1 = (z + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      z = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, z].forEach((v, i) => { h[i] = (h[i] + v) | 0; });
  }
  return h.map((v) => hex(v >>> 0, 8)).join('');
}

#!/bin/sh
# NAS・PCなどCloudflare外へバックアップを取得する。cron等で毎日実行する。
# 必要な環境変数: LEDGER_URL, CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET, BACKUP_DIR
set -eu
umask 077
: "${LEDGER_URL:?}" "${CF_ACCESS_CLIENT_ID:?}" "${CF_ACCESS_CLIENT_SECRET:?}" "${BACKUP_DIR:?}"
mkdir -p "$BACKUP_DIR"
tmp=$(mktemp "$BACKUP_DIR/.partial.XXXXXX")
trap 'rm -f "$tmp"' EXIT
# 認証ヘッダーはプロセス一覧に出ないよう標準入力で渡す
get() {
  printf 'header = "CF-Access-Client-Id: %s"\nheader = "CF-Access-Client-Secret: %s"\n' "$CF_ACCESS_CLIENT_ID" "$CF_ACCESS_CLIENT_SECRET" |
    curl -fsS --retry 3 --config - -o "$tmp" "$LEDGER_URL$1"
}
# 帳簿の番号の一覧 {"ledgers":[1,2]}
get /api/ledgers
ids=$(sed -n 's/^{"ledgers":\[\([0-9,]*\)\]}$/\1/p' "$tmp" | tr ',' ' ')
[ -n "$ids" ] || { echo "帳簿の一覧を取得できません" >&2; exit 1; }
now=$(date +%Y%m%d-%H%M%S)
for id in $ids; do
  get "/api/backup?ledger=$id"
  # ログイン画面などのHTMLを保存しないよう形式を確認する
  head -c 64 "$tmp" | grep -q '"format":"aoiro-ledger-backup"' || { echo "取得した内容がバックアップではありません" >&2; exit 1; }
  # 帳簿1は番号を付けない
  if [ "$id" = 1 ]; then dest="$BACKUP_DIR/ledger-$now.json"; else dest="$BACKUP_DIR/ledger-$id-$now.json"; fi
  mv "$tmp" "$dest"
  echo "$dest"
done

-- 複数の利用者に対応する。log を帳簿番号の列を持つ形に作り直し、これまでの全行を帳簿1(管理者の帳簿)として引き継ぐ。
CREATE TABLE log_new (
  ledger INTEGER NOT NULL CHECK (ledger > 0),
  seq    INTEGER NOT NULL CHECK (seq > 0),
  at     TEXT NOT NULL,
  actor  TEXT NOT NULL,
  kind   TEXT NOT NULL CHECK (kind IN ('entry','account','year','asset','settings')),
  key    TEXT NOT NULL,
  rev    INTEGER NOT NULL CHECK (rev > 0),
  op     TEXT NOT NULL CHECK (op IN ('create','update','delete')),
  reason TEXT NOT NULL,
  data   TEXT NOT NULL CHECK (json_valid(data)),
  PRIMARY KEY (ledger, seq),
  UNIQUE (ledger, kind, key, rev)
);
INSERT INTO log_new (ledger, seq, at, actor, kind, key, rev, op, reason, data)
  SELECT 1, seq, at, actor, kind, key, rev, op, reason, data FROM log ORDER BY seq;
DROP TABLE log;
ALTER TABLE log_new RENAME TO log;

CREATE TRIGGER log_no_update BEFORE UPDATE ON log
BEGIN
  SELECT RAISE(ABORT, 'log is append-only');
END;

CREATE TRIGGER log_no_delete BEFORE DELETE ON log
BEGIN
  SELECT RAISE(ABORT, 'log is append-only');
END;

-- 管理者以外の利用者。id が帳簿番号。管理者(帳簿1)は ALLOWED_EMAIL で決まるため、ここには登録しない。
CREATE TABLE ledgers (
  id         INTEGER PRIMARY KEY CHECK (id > 1),
  email      TEXT NOT NULL UNIQUE,
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL
);

-- 利用者を消すと帳簿の持ち主が分からなくなるため、停止だけができる
CREATE TRIGGER ledgers_no_delete BEFORE DELETE ON ledgers
BEGIN
  SELECT RAISE(ABORT, 'ledgers cannot be deleted');
END;

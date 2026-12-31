-- 追記専用ログ。仕訳・科目・年度など全データの唯一の正本。
-- (kind, key) の rev が最大の行がその時点の最新状態を表す。
CREATE TABLE log (
  seq    INTEGER PRIMARY KEY CHECK (seq > 0),
  at     TEXT NOT NULL,
  actor  TEXT NOT NULL,
  kind   TEXT NOT NULL CHECK (kind IN ('entry','account','year','asset','settings')),
  key    TEXT NOT NULL,
  rev    INTEGER NOT NULL CHECK (rev > 0),
  op     TEXT NOT NULL CHECK (op IN ('create','update','delete')),
  reason TEXT NOT NULL,
  data   TEXT NOT NULL CHECK (json_valid(data)),
  UNIQUE (kind, key, rev)
);

CREATE TRIGGER log_no_update BEFORE UPDATE ON log
BEGIN
  SELECT RAISE(ABORT, 'log is append-only');
END;

CREATE TRIGGER log_no_delete BEFORE DELETE ON log
BEGIN
  SELECT RAISE(ABORT, 'log is append-only');
END;

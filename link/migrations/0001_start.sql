-- Times are milliseconds since 1970, days are 'YYYY-MM-DD' in UTC, and amounts are bytes.
CREATE TABLE codes (
  id INTEGER PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,            -- SHA-256 of the code. The code itself is nowhere.
  tag TEXT NOT NULL UNIQUE,             -- What TURN knows the code by. Means nothing.
  name TEXT NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  fields TEXT NOT NULL DEFAULT '{}',    -- JSON: whatever else the operator wants to know it by
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,             -- Only an unused code expires.
  revoked INTEGER,
  room TEXT UNIQUE,                     -- the sound server that has the code now
  used INTEGER,
  cap INTEGER NOT NULL,                 -- bytes in a period
  stopped INTEGER,
  issued INTEGER,                       -- the last credential
  since INTEGER,                        -- the first credential whose traffic may not have been counted
  checked INTEGER                       -- when its usage was last known
);
CREATE TABLE usage (
  code INTEGER NOT NULL,                -- 0: the whole account
  day TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (code, day)
) WITHOUT ROWID;
-- What it takes to revoke a credential. The password is not kept.
CREATE TABLE credentials (
  username TEXT PRIMARY KEY,
  code INTEGER NOT NULL,
  until INTEGER NOT NULL,
  ended INTEGER,                        -- when its code went to another room
  revoked INTEGER
) WITHOUT ROWID;
CREATE TABLE state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  stopped INTEGER,
  period TEXT,                          -- the first day of the period `total` belongs to
  total INTEGER NOT NULL DEFAULT 0,
  checked INTEGER
);
INSERT INTO state (id) VALUES (1);

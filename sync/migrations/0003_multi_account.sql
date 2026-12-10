CREATE TABLE accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_iterations INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

INSERT INTO accounts (id, username, password_salt, password_hash, password_iterations, created_at)
SELECT id, username, password_salt, password_hash, password_iterations, created_at FROM account;

INSERT INTO accounts (id, username, password_salt, password_hash, password_iterations, created_at)
SELECT 1, '__owner_pending__', '00000000000000000000000000000000',
  '0000000000000000000000000000000000000000000000000000000000000000', 100000, 0
WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE id = 1);

CREATE TABLE libraries (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  content TEXT CHECK (content IS NULL OR json_valid(content))
) STRICT;

INSERT INTO libraries (account_id, revision, content)
SELECT id, revision, content FROM library;

CREATE TRIGGER accounts_create_library AFTER INSERT ON accounts
BEGIN
  INSERT INTO libraries (account_id, revision, content) VALUES (new.id, 0, NULL);
END;

CREATE TABLE account_sessions (
  token_hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;

INSERT INTO account_sessions (token_hash, account_id, expires_at)
SELECT token_hash, account_id, expires_at FROM sessions;

CREATE INDEX account_sessions_expiry ON account_sessions(expires_at);

-- Keep owner writes from an older Worker visible until the new Worker is deployed.
CREATE TRIGGER legacy_library_to_owner AFTER UPDATE OF revision, content ON library
WHEN new.revision > (SELECT revision FROM libraries WHERE account_id = 1)
BEGIN
  UPDATE libraries SET revision = new.revision, content = new.content WHERE account_id = 1;
END;

-- Keep the old table current too, so a Worker rollback cannot restore stale owner data.
CREATE TRIGGER owner_library_to_legacy AFTER UPDATE OF revision, content ON libraries
WHEN new.account_id = 1 AND new.revision > (SELECT revision FROM library WHERE id = 1)
BEGIN
  UPDATE library SET revision = new.revision, content = new.content WHERE id = 1;
END;

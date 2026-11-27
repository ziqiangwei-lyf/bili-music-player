CREATE TABLE library (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  content TEXT CHECK (content IS NULL OR json_valid(content))
) STRICT;

INSERT INTO library (id, revision, content) VALUES (1, 0, NULL);

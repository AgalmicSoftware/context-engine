CREATE TABLE IF NOT EXISTS session_links (
  slug TEXT PRIMARY KEY NOT NULL,
  worker TEXT NOT NULL,
  sessionId TEXT NOT NULL,
  listed INTEGER NOT NULL CHECK (listed IN (0,1))
);
CREATE INDEX IF NOT EXISTS session_listed ON session_links(listed, slug);

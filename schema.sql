CREATE TABLE IF NOT EXISTS members (
  who TEXT PRIMARY KEY CHECK(who IN ('dad','mom')),
  challenge TEXT UNIQUE, until_ms INTEGER NOT NULL, session TEXT UNIQUE, expires INTEGER
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, author TEXT NOT NULL CHECK(author IN ('dad','mom','ai')),
  text TEXT NOT NULL, at INTEGER NOT NULL, nonce TEXT, reply_to INTEGER UNIQUE,
  lease INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
  UNIQUE(author,nonce)
);
CREATE INDEX IF NOT EXISTS processing ON messages(lease);
CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,author TEXT NOT NULL CHECK(author IN ('dad','mom')),
  text TEXT NOT NULL,at INTEGER NOT NULL,UNIQUE(author,text)
);
CREATE TABLE IF NOT EXISTS limits (kind TEXT PRIMARY KEY, bucket INTEGER NOT NULL, n INTEGER NOT NULL);

-- Keep image bytes out of text history, search and model context.
CREATE TABLE IF NOT EXISTS photos (
  author TEXT NOT NULL CHECK(author IN ('dad','mom')),nonce TEXT NOT NULL,
  jpeg TEXT NOT NULL,bytes INTEGER NOT NULL CHECK(bytes BETWEEN 0 AND 512000),
  at INTEGER NOT NULL,removed INTEGER,PRIMARY KEY(author,nonce)
);
CREATE INDEX IF NOT EXISTS photo_size ON photos(bytes);
CREATE INDEX IF NOT EXISTS photo_removals ON photos(removed DESC) WHERE removed IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS photo_message AFTER INSERT ON photos BEGIN
 INSERT INTO messages(author,nonce,text,at,done) VALUES(NEW.author,NEW.nonce,'',NEW.at,1);
END;
-- A separate single read-only seat. No phone number, no author role or write privileges.
CREATE TABLE IF NOT EXISTS family_viewer (
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  challenge TEXT UNIQUE, until_ms INTEGER NOT NULL, session TEXT UNIQUE, expires INTEGER
);

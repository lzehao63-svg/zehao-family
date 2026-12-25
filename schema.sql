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

-- Only synthesized phrases, no enrollment samples. Read through authorized messages only.
CREATE TABLE IF NOT EXISTS speech_bank (
 code TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE, topic TEXT NOT NULL,
 wav TEXT NOT NULL, seconds INTEGER NOT NULL CHECK(seconds BETWEEN 1 AND 20)
);
CREATE TABLE IF NOT EXISTS spoken (
 author TEXT NOT NULL CHECK(author IN ('dad','mom')), nonce TEXT NOT NULL,
 digest TEXT NOT NULL, wav TEXT NOT NULL, bytes INTEGER NOT NULL CHECK(bytes BETWEEN 8044 AND 800044),
 seconds INTEGER NOT NULL, transcript TEXT NOT NULL, at INTEGER NOT NULL,
 PRIMARY KEY(author,nonce)
);
CREATE TRIGGER IF NOT EXISTS spoken_message AFTER INSERT ON spoken BEGIN
 INSERT INTO messages(author,nonce,text,at,done) VALUES(NEW.author,NEW.nonce,NEW.transcript,NEW.at,NEW.transcript='语音消息');
END;
CREATE TABLE IF NOT EXISTS reply_audio (
 message_id INTEGER PRIMARY KEY REFERENCES messages(id), code TEXT NOT NULL REFERENCES speech_bank(code)
);
-- Calls never store audio or free-form transcripts. Short-lived replay protection and topic hints.
CREATE TABLE IF NOT EXISTS call_turn (
 token TEXT PRIMARY KEY, room TEXT NOT NULL, expires INTEGER NOT NULL, topic TEXT NOT NULL DEFAULT '', cue TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS turn_expiry ON call_turn(expires);
CREATE INDEX IF NOT EXISTS turn_lookup ON call_turn(room,expires);

-- Intermediate speech for a group reply. No enrollment audio or voice vector.
CREATE TABLE IF NOT EXISTS reply_render(
 message_id INTEGER PRIMARY KEY REFERENCES messages(id),
 pcm TEXT NOT NULL, bytes INTEGER NOT NULL CHECK(bytes BETWEEN 9600 AND 672000),
 seconds INTEGER NOT NULL CHECK(seconds BETWEEN 1 AND 14)
);
CREATE INDEX IF NOT EXISTS render_space ON reply_render(bytes);

-- Only preconfigured avatar thumbnails. No link to the family's chat or models.
CREATE TABLE IF NOT EXISTS family_portraits (
 person TEXT PRIMARY KEY CHECK(person IN ('ai','mom','dad')),
 sealed TEXT NOT NULL CHECK(length(sealed) BETWEEN 80 AND 180000)
);

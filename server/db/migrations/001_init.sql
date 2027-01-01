CREATE TABLE IF NOT EXISTS _migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  avatar_color TEXT NOT NULL DEFAULT '#3b6ea5',
  preferences_json TEXT NOT NULL DEFAULT '{"theme":"daylight-paper","fontFamily":"serif","fontSize":"md"}',
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chunk_progress (
  learner_id INTEGER NOT NULL,
  chapter_id TEXT NOT NULL,
  chunk_id TEXT NOT NULL,
  completed_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_seconds INTEGER NOT NULL DEFAULT 0,
  revisit_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (learner_id, chapter_id, chunk_id),
  FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sittings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id INTEGER NOT NULL,
  chapter_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reading' CHECK (status IN ('reading', 'reviewing', 'completed')),
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sittings_learner_chapter
  ON sittings (learner_id, chapter_id, status);

CREATE TABLE IF NOT EXISTS sitting_chunks (
  sitting_id INTEGER NOT NULL,
  chunk_id TEXT NOT NULL,
  completed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (sitting_id, chunk_id),
  FOREIGN KEY (sitting_id) REFERENCES sittings(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS review_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sitting_id INTEGER NOT NULL,
  learner_id INTEGER NOT NULL,
  chapter_id TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  summary_text TEXT,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  FOREIGN KEY (sitting_id) REFERENCES sittings(id) ON DELETE CASCADE,
  FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_review_sessions_learner
  ON review_sessions (learner_id, chapter_id, started_at DESC);

CREATE TABLE IF NOT EXISTS review_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('assistant', 'user')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (session_id) REFERENCES review_sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_review_messages_session
  ON review_messages (session_id, id ASC);

CREATE TABLE IF NOT EXISTS idea_assessments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  learner_id INTEGER NOT NULL,
  chapter_id TEXT NOT NULL,
  chunk_id TEXT NOT NULL,
  idea_index INTEGER NOT NULL,
  idea_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_yet_evidenced'
    CHECK (status IN ('demonstrated', 'partial', 'misconception', 'not_yet_evidenced')),
  reason TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (session_id, chunk_id, idea_index),
  FOREIGN KEY (session_id) REFERENCES review_sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_idea_assessments_learner_chapter
  ON idea_assessments (learner_id, chapter_id, chunk_id, idea_index, updated_at DESC);

CREATE TABLE IF NOT EXISTS chapter_quiz_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  learner_id INTEGER NOT NULL,
  chapter_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  total INTEGER NOT NULL,
  answers_json TEXT NOT NULL,
  coaching_json TEXT,
  completed_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_chapter_quiz_learner
  ON chapter_quiz_attempts (learner_id, chapter_id, completed_at DESC);

CREATE TABLE IF NOT EXISTS explore_more_progress (
  learner_id INTEGER NOT NULL,
  chapter_id TEXT NOT NULL,
  activity_index INTEGER NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (learner_id, chapter_id, activity_index),
  FOREIGN KEY (learner_id) REFERENCES learners(id) ON DELETE CASCADE
);

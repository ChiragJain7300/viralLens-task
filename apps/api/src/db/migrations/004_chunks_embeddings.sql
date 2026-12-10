ALTER TABLE documents ADD COLUMN normalized_name TEXT NOT NULL DEFAULT '';
ALTER TABLE documents ADD COLUMN error_message TEXT;
ALTER TABLE documents ADD COLUMN chunk_count INTEGER NOT NULL DEFAULT 0;

UPDATE documents SET normalized_name = LOWER(TRIM(name)) WHERE normalized_name = '';

CREATE INDEX IF NOT EXISTS idx_documents_user_norm_name
  ON documents(user_id, normalized_name);

CREATE TABLE IF NOT EXISTS chunks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  page INTEGER,
  heading TEXT,
  text TEXT NOT NULL,
  token_count INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chunks_document_id ON chunks(document_id, ord);
CREATE INDEX IF NOT EXISTS idx_chunks_user_id ON chunks(user_id);

CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  chunk_id UNINDEXED,
  document_id UNINDEXED,
  user_id UNINDEXED,
  heading,
  text
);

-- Keep FTS5 synchronized automatically on chunk insert and cascade/explicit delete.
CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(chunk_id, document_id, user_id, heading, text)
  VALUES (new.id, new.document_id, new.user_id, COALESCE(new.heading, ''), new.text);
END;

CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
  DELETE FROM chunks_fts WHERE chunk_id = old.id;
END;

CREATE TABLE IF NOT EXISTS embeddings (
  chunk_id TEXT PRIMARY KEY REFERENCES chunks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dims INTEGER NOT NULL,
  vector BLOB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_embeddings_user_id ON embeddings(user_id);

import type {DatabaseSync} from 'node:sqlite'

/**
 * Created after every migration rather than in one: a Drizzle migration that
 * rebuilds `search_docs` drops its triggers.
 */
const TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS search_docs_inserted AFTER INSERT ON search_docs BEGIN
  INSERT INTO search_fts (rowid, body, names) VALUES (new.rowid, new.body, new.names);
END;
CREATE TRIGGER IF NOT EXISTS search_docs_deleted AFTER DELETE ON search_docs BEGIN
  INSERT INTO search_fts (search_fts, rowid, body, names) VALUES ('delete', old.rowid, old.body, old.names);
END;
CREATE TRIGGER IF NOT EXISTS search_docs_updated AFTER UPDATE ON search_docs BEGIN
  INSERT INTO search_fts (search_fts, rowid, body, names) VALUES ('delete', old.rowid, old.body, old.names);
  INSERT INTO search_fts (rowid, body, names) VALUES (new.rowid, new.body, new.names);
END;
`

/** Does nothing in a database from before search, as tests open. */
export function keepSearchIndexInStep(client: DatabaseSync) {
  const indexed = client
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get('search_fts')

  if (indexed) client.exec(TRIGGERS)
}

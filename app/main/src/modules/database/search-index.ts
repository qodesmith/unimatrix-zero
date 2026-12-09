import type {DatabaseSync} from 'node:sqlite'

/**
 * Keep `search_fts` in step with `search_docs`, so a deleted Tree or Turn
 * leaves the index too. A Drizzle migration that rebuilds `search_docs` drops
 * its triggers, so these are created after every migration rather than in one.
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

var { createClient } = require('@libsql/client');

var _client = null;
var _migration = null;

function getClient() {
  if (!_client) {
    _client = createClient({
      url: process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  }
  return _client;
}

async function migrate() {
  // Alle API-Routen teilen sich diese Funktion. Nicht pro Request DDL und
  // zehn bereits fehlgeschlagene ALTER TABLEs an Turso schicken.
  if (!_migration) {
    _migration = migrateIfNeeded().catch(function(err) {
      _migration = null; // nach einem temporaeren Fehler spaeter neu versuchen
      throw err;
    });
  }
  return _migration;
}

async function migrateIfNeeded() {
  var db = getClient();
  // Eine Abfrage statt vieler Netzwerk-Roundtrips im Normalfall. Wenn spaeter
  // eine Migration dazukommt, hier das neue Feld/die neue Tabelle mit pruefen.
  var status = await db.execute(`
    SELECT
      (SELECT COUNT(*) FROM pragma_table_info('stores') WHERE name IN
        ('timer_seconds','timer_running','timer_started_at','checks_json','generation_state','generation_step','customer_token','drive_identity')) AS store_cols,
      (SELECT COUNT(*) FROM pragma_table_info('feedback') WHERE name IN
        ('team_text','designer_done')) AS feedback_cols,
      (SELECT COUNT(*) FROM pragma_table_info('store_images') WHERE name = 'blob_url') AS image_cols,
      (SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN
        ('stores','feedback','reference_stores','store_images','translations')) AS tables_count,
      (SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name IN
        ('idx_stores_share_token','idx_feedback_store','idx_ref_stores_category','idx_stores_customer_token')) AS indexes_count
  `);
  var row = status.rows[0];
  if (Number(row.store_cols) === 8 && Number(row.feedback_cols) === 2 &&
      Number(row.image_cols) === 1 && Number(row.tables_count) === 5 &&
      Number(row.indexes_count) === 4) return;
  return runMigrations();
}

async function runMigrations() {
  var db = getClient();
  await db.batch([
    {
      sql: `CREATE TABLE IF NOT EXISTS stores (
        id TEXT PRIMARY KEY,
        brand_name TEXT NOT NULL DEFAULT '',
        marketplace TEXT NOT NULL DEFAULT 'de',
        data TEXT NOT NULL,
        share_token TEXT UNIQUE,
        customer_token TEXT,
        drive_identity TEXT,
        page_count INTEGER DEFAULT 0,
        product_count INTEGER DEFAULT 0,
        timer_seconds INTEGER DEFAULT 0,
        timer_running INTEGER DEFAULT 0,
        timer_started_at TEXT DEFAULT NULL,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
    },
    {
      sql: `CREATE INDEX IF NOT EXISTS idx_stores_share_token ON stores(share_token)`,
    },
    // Kunden Feedback: Kommentare, die Kunden in der Customer Preview an
    // Kacheln hinterlassen (siehe api/feedback.js).
    {
      sql: `CREATE TABLE IF NOT EXISTS feedback (
        id TEXT PRIMARY KEY,
        store_id TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'tile',
        page_id TEXT DEFAULT '',
        page_name TEXT DEFAULT '',
        section_id TEXT DEFAULT '',
        section_index INTEGER DEFAULT 0,
        tile_index INTEGER DEFAULT 0,
        view_mode TEXT DEFAULT 'desktop',
        author TEXT DEFAULT '',
        text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'neu',
        forwarded INTEGER NOT NULL DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
    },
    {
      sql: `CREATE INDEX IF NOT EXISTS idx_feedback_store ON feedback(store_id, created_at)`,
    },
  ]);
  // Reference stores knowledge base table
  await db.batch([
    {
      sql: `CREATE TABLE IF NOT EXISTS reference_stores (
        id TEXT PRIMARY KEY,
        brand_name TEXT NOT NULL DEFAULT '',
        store_url TEXT NOT NULL,
        marketplace TEXT NOT NULL DEFAULT 'de',
        category TEXT NOT NULL DEFAULT 'generic',
        tags TEXT DEFAULT '',
        page_count INTEGER DEFAULT 0,
        image_count INTEGER DEFAULT 0,
        parsed_data TEXT,
        image_analyses TEXT,
        claude_analysis TEXT,
        quality_score INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
    },
    {
      sql: `CREATE INDEX IF NOT EXISTS idx_ref_stores_category ON reference_stores(category)`,
    },
  ]);

  try {
    await db.execute('ALTER TABLE stores ADD COLUMN customer_token TEXT');
  } catch (error) {
    if (!/duplicate column name/i.test(error.message)) throw error;
  }
  await db.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_stores_customer_token ON stores(customer_token)');
  try {
    await db.execute('ALTER TABLE stores ADD COLUMN drive_identity TEXT');
  } catch (error) {
    if (!/duplicate column name/i.test(error.message)) throw error;
  }


  // Add timer columns if they don't exist (for existing databases)
  try {
    await db.execute({ sql: `ALTER TABLE stores ADD COLUMN timer_seconds INTEGER DEFAULT 0` });
  } catch (e) { /* column already exists */ }
  try {
    await db.execute({ sql: `ALTER TABLE stores ADD COLUMN timer_running INTEGER DEFAULT 0` });
  } catch (e) { /* column already exists */ }
  try {
    await db.execute({ sql: `ALTER TABLE stores ADD COLUMN timer_started_at TEXT DEFAULT NULL` });
  } catch (e) { /* column already exists */ }
  try {
    await db.execute({ sql: `ALTER TABLE stores ADD COLUMN checks_json TEXT DEFAULT NULL` });
  } catch (e) { /* column already exists */ }
  // Generation wizard checkpoint state — stores the full wizard data at each step
  try {
    await db.execute({ sql: `ALTER TABLE stores ADD COLUMN generation_state TEXT DEFAULT NULL` });
  } catch (e) { /* column already exists */ }
  try {
    await db.execute({ sql: `ALTER TABLE stores ADD COLUMN generation_step INTEGER DEFAULT NULL` });
  } catch (e) { /* column already exists */ }

  // Kunden Feedback: vom Team umformulierte Fassung fuer den Designer und sein Haekchen
  try {
    await db.execute({ sql: `ALTER TABLE feedback ADD COLUMN team_text TEXT DEFAULT ''` });
  } catch (e) { /* column already exists */ }
  try {
    await db.execute({ sql: `ALTER TABLE feedback ADD COLUMN designer_done INTEGER NOT NULL DEFAULT 0` });
  } catch (e) { /* column already exists */ }

  // Image Auslagerung: hash basierte Bildablage, damit der Store JSON Body
  // unter dem 4,5 MB Vercel Limit bleibt. data Spalte enthaelt die Base64
  // Data URL inklusive mime Prefix (Legacy). Neue Eintraege benutzen
  // blob_url, dann liegt das Bild physisch im Vercel Blob Store und wird
  // beim Laden direkt von dort gefetched. Eine Row pro Hash, content
  // addressed, wird zwischen Stores geteilt wenn das Bild bitidentisch ist.
  await db.batch([
    {
      sql: `CREATE TABLE IF NOT EXISTS store_images (
        hash TEXT PRIMARY KEY,
        data TEXT NOT NULL DEFAULT '',
        blob_url TEXT DEFAULT NULL,
        byte_size INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now'))
      )`,
    },
  ]);
  // Migration fuer bestehende Tabellen ohne blob_url Spalte
  try {
    await db.execute({ sql: `ALTER TABLE store_images ADD COLUMN blob_url TEXT DEFAULT NULL` });
  } catch (e) { /* column already exists */ }

  // Translation Cache: Designer Briefing Felder werden beim Anzeigen im
  // Share View on the fly ins Englische übersetzt. Cache ist content
  // addressed über (sourceHash, targetLang) damit derselbe Source Text in
  // einer Sprache nur einmal übersetzt wird, egal ob er in mehreren Stores
  // oder Tiles vorkommt.
  await db.batch([
    {
      sql: `CREATE TABLE IF NOT EXISTS translations (
        source_hash TEXT NOT NULL,
        target_lang TEXT NOT NULL,
        source_text TEXT NOT NULL,
        translated_text TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now')),
        PRIMARY KEY (source_hash, target_lang)
      )`,
    },
  ]);
}

module.exports = { getClient: getClient, migrate: migrate };

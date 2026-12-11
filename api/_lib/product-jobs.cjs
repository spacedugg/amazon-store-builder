const { randomUUID } = require('node:crypto');
const scrape = require('../amazon-search');
const domains = { de:'https://www.amazon.de', com:'https://www.amazon.com',
  'co.uk':'https://www.amazon.co.uk', fr:'https://www.amazon.fr' };
let schema;

async function ensureJobs(db) {
  schema ||= db.batch([
    `CREATE TABLE IF NOT EXISTS product_load_jobs (
      store_id TEXT PRIMARY KEY, token TEXT NOT NULL, market TEXT NOT NULL, run_id TEXT NOT NULL,
      asins TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, loaded INTEGER NOT NULL DEFAULT 0,
      failed INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, issue TEXT,
      lease TEXT, leased_until INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0, served_at INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS product_load_results (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, store_id TEXT NOT NULL, token TEXT NOT NULL,
      market TEXT NOT NULL, products TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS product_load_results_store ON product_load_results(store_id, token, market, seq)',
  ], 'write').catch(error => { schema = null; throw error; });
  await schema;
}

async function findStore(db, id, token, includeData = false) {
  const result = await db.execute({
    sql: 'SELECT id, share_token, marketplace' + (includeData ? ', data' : '') + ' FROM stores WHERE id=? AND share_token=?',
    args: [id, token],
  });
  return result.rows[0];
}

async function startJob(db, store) {
  const { gatherStoreAsins } = await import('../../src/productAsins.mjs');
  const data = JSON.parse(store.data);
  const stored = new Set((Array.isArray(data.products) ? data.products : [])
    .filter(p => p?.asin && p.image && Object.hasOwn(p,'price')).map(p => String(p.asin).toUpperCase()));
  const cached = await db.execute({
    sql: `SELECT json_extract(product.value,'$.asin') AS asin FROM product_load_results r, json_each(r.products) product
          WHERE r.store_id=? AND r.token=? AND r.market=?`,
    args: [store.id, store.share_token, store.marketplace || 'de'],
  });
  for (const row of cached.rows) stored.add(row.asin);
  const pending = gatherStoreAsins(data).filter(asin => !stored.has(asin));
  await db.execute({
    sql: `INSERT INTO product_load_jobs(store_id, token, market, run_id, asins, status)
          VALUES(?,?,?,?,?,?) ON CONFLICT(store_id) DO UPDATE SET
            token=excluded.token, market=excluded.market, run_id=excluded.run_id, asins=excluded.asins,
            status=excluded.status, position=0, loaded=0, failed=0, issue=NULL, lease=NULL,
            leased_until=0, attempts=0, served_at=0
          WHERE (product_load_jobs.status NOT IN ('queued','running') AND product_load_jobs.leased_until<=unixepoch('now')*1000)
             OR product_load_jobs.token<>excluded.token`,
    args: [store.id, store.share_token, store.marketplace || 'de', randomUUID(), JSON.stringify(pending), pending.length ? 'queued' : 'done'],
  });
}

async function jobStatus(db, store, cursor) {
  const market = store.marketplace || 'de';
  const result = await db.batch([
    { sql: `SELECT run_id, status, position, loaded, failed, issue, json_array_length(asins) AS total
            FROM product_load_jobs WHERE store_id=? AND token=? AND market=?`, args:[store.id,store.share_token,market] },
    { sql: `SELECT seq, products FROM product_load_results WHERE store_id=? AND token=? AND market=? AND seq>?
             ORDER BY seq LIMIT 5`, args:[store.id,store.share_token,market,cursor] },
  ], 'read');
  const rows = result[1].rows;
  const page = rows.slice(0,4);
  return { job: result[0].rows[0] || null, marketplace: market,
    products: page.flatMap(row => JSON.parse(row.products)), cursor: Number(page.at(-1)?.seq || cursor), more: rows.length > 4 };
}

function compactProduct(product) {
  const { asin, resolvedAsin, parentAsin, name, brand, rating, reviews, image, price, currency, url } = product;
  return { asin, resolvedAsin, parentAsin, name, brand, rating, reviews, image, price, currency, url };
}

async function scrapeBatch(asins, market) {
  let status = 200;
  let value;
  const response = { setHeader() {}, status(code) { status=code; return this; }, json(result) { value=result; } };
  await scrape({ method:'POST', body:{ asins, domain: domains[market] || domains.de } }, response);
  if (status !== 200 || !Array.isArray(value?.products)) {
    return { products: [], fatal: [401,403,429].includes(status) || status >= 500,
      issue: status >= 500 ? 'Der Produktdaten-Dienst antwortet gerade nicht. Bitte erneut starten.'
        : 'Produktabruf fehlgeschlagen (HTTP ' + status + '). Bitte erneut starten.' };
  }
  return { products: value.products.map(compactProduct), issue: value.failed?.[0]?.reason || null, fatal: false };
}

async function runJob(db, getProducts = scrapeBatch) {
  const now = Date.now();
  const lease = randomUUID();
  // Remove orphaned jobs from scheduling and bound retries after interrupted invocations.
  await db.execute(`UPDATE product_load_jobs AS j SET status='error', issue='Produktabruf unterbrochen. Bitte erneut starten.'
    WHERE j.status IN ('queued','running') AND (
      NOT EXISTS (SELECT 1 FROM stores s WHERE s.id=j.store_id AND s.share_token=j.token)
      OR (j.attempts>=3 AND j.leased_until<unixepoch('now')*1000)
    )`);
  const claim = await db.execute({
    sql: `UPDATE product_load_jobs SET lease=?, leased_until=?, status='running', served_at=?, attempts=attempts+1
           WHERE store_id=(SELECT store_id FROM product_load_jobs WHERE status IN ('queued','running') AND leased_until<=?
             AND (SELECT count(*) FROM product_load_jobs WHERE status='running' AND leased_until>?)<2
             ORDER BY served_at, store_id LIMIT 1)
           RETURNING *`,
    args:[lease,now+330000,now,now,now],
  });
  const job = claim.rows[0];
  if (!job) return { processed: 0 };
  const asins = JSON.parse(job.asins);
  const batch = asins.slice(Number(job.position), Number(job.position)+36);
  const groups = [];
  for (let i=0; i<batch.length; i+=12) groups.push(batch.slice(i,i+12));
  const outcomes = await Promise.all(groups.map(group => getProducts(group, job.market)));
  const products = outcomes.flatMap(outcome => outcome.products);
  const issue = outcomes.find(outcome => outcome.fatal)?.issue || outcomes.find(outcome => outcome.issue)?.issue || null;
  const position = Number(job.position)+batch.length;
  const status = outcomes.some(outcome => outcome.fatal) ? 'error' : position === asins.length ? 'done' : 'queued';
  // Results and cursor advance together. A timed-out worker cannot overwrite a newer lease or publish stale data.
  await db.batch([
    { sql: `INSERT INTO product_load_results(store_id,token,market,products)
            SELECT store_id,token,market,? FROM product_load_jobs
            WHERE store_id=? AND run_id=? AND lease=? AND ? > 0`,
      args:[JSON.stringify(products),job.store_id,job.run_id,lease,products.length] },
    { sql: `UPDATE product_load_jobs SET position=?,loaded=loaded+?,failed=failed+?,status=CASE WHEN status='cancelled' THEN status ELSE ? END,issue=COALESCE(?,issue),
            lease=NULL,leased_until=0,attempts=0 WHERE store_id=? AND run_id=? AND lease=?`,
      args:[position,products.length,batch.length-products.length,status,issue,job.store_id,job.run_id,lease] },
  ], 'write');
  return { processed: batch.length };
}

async function cancelJob(db, store) {
  await db.execute({
    sql: `UPDATE product_load_jobs SET status='cancelled' WHERE store_id=? AND token=?
          AND status IN ('queued','running')`,
    args:[store.id, store.share_token],
  });
}

module.exports = { ensureJobs, findStore, startJob, jobStatus, runJob, cancelJob };

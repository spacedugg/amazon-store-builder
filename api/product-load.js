const { verifyEditor } = require('./_lib/store-access.cjs');
const { getClient } = require('./_db');
const { ensureJobs, findStore, startJob, jobStatus, cancelJob } = require('./_lib/product-jobs.cjs');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Methode nicht erlaubt.' });
  if (!verifyEditor(req)) return res.status(401).json({ error: 'Headquarter-Anmeldung erforderlich.' });
  const { storeId, token, action, cursor = 0 } = req.body || {};
  if (!['start','status','cancel'].includes(action) || typeof storeId !== 'string' || !storeId || storeId.length>160
    || typeof token !== 'string' || token.length<10 || token.length>160
    || !Number.isSafeInteger(cursor) || cursor<0) return res.status(400).json({ error: 'Ungültige Anfrage.' });
  if (action === 'start' && !process.env.CRON_SECRET) {
    return res.status(503).json({ error: 'Der Hintergrunddienst für Produktdaten ist nicht eingerichtet.' });
  }
  const db = getClient();
  try {
    const store = await findStore(db, storeId, token, action === 'start');
    if (!store) return res.status(404).json({ error: 'Bitte den Store zuerst speichern und erneut öffnen.' });
    await ensureJobs(db);
    if (action === 'start') await startJob(db, store);
    if (action === 'cancel') await cancelJob(db, store);
    return res.json(await jobStatus(db, store, cursor));
  } catch (error) {
    console.error('[product-load]', error.message);
    return res.status(error.status || 502).json({ error: error.status ? error.message : 'Der Produktabruf ist gerade nicht erreichbar.' });
  }
};

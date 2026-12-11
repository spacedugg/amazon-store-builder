const { getClient } = require('./_db');
const { ensureJobs, runJob } = require('./_lib/product-jobs.cjs');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'GET') return res.status(405).end();
  if (!process.env.CRON_SECRET || req.headers.authorization !== 'Bearer '+process.env.CRON_SECRET) return res.status(401).end();
  try {
    const db = getClient();
    await ensureJobs(db);
    return res.json(await runJob(db));
  } catch (error) {
    console.error('[product-load-cron]', error.message);
    return res.status(502).json({ error: 'Hintergrundabruf vorübergehend fehlgeschlagen.' });
  }
};

var { getClient, migrate } = require('./_db');

var { verifyEditor, storeForToken, storeForCustomerSlug, isDesignerToken, isCustomerToken } = require('./_lib/store-access.cjs');

var STATUS = ['neu', 'offen', 'erledigt'];
var SCOPES = ['tile', 'page', 'store'];
var MAX_TEXT = 2000;
var MAX_PER_MINUTE = 40;

function generateId() {
  return 'fb' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function str(v, max) {
  return String(v == null ? '' : v).slice(0, max);
}

async function resolveStore(db, ref, staff) {
  if (typeof ref.slug === 'string') return storeForCustomerSlug(db, ref.slug);
  if (ref.customerToken) return storeForToken(db, ref.customerToken, 'customer');
  if (!staff) return storeForToken(db, ref.shareToken, 'designer');
  if (typeof ref.shareToken !== 'string' || !ref.shareToken) return null;
  const result = await db.execute({sql: 'SELECT id FROM stores WHERE share_token = ?', args: [ref.shareToken]});
  return result.rows[0] || null;
}

function publicItem(row) {
  return {
    scope: row.scope, pageId: row.page_id, pageName: row.page_name,
    sectionId: row.section_id, sectionIndex: row.section_index, tileIndex: row.tile_index,
    viewMode: row.view_mode, author: row.author, text: row.text, status: row.status,
    createdAt: row.created_at,
  };
}

function teamItem(row) {
  var o = publicItem(row);
  o.id = row.id;
  o.forwarded = !!row.forwarded;
  o.updatedAt = row.updated_at;
  o.teamText = row.team_text || '';
  // Fassung, die der Designer sieht: die vom Team bearbeitete, sonst das Original
  o.designerText = row.team_text || row.text;
  o.designerDone = !!row.designer_done;
  return o;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store, must-revalidate');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const staff = verifyEditor(req);
  const query = req.query || {};
  const body = req.body || {};
  const ref = req.method === 'GET' ? query : body;
  const customer = isCustomerToken(ref.customerToken) || (typeof ref.slug === 'string' && !!ref.slug);
  if (!staff && (query.counts || (!customer && !isDesignerToken(ref.shareToken)))) {
    return res.status(401).json({ error: 'Kein Zugriff.' });
  }
  var db = getClient();
  try {
    await migrate();
  } catch (e) {
    return res.status(500).json({ error: 'Database not available: ' + e.message });
  }

  try {

    // ─── Liste ───
    if (req.method === 'GET') {
      if (query.counts) {
        var cr = await db.execute("SELECT store_id, COUNT(*) AS n FROM feedback WHERE status = 'neu' GROUP BY store_id");
        var counts = {};
        cr.rows.forEach(function(r) { counts[r.store_id] = Number(r.n); });
        return res.status(200).json({ counts: counts });
      }
      var store = await resolveStore(db, query, staff);
      if (!store) return res.status(404).json({ error: 'Store nicht gefunden.' });
      var isTeam = !customer && !!query.shareToken;
      var rows = (await db.execute({
        sql: 'SELECT * FROM feedback WHERE store_id = ? ORDER BY created_at ASC, rowid ASC',
        args: [store.id],
      })).rows;
      if (isTeam && staff && query.summary) {
        var c = { neu: 0, offen: 0, erledigt: 0, total: rows.length };
        rows.forEach(function(r) { if (c[r.status] != null) c[r.status] += 1; });
        return res.status(200).json(c);
      }
      if (isTeam && (!staff || query.forwarded)) rows = rows.filter(function(r) { return r.forwarded; });
      return res.status(200).json({ items: rows.map(isTeam ? teamItem : publicItem) });
    }

    // ─── Neues Feedback ───
    if (req.method === 'POST') {
      if (!staff && !customer) return res.status(403).json({ error: 'Kein Zugriff.' });
      var st = await resolveStore(db, body, staff);
      if (!st) return res.status(404).json({ error: 'Store nicht gefunden.' });
      var text = String(body.text == null ? '' : body.text).trim();
      if (!text) return res.status(400).json({ error: 'Bitte einen Text eingeben.' });
      if (text.length > MAX_TEXT) return res.status(400).json({ error: 'Der Text ist zu lang (höchstens ' + MAX_TEXT + ' Zeichen).' });
      var scope = SCOPES.indexOf(body.scope) >= 0 ? body.scope : 'tile';
      var viewMode = body.viewMode === 'mobile' ? 'mobile' : 'desktop';
      var recent = await db.execute({
        sql: "SELECT COUNT(*) AS n FROM feedback WHERE store_id = ? AND created_at > datetime('now', '-1 minute')",
        args: [st.id],
      });
      if (Number(recent.rows[0].n) >= MAX_PER_MINUTE) {
        return res.status(429).json({ error: 'Zu viele Nachrichten in kurzer Zeit. Bitte kurz warten.' });
      }
      var id = generateId();
      await db.execute({
        sql: `INSERT INTO feedback (id, store_id, scope, page_id, page_name, section_id, section_index, tile_index, view_mode, author, text)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [id, st.id, scope, str(body.pageId, 100), str(body.pageName, 200), str(body.sectionId, 100),
          Number(body.sectionIndex) || 0, Number(body.tileIndex) || 0, viewMode, str(body.author, 80).trim(), text],
      });
      var created = (await db.execute({ sql: 'SELECT * FROM feedback WHERE id = ?', args: [id] })).rows[0];
      return res.status(200).json({ ok: true, item: publicItem(created) });
    }

    // ─── Aendern / Loeschen (nur Team mit shareToken) ───
    if (req.method === 'PATCH' || req.method === 'DELETE') {
      if (!body.shareToken || !body.id) return res.status(400).json({ error: 'shareToken und id fehlen.' });
      var ts = await resolveStore(db, { shareToken: body.shareToken }, staff);
      if (!ts) return res.status(403).json({ error: 'Kein Zugriff.' });
      var own = await db.execute({ sql: 'SELECT id, forwarded FROM feedback WHERE id = ? AND store_id = ?', args: [String(body.id), ts.id] });
      if (!staff && (req.method !== 'PATCH' || typeof body.designerDone !== 'boolean' ||
          body.status != null || body.forwarded != null || body.teamText != null || !own.rows[0]?.forwarded)) {
        return res.status(403).json({ error: 'Kein Zugriff.' });
      }
      if (!own.rows.length) return res.status(404).json({ error: 'Feedback nicht gefunden.' });
      if (req.method === 'DELETE') {
        await db.execute({ sql: 'DELETE FROM feedback WHERE id = ?', args: [String(body.id)] });
        return res.status(200).json({ ok: true });
      }
      var sets = [];
      var args = [];
      if (body.status != null) {
        if (STATUS.indexOf(body.status) < 0) return res.status(400).json({ error: 'Ungültiger Status.' });
        sets.push('status = ?'); args.push(body.status);
      }
      if (body.forwarded != null) {
        sets.push('forwarded = ?'); args.push(body.forwarded ? 1 : 0);
        // Wird neu weitergeleitet, soll der Designer wieder ein offenes Feedback sehen
        if (body.forwarded) sets.push('designer_done = 0');
      }
      if (body.teamText != null) {
        var tt = String(body.teamText).trim();
        if (tt.length > MAX_TEXT) return res.status(400).json({ error: 'Der Text ist zu lang (höchstens ' + MAX_TEXT + ' Zeichen).' });
        sets.push('team_text = ?'); args.push(tt);
      }
      if (body.designerDone != null) {
        sets.push('designer_done = ?'); args.push(body.designerDone ? 1 : 0);
      }
      if (!sets.length) return res.status(400).json({ error: 'Nichts zu ändern.' });
      sets.push("updated_at = datetime('now')");
      args.push(String(body.id));
      await db.execute({ sql: 'UPDATE feedback SET ' + sets.join(', ') + ' WHERE id = ?', args: args });
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'Methode nicht erlaubt.' });
  } catch (err) {
    return res.status(500).json({ error: 'Database error: ' + err.message });
  }
};

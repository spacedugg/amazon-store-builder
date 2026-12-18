import { staffFetch } from './storeAccess';

// Kunden Feedback: Aufrufe an /api/feedback und kleine Helfer.
// Server siehe api/feedback.js.

export var STATUS_LABEL_CUSTOMER = { neu: 'Gesendet', offen: 'In Bearbeitung', erledigt: 'Erledigt' };
export var STATUS_LABEL_TEAM = { neu: 'Neu', offen: 'In Arbeit', erledigt: 'Erledigt' };

// Anzahl neuer Eintraege je Store-Id, damit die Store Liste ohne Oeffnen einen Zaehler zeigen kann.
export async function loadFeedbackCounts() {
  var resp = await staffFetch('/api/feedback?counts=1');
  var json = await readJson(resp);
  return (json && json.counts) || {};
}

function qs(params) {
  return Object.keys(params).filter(function(k) { return params[k] != null && params[k] !== ''; })
    .map(function(k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
}

async function readJson(resp) {
  var json = null;
  try { json = await resp.json(); } catch (e) { /* keine JSON Antwort */ }
  if (!resp.ok) {
    var err = new Error((json && json.error) || ('Fehler ' + resp.status));
    err.status = resp.status;
    throw err;
  }
  return json;
}

// Der Kundenlink und der Designer-Link verwenden getrennte Freigaben.
export async function loadFeedback(ref, opts) {
  var send = ref.customerToken || ref.slug || opts?.forwarded ? fetch : staffFetch;
  var resp = await send('/api/feedback?' + qs(Object.assign({}, ref, opts || {})));
  return readJson(resp);
}

export async function sendFeedback(ref, payload) {
  var resp = await fetch('/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({}, ref, payload)),
  });
  return readJson(resp);
}

export async function updateFeedback(shareToken, id, patch) {
  var send = /^\/share\//.test(window.location.pathname) ? fetch : staffFetch;
  var resp = await send('/api/feedback', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({ shareToken: shareToken, id: id }, patch)),
  });
  return readJson(resp);
}

export async function removeFeedback(shareToken, id) {
  var resp = await staffFetch('/api/feedback', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shareToken: shareToken, id: id }),
  });
  return readJson(resp);
}

// Schluessel einer Kachel: gleiche Kachel = gleicher Schluessel.
export function tileKey(pageId, sectionId, tileIndex) {
  return pageId + '|' + sectionId + '|' + tileIndex;
}

// SQLite liefert "YYYY-MM-DD HH:MM:SS" in UTC.
export function parseDbDate(s) {
  if (!s) return null;
  var d = new Date(String(s).replace(' ', 'T') + 'Z');
  return isNaN(d.getTime()) ? null : d;
}

export function timeAgo(s) {
  var d = parseDbDate(s);
  if (!d) return '';
  var sec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (sec < 60) return 'gerade eben';
  var min = Math.round(sec / 60);
  if (min < 60) return 'vor ' + min + ' Min.';
  var h = Math.round(min / 60);
  if (h < 24) return 'vor ' + h + ' Std.';
  var days = Math.round(h / 24);
  if (days < 14) return 'vor ' + days + (days === 1 ? ' Tag' : ' Tagen');
  return d.toLocaleDateString('de-DE');
}

// Wird das Bild einer Kachel (gleiche imageRef) noch an anderen Stellen verwendet?
// Gibt { imageRef, others: ["Seite · Abschnitt 2 · Kachel 1", ...] } zurueck, sonst null.
export function sharedImageInfo(store, item) {
  if (!store || !item || item.scope === 'store') return null;
  var page = (store.pages || []).find(function(p) { return p.id === item.pageId; });
  var section = page && (page.sections || []).find(function(sec) { return sec.id === item.sectionId; });
  var tile = section && section.tiles ? section.tiles[item.tileIndex] : null;
  if (!tile || !tile.imageRef) return null;
  var ref = String(tile.imageRef).toLowerCase();
  var others = [];
  (store.pages || []).forEach(function(pg) {
    (pg.sections || []).forEach(function(sec, si) {
      (sec.tiles || []).forEach(function(t, ti) {
        if (!t || !t.imageRef || String(t.imageRef).toLowerCase() !== ref) return;
        if (pg.id === item.pageId && sec.id === item.sectionId && ti === item.tileIndex) return;
        others.push((pg.name || 'Seite') + ' · Abschnitt ' + (si + 1) + ' · Kachel ' + (ti + 1));
      });
    });
  });
  return others.length ? { imageRef: tile.imageRef, others: others } : null;
}

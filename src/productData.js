// Produktdaten (Hauptbild, Titel, Preis) der ASINs eines Stores.
// Quelle ist Bright Data ueber /api/amazon-search; das Ergebnis steht in store.products.

import { DOMAINS } from './constants';

function list(value) { return Array.isArray(value) ? value : []; }

// Alle ASINs, die im Store vorkommen: Kacheln, Hotspots, Produktauswahl und die Liste store.asins.
export function gatherStoreAsins(store) {
  var seen = {};
  var out = [];
  function add(a) {
    var raw = typeof a === 'string' ? a : a && a.asin;
    var asin = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (/^[A-Z0-9]{10}$/.test(asin) && !seen[asin]) {
      seen[asin] = true;
      out.push(asin);
    }
  }
  list(store.pages).forEach(function(pg) {
    list(pg?.sections).forEach(function(sec) {
      list(sec?.tiles).forEach(function(tl) {
        if (!tl) return;
        list(tl.asins).forEach(add);
        add(tl.linkAsin);
        list(tl.hotspots).forEach(function(hs) { add(hs?.asin); });
        list(tl.productSelector?.asins).forEach(add);
        list(tl.productSelector?.products).forEach(add);
      });
    });
  });
  list(store.asins).forEach(add);
  return out;
}

// Fehlt noch etwas fuer die Anzeige? Aeltere Abrufe kannten den Preis noch nicht (kein Feld "price").
export function productIsComplete(p) {
  return !!(p && typeof p.image === 'string' && p.image && Object.prototype.hasOwnProperty.call(p, 'price'));
}

export function missingProductAsins(store) {
  var map = {};
  list(store.products).forEach(function(p) { if (p && p.asin) map[String(p.asin).toUpperCase()] = p; });
  return gatherStoreAsins(store).filter(function(a) { return !productIsComplete(map[a]); });
}

// Nur im Store platzierte ASINs brauchen Daten fuer die Vorschau. Die allgemeine
// Import-/Produktliste bleibt erhalten, darf aber keine entfernte Kachel blockieren.
export function missingUsedProductAsins(store) {
  return missingProductAsins(Object.assign({}, store, { asins: [] }));
}

export function productDataWarning(store) {
  var missing = missingUsedProductAsins(store);
  return missing.length
    ? 'Produktdaten fehlen für ' + missing.join(', ') + '. Änderungen können trotzdem gespeichert werden. Unter „ASIN Übersicht“ die Produktdaten nachladen und danach speichern.'
    : '';
}

// The toolbar job reports progress; other callers fetch independently.
let toolbarJob = null;

export function cancelToolbarProductLoad() {
  toolbarJob?.abort();
}

export async function fetchProductData(asins, marketplace, onProgress) {
  const job = onProgress ? new AbortController() : null;
  if (job) toolbarJob = job;
  try {
    return await fetchProductBatches(asins, marketplace, onProgress, job?.signal);
  } finally {
    if (toolbarJob === job) toolbarJob = null;
  }
}

// Bounded requests keep a slow batch from blocking the entire interface.
async function fetchProductBatches(asins, marketplace, onProgress, signal) {
  asins = Array.from(new Set(asins.map(a => String(a).trim().toUpperCase())));
  const domain = DOMAINS[marketplace] || DOMAINS.de;
  const products = [], failed = [], failures = [];
  const chunkSize = 12;
  const processed = new Set();
  let next = 0, done = 0, stopped = false;

  async function worker() {
    while (next < asins.length && !signal?.aborted && !stopped) {
      const part = asins.slice(next, next + chunkSize);
      next += part.length;
      const timeout = AbortSignal.timeout(290000);
      try {
        const resp = await fetch('/api/amazon-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ asins: part, domain }),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        if (!resp.ok) {
          const error = await resp.json().catch(() => ({}));
          if (signal && ([401, 403, 429].includes(resp.status) || error.error === 'BRIGHT_DATA_API_KEY not configured')) stopped = true;
          throw new Error((error.error === 'BRIGHT_DATA_API_KEY not configured'
            ? 'Der Produktdaten-Dienst ist nicht eingerichtet.'
            : error.error || 'Abruf fehlgeschlagen (HTTP ' + resp.status + ').') + (error.hint ? ' ' + error.hint : ''));
        }
        const json = await resp.json();
        if (signal?.aborted) return;
        const got = new Map();
        list(json.products).forEach(p => {
          const asin = String(p?.asin || '').toUpperCase();
          if (part.includes(asin) && productIsComplete(p) && !got.has(asin)) got.set(asin, p);
        });
        for (const asin of part) {
          if (got.has(asin)) {
            products.push(got.get(asin));
          } else {
            const detail = list(json.failed).find(f => String(f?.asin || '').toUpperCase() === asin);
            failed.push(asin);
            failures.push({ asin, reason: detail?.reason || 'Keine vollständigen Produktdaten erhalten.' });
          }
        }
      } catch (error) {
        if (signal?.aborted) return;
        const reason = timeout.aborted ? 'Zeitüberschreitung beim Laden der Produktdaten.' : error.message || 'Abruf fehlgeschlagen.';
        part.forEach(asin => { failed.push(asin); failures.push({ asin, reason }); });
      }
      part.forEach(asin => processed.add(asin));
      done += part.length;
      onProgress?.({ done, total: asins.length, loaded: products.length });
    }
  }

  const workers = Math.min(signal ? 3 : 1, Math.ceil(asins.length / chunkSize));
  await Promise.all(Array.from({ length: workers }, worker));
  const remaining = asins.filter(asin => !processed.has(asin));
  if (remaining.length) {
    failed.push(...remaining);
    failures.push({ asin: remaining.length + ' offene ASINs', reason: signal?.aborted
      ? 'Abruf abgebrochen. Bereits geladene Produkte bleiben erhalten.'
      : 'Wegen eines Dienstfehlers noch nicht abgefragt.' });
  }
  return { products, failed, failures };
}

export function formatProductFailures(failures) {
  var groups = new Map();
  (failures || []).forEach(function(f) {
    var reason = f.reason || 'Keine verwertbaren Produktdaten erhalten.';
    if (!groups.has(reason)) groups.set(reason, []);
    groups.get(reason).push(f.asin);
  });
  return Array.from(groups, function(entry) { return entry[1].join(', ') + ': ' + entry[0]; }).join('\n\n');
}

export function mergeProducts(existing, fresh) {
  var map = {};
  var order = [];
  (existing || []).forEach(function(p) { if (p && p.asin) { map[p.asin] = p; order.push(p.asin); } });
  (fresh || []).forEach(function(p) { if (p && p.asin) { if (!map[p.asin]) order.push(p.asin); map[p.asin] = p; } });
  return order.map(function(a) { return map[a]; });
}



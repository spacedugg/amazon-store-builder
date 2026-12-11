export function list(value) { return Array.isArray(value) ? value : []; }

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



import { t } from '../i18n';
import { gatherStoreAsins, productIsComplete } from '../productData';

export default function AsinPanel({ asins, pages, products, onClose, onStartProductLoad, uiLang }) {
  asins = (asins || []).map(function(a) { return typeof a === 'string' ? {asin:a.toUpperCase()} : Object.assign({}, a, {asin:String(a && a.asin || '').toUpperCase()}); }).filter(function(a) { return /^[A-Z0-9]{10}$/.test(a.asin); });
  // Build usage map
  var used = {};
  var pageMap = {};
  pages.forEach(function(pg) {
    pg.sections.forEach(function(sec) {
      sec.tiles.forEach(function(tl) {
        (tl.asins || []).forEach(function(a) { used[a] = true; pageMap[a] = pg.name; });
      });
    });
  });

  var productMap = {};
  (products || []).forEach(function(p) { if (p && p.asin) productMap[String(p.asin).toUpperCase()] = p; });

  // Determine statuses
  var allRequested = gatherStoreAsins({pages:pages,asins:asins});
  var scrapedAsins = allRequested.filter(function(a) { return productIsComplete(productMap[a]); });
  gatherStoreAsins({pages:pages}).forEach(function(a) { used[a] = true; });
  var failedAsins = allRequested.filter(function(a) { return scrapedAsins.indexOf(a) < 0; });

  var cats = {};
  asins.forEach(function(a) {
    var c = a.category || 'Uncategorized';
    if (!cats[c]) cats[c] = [];
    cats[c].push(a);
  });

  var totalRequested = allRequested.length;
  var scrapedCount = scrapedAsins.length;
  var assignedCount = allRequested.filter(function(a) { return used[a]; }).length;
  var unassignedCount = totalRequested - assignedCount;
  var failedCount = failedAsins.length;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" onClick={function(e) { e.stopPropagation(); }} style={{ maxWidth: 650, maxHeight: '85vh' }}>
        <div className="modal-header">
          <div>
            <div className="modal-title" style={{ marginBottom: 4 }}>{t('asins.title', uiLang)}</div>
            <div className="asin-stats">
              <span className="asin-stat">{t('asins.requested', uiLang)}: <b>{totalRequested}</b></span>
              <span className="asin-stat stat-ok">{t('asins.scraped', uiLang)}: <b>{scrapedCount}</b></span>
              <span className={'asin-stat' + (assignedCount === scrapedCount ? ' stat-ok' : ' stat-warn')}>
                {t('asins.integrated', uiLang)}: <b>{assignedCount}</b>
              </span>
              {unassignedCount > 0 && <span className="asin-stat stat-warn">{t('asins.unassigned', uiLang)}: <b>{unassignedCount}</b></span>}
              {failedCount > 0 && <span className="asin-stat stat-err">{t('asins.failed', uiLang)}: <b>{failedCount}</b></span>}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {onStartProductLoad && <button type="button" className="btn btn-primary" onClick={onStartProductLoad}
              style={{ fontSize: 11, padding: '5px 12px' }}>Produktdaten laden</button>}
            <button className="btn" onClick={onClose}>{t('asins.close', uiLang)}</button>
          </div>
        </div>
        <div className="modal-scroll-body">
          {/* Failed ASINs */}
          {failedCount > 0 && (
            <div className="asin-group">
              <div className="asin-group-header asin-group-failed">{t('asins.failedToScrape', uiLang)} ({failedCount})</div>
              {failedAsins.map(function(a) {
                return (
                  <div key={a} className="asin-row">
                    <span className="asin-dot failed"></span>
                    <code className="asin-code">{a}</code>
                    <span className="asin-name asin-failed-label">{t('asins.notFound', uiLang)}</span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Categorized ASINs */}
          {Object.keys(cats).sort().map(function(cat) {
            return (
              <div key={cat} className="asin-group">
                <div className="asin-group-header">{cat} ({cats[cat].length})</div>
                {cats[cat].map(function(a) {
                  var p = productMap[a.asin];
                  var status = used[a.asin] ? 'integrated' : 'unassigned';
                  return (
                    <div key={a.asin} className="asin-row">
                      <span className={'asin-dot ' + status}></span>
                      <code className="asin-code">{a.asin}</code>
                      <span className="asin-name">{a.name || (p && p.name) || '...'}</span>
                      {p && p.price > 0 && <span className="asin-price">{p.currency || '\u20AC'}{p.price}</span>}
                      {pageMap[a.asin] && <span className="asin-page">{pageMap[a.asin]}</span>}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

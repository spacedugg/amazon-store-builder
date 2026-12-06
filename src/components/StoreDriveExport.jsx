import { useState } from 'react';
import { exportSavedStoreImages, headquarterDriveRequest, isDriveFolderLink } from '../storeDriveExport.mjs';

async function requestDestination(payload) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const result = await headquarterDriveRequest(payload);
    if (!result?.busy) return result;
    await new Promise(resolve => setTimeout(resolve, 800));
  }
  throw new Error('Für diesen Store läuft bereits ein Drive-Export. Bitte kurz warten.');
}

export default function StoreDriveExport({ storeId, disabled, renderTrigger }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState(null);
  const [destinationOptions, setDestinationOptions] = useState({});
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [editTarget, setEditTarget] = useState(false);
  const [folder, setFolder] = useState('');
  const [query, setQuery] = useState('');
  const [customers, setCustomers] = useState(null);

  async function inspect(options = {}) {
    if (busy || !storeId) return;
    setOpen(true);
    setBusy('preview');
    setError('');
    setProgress(null);
    setPreview(null);
    try {
      const result = await requestDestination({ ...options, action: 'preview', storeId });
      setPreview(result);
      setDestinationOptions(options);
      setEditTarget(!result.destination);
    } catch (cause) {
      setError(cause.message);
      setEditTarget(true);
    } finally {
      setBusy('');
    }
  }

  async function search(event) {
    event.preventDefault();
    if (busy || query.trim().length < 2) return;
    setBusy('search');
    setCustomers(null);
    setError('');
    try {
      const result = await requestDestination({ action: 'search-customers', query: query.trim() });
      setCustomers(result.customers);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy('');
    }
  }

  async function run() {
    if (busy || !preview?.destination) return;
    setBusy('export');
    setError('');
    setProgress(null);
    try {
      const result = await exportSavedStoreImages(storeId, setProgress, payload => headquarterDriveRequest(
        payload.action === 'start' ? {
          ...payload, ...destinationOptions, expectedParentId: preview.destination.parentId,
        } : payload
      ));
      setProgress(result);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy('');
    }
  }

  const destination = preview?.destination;
  const canClose = busy !== 'export';
  return (
    <>
      {renderTrigger({ disabled: !storeId || disabled || Boolean(busy), onClick: () => inspect() })}
      {open && (
        <div className="modal-overlay" onClick={() => { if (canClose) setOpen(false); }}>
          <div className="modal-box" role="dialog" aria-modal="true" aria-labelledby="store-drive-title"
            onClick={event => event.stopPropagation()} style={{ maxWidth: 590, padding: 24, maxHeight: '85vh', overflowY: 'auto' }}>
            <h2 id="store-drive-title" style={{ marginTop: 0 }}>Bilder nach Drive</h2>
            {destination && (
              <>
                <p><strong>Speicherort</strong> · {destination.source === 'crm' ? 'CRM-Kundenordner' : 'Abweichender Drive-Ordner'}<br />
                  {destination.path.join(' › ')}
                </p>
                <p><a href={destination.parentUrl} target="_blank" rel="noopener noreferrer">Zielordner in Google Drive öffnen ↗</a></p>
              </>
            )}
            {preview?.previousExportUrl && !progress && (
              <p><a href={preview.previousExportUrl} target="_blank" rel="noopener noreferrer">Letzten Export in Google Drive öffnen ↗</a></p>
            )}
            {preview?.previousConfiguredUrl && editTarget && (
              <p><button type="button" className="btn" disabled={Boolean(busy)}
                onClick={() => inspect({ folderUrl: preview.previousConfiguredUrl })}>Hinterlegten Drive-Link prüfen</button></p>
            )}
            {preview?.destinationError && <p role="alert">{preview.destinationError}</p>}
            {editTarget && (
              <>
                <form onSubmit={search} style={{ margin: '14px 0' }}>
                  <label htmlFor="store-drive-customer">CRM-Kunde suchen</label>
                  <input id="store-drive-customer" value={query} disabled={Boolean(busy)}
                    onChange={event => { setQuery(event.target.value); setCustomers(null); }}
                    placeholder="Unternehmen oder Marke" style={{ width: '100%', margin: '6px 0' }} />
                  <button type="submit" className="btn" disabled={Boolean(busy) || query.trim().length < 2}>Suchen</button>
                  {customers?.length === 0 && <p>Keine CRM-Kunden mit aktivem Drive-Ordner gefunden.</p>}
                  {customers?.length > 0 && <ul>{customers.map(customer => (
                    <li key={customer.id}><button type="button" className="btn" disabled={Boolean(busy)}
                      onClick={() => inspect({ companyId: customer.id })}>{customer.name}</button></li>
                  ))}</ul>}
                </form>
                <form onSubmit={event => { event.preventDefault(); if (isDriveFolderLink(folder)) inspect({ folderUrl: folder.trim() }); }}>
                  <label htmlFor="store-drive-custom-folder">Anderen Drive-Ordner verwenden</label>
                  <input id="store-drive-custom-folder" type="url" value={folder} disabled={Boolean(busy)}
                    onChange={event => setFolder(event.target.value)} placeholder="https://drive.google.com/drive/folders/…"
                    style={{ width: '100%', margin: '6px 0' }} />
                  <button type="submit" className="btn" disabled={Boolean(busy) || !isDriveFolderLink(folder)}>Speicherort prüfen</button>
                </form>
              </>
            )}
            {busy && <p role="status">{busy === 'export' && progress
              ? `${progress.processed} von ${progress.total} Bildern verarbeitet …`
              : busy === 'export' ? 'Export wird gestartet …' : busy === 'search' ? 'CRM-Kunden werden gesucht …' : 'Speicherort wird geprüft …'}</p>}
            {error && <p role="alert">{error}</p>}
            {progress && !busy && !error && (
              <>
                <p role="status">{progress.created} neu, {progress.updated} aktualisiert, {progress.unchanged} bereits aktuell.</p>
                {progress.failures.length > 0 && <details>
                  <summary>{progress.failures.length} Bilder konnten nicht exportiert werden</summary>
                  <ul>{progress.failures.map(item => <li key={item.name}>{item.name}: {item.error}</li>)}</ul>
                </details>}
                <p><a href={progress.folderUrl} target="_blank" rel="noopener noreferrer">Exportordner in Google Drive öffnen ↗</a></p>
              </>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
              {destination && !editTarget && (!progress || progress.failures.length > 0 || error) &&
                <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={run}>Bilder hierher exportieren</button>}
              {!editTarget && <button type="button" className="btn" disabled={Boolean(busy)}
                onClick={() => setEditTarget(true)}>Speicherort ändern</button>}
              {destination?.source === 'custom' &&
                <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => inspect({ useCrm: true })}>CRM-Ordner verwenden</button>}
              <button type="button" className="btn" disabled={!canClose} onClick={() => setOpen(false)}>Schließen</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

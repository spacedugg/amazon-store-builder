export default function StoreProductStatus({ load, onClose }) {
  const job = load.job;
  let message = load.busy ? 'Der Auftrag wird gespeichert …' : '';
  if (job) {
    if (load.running) message = job.status === 'queued' && !job.position
      ? 'Der Produktabruf ist eingeplant.'
      : job.position + ' von ' + job.total + ' ASINs verarbeitet.';
    else if (job.status === 'cancelled') message = 'Produktabruf abgebrochen.';
    else if (job.status === 'error') message = 'Produktabruf unterbrochen.';
    else message = job.total ? 'Produktabruf abgeschlossen.' : 'Alle gespeicherten ASINs wurden bereits geladen oder es sind keine hinterlegt.';
  }
  return (
    <aside aria-label="Produktdaten" style={{ position:'fixed', right:16, bottom:18, zIndex:1200, width:'min(410px, calc(100vw - 32px))', background:'white', color:'#1e293b', padding:16, border:'1px solid #cbd5e1', borderRadius:12, boxShadow:'0 8px 28px #0f172a25' }}>
      <strong>Produktdaten</strong>
      <div role="status" style={{ marginTop:8 }}>
        {message}
        {job?.total > 0 && (
          <>
            {load.running && <progress aria-label="Verarbeitete ASINs" value={job.position} max={job.total} style={{ width:'100%' }} />}
            <div>{job.loaded} geladen{job.failed ? ', ' + job.failed + ' fehlgeschlagen' : ''}.</div>
          </>
        )}
      </div>
      {load.error && <p role="alert">{load.error}</p>}
      {job?.issue && <p>{job.issue}</p>}
      {load.running && <p>Du kannst den Store verlassen. Der Abruf der zuletzt gespeicherten ASINs läuft im Hintergrund weiter.</p>}
      <div style={{ display:'flex', gap:8, marginTop:12 }}>
        <button type="button" className="btn" onClick={onClose}>Schließen</button>
        {load.running && <button type="button" className="btn" disabled={load.busy} onClick={load.cancel}>Abruf stoppen</button>}
      </div>
    </aside>
  );
}

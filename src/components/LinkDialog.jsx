import { useRef, useEffect, useState, useId } from 'react';

// Zeigt einen erzeugten Link (oder eine Fehlermeldung) direkt im Tool an.
// Bewusst KEIN alert()/prompt(): Eingebettet im Salesboard laeuft der Store
// Builder in einem fremden iframe, dort werden Browser Dialoge und die
// Zwischenablage gern blockiert, und der Link waere weg. Hier steht der Link
// immer sichtbar im Feld, kann markiert, kopiert oder geoeffnet werden.
//
// dialog: { kind: 'ok' | 'error' | 'info' | 'confirm' | 'product-loading' | 'customer-options', title, url?, message?, notes?: string[], copied?: boolean }
export default function LinkDialog({ dialog, onClose }) {
  var inputRef = useRef(null);
  var cancelRef = useRef(null);
  var titleId = useId();
  var [mobileEnabled, setMobileEnabled] = useState(dialog?.mobileEnabled ?? true);
  var [copyState, setCopyState] = useState(dialog && dialog.copied ? 'copied' : '');

  useEffect(function() {
    if (dialog && dialog.kind === 'confirm' && cancelRef.current) cancelRef.current.focus();
    if (inputRef.current) {
      try { inputRef.current.focus(); inputRef.current.select(); } catch (e) { /* ignore */ }
    }
  }, [dialog?.kind, dialog?.url]);

  useEffect(function() {
    var onKey = function(e) { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return function() { window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  if (!dialog) return null;
  var isError = dialog.kind === 'error';
  var isConfirm = dialog.kind === 'confirm';
  var isInfo = dialog.kind === 'info'; // nur eine Meldung, kein Link
  var isLoading = dialog.kind === 'product-loading';
  var isCustomerOptions = dialog.kind === 'customer-options';
  var publishNeeded = isCustomerOptions && (!dialog.published || mobileEnabled !== dialog.mobileEnabled);

  var copy = async function() {
    var url = dialog.url || '';
    try {
      await navigator.clipboard.writeText(url);
      setCopyState('copied');
      return;
    } catch (e) { /* Zwischenablage gesperrt, Fallback unten */ }
    try {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
        var ok = document.execCommand && document.execCommand('copy');
        setCopyState(ok ? 'copied' : 'manual');
        return;
      }
    } catch (e) { /* ignore */ }
    setCopyState('manual');
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" role={isConfirm ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby={titleId} style={{ maxWidth: 560, maxHeight: 'calc(100dvh - 32px)', display: 'flex', flexDirection: 'column' }} onClick={function(e) { e.stopPropagation(); }}>
        <div className="modal-header" style={{flexShrink:0}}>
          <span id={titleId} style={isError ? { color: '#b91c1c' } : undefined}>{dialog.title}</span>
          <button className="modal-close" onClick={onClose} title="Schließen" aria-label="Schließen">×</button>
        </div>
        <div style={{ padding: '4px 20px 20px', overflowY: 'auto', minHeight: 0 }}>
          {isCustomerOptions ? (
            <div style={{ paddingBlock: 8 }}>
              <button type="button" className="btn" role="switch" aria-checked={mobileEnabled}
                onClick={function() { setMobileEnabled(!mobileEnabled); }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 9, fontSize: 14 }}>
                <span aria-hidden="true" style={{
                  display: 'inline-flex', alignItems: 'center', justifyContent: mobileEnabled ? 'flex-end' : 'flex-start',
                  width: 34, height: 20, padding: 3, borderRadius: 999, background: mobileEnabled ? '#423CE0' : '#64748b',
                }}>
                  <span style={{ width: 14, height: 14, borderRadius: '50%', background: '#fff' }} />
                </span>
                Mobile Ansicht freigeben
              </button>
              <div style={{ marginTop: 6, color: '#475569', fontSize: 13 }}>
                {mobileEnabled ? 'Kunden können zwischen Desktop und Mobil wechseln.' : 'Kunden sehen nur die Desktop-Variante.'}
              </div>
              {publishNeeded && <p style={{ margin: '10px 0 0', color: '#475569', fontSize: 12 }}>
                Beim Speichern wird der aktuelle Store-Stand veröffentlicht. Die Einstellung gilt für alle Kundenlinks dieses Stores.
              </p>}
            </div>
          ) : isError || isInfo || isConfirm || isLoading ? (
            <>
              <div style={{ fontSize: 13, lineHeight: 1.55, color: '#334155', whiteSpace: 'pre-wrap' }} role={isError ? 'alert' : 'status'}>{dialog.message}</div>
              {isLoading && <progress aria-label="Verarbeitete ASINs" value={dialog.progress.done} max={dialog.progress.total}
                style={{ width: '100%', marginTop: 12 }} />}
            </>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 8 }}>
                <input ref={inputRef} readOnly value={dialog.url || ''}
                  onFocus={function(e) { e.target.select(); }}
                  aria-label="Link"
                  style={{ flex: 1, minWidth: 0, padding: '9px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, fontFamily: 'inherit', color: '#0f172a', background: '#f8fafc' }} />
                <button className="btn btn-primary" onClick={copy}>
                  {copyState === 'copied' || dialog.copied ? 'Kopiert' : 'Kopieren'}
                </button>
              </div>
              {copyState === 'manual' && (
                <div style={{ fontSize: 12, color: '#b45309', marginTop: 8 }}>
                  Der Browser erlaubt hier kein automatisches Kopieren. Der Link ist markiert, mit Strg+C (Mac: Cmd+C) kopieren.
                </div>
              )}
              <div style={{ marginTop: 10 }}>
                <a href={dialog.url} target="_blank" rel="noopener noreferrer"
                  style={{ fontSize: 13, color: '#423CE0', textDecoration: 'none', fontWeight: 600 }}>
                  Link in neuem Tab öffnen ↗
                </a>
              </div>
              {(dialog.notes || []).map(function(n, i) {
                return <div key={i} style={{ fontSize: 12, color: '#64748b', marginTop: 8, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{n}</div>;
              })}
            </>
          )}
        </div>
        <div className="modal-footer" style={{flexShrink:0,padding:'12px 20px',margin:0}}>
          {dialog.onRevoke && <button className="btn" onClick={dialog.onRevoke}>Link widerrufen</button>}
          <button ref={cancelRef} className="btn" onClick={onClose}>{isConfirm || isLoading || isCustomerOptions ? 'Abbrechen' : 'Schließen'}</button>
          {isCustomerOptions && <button type="button" className="btn btn-primary" onClick={function() { dialog.onShare(mobileEnabled); }}>
            {publishNeeded ? 'Speichern & Link anzeigen' : 'Link anzeigen'}
          </button>}
          {isConfirm && <button className="btn btn-primary" style={{background:'#b91c1c'}} onClick={dialog.onConfirm}>Bestehenden Store ersetzen</button>}
        </div>
      </div>
    </div>
  );
}

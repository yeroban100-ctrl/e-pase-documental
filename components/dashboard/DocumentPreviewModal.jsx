'use client';

import { useEffect } from 'react';

import { Icon } from './Icons';

export function DocumentPreviewModal({ preview, onClose, onReady, onError }) {
  useEffect(() => {
    if (!preview) return undefined;
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [preview, onClose]);

  if (!preview) return null;
  return (
    <div className="preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="preview-modal" role="dialog" aria-modal="true" aria-labelledby="document-preview-title">
        <header className="preview-modal-header">
          <div className="preview-modal-title"><span className="eyebrow">Documento generado</span><h2 id="document-preview-title">{preview.title}</h2>{preview.filename && <small title={preview.filename} aria-label={`Archivo: ${preview.filename}`}>{preview.filename}</small>}</div>
          <div className="preview-modal-actions">
            <a className="button preview-download" href={preview.downloadUrl || preview.url} download={preview.filename || undefined}><Icon name="download" /> Descargar PDF</a>
            <button className="icon-button" type="button" aria-label="Cerrar vista previa" title="Cerrar" onClick={onClose}><Icon name="close" /></button>
          </div>
        </header>
        <div className="preview-frame-wrap">
          <iframe title={`Vista previa de ${preview.filename || preview.title}`} src={preview.url} onLoad={onReady} onError={onError} />
        </div>
      </section>
    </div>
  );
}

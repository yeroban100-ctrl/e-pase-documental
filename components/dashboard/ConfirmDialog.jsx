'use client';

import { Icon } from './Icons';

export function ConfirmDialog({ open, title, description, confirmLabel = 'Confirmar', busy, onCancel, onConfirm }) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onCancel()}>
      <section className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-description">
        <button className="icon-button dialog-close" type="button" aria-label="Cerrar" onClick={onCancel}><Icon name="close" /></button>
        <span className="dialog-symbol"><Icon name="trash" size={22} /></span>
        <h2 id="confirm-title">{title}</h2>
        <p id="confirm-description">{description}</p>
        <div className="dialog-actions">
          <button className="button secondary" type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
          <button className="button danger" type="button" onClick={onConfirm} disabled={busy}>{busy ? 'Procesando…' : confirmLabel}</button>
        </div>
      </section>
    </div>
  );
}

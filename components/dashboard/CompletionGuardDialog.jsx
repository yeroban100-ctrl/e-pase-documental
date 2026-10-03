'use client';

import { Icon } from './Icons';

export function CompletionGuardDialog({ open, cases = [], onClose }) {
  if (!open) return null;
  const fieldCount = cases.reduce((total, item) => total + item.missing.length, 0);

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="completion-guard-dialog" role="alertdialog" aria-modal="true" aria-labelledby="completion-guard-title" aria-describedby="completion-guard-description">
        <button className="icon-button dialog-close" type="button" aria-label="Cerrar" onClick={onClose}><Icon name="close" /></button>
        <span className="dialog-symbol completion-guard-symbol"><Icon name="alert" size={22} /></span>
        <h2 id="completion-guard-title">No se puede completar el expediente</h2>
        <p id="completion-guard-description">Primero completa correctamente los 12 campos de la ficha para poder marcar el expediente como completado.</p>
        <div className="completion-missing-summary">Faltan {fieldCount} campo{fieldCount === 1 ? '' : 's'} por completar</div>
        <div className="completion-missing-list">
          {cases.map((item) => (
            <div key={item.id} className="completion-missing-case">
              {cases.length > 1 && <strong>{item.title}</strong>}
              <ul>{item.missing.map((field) => <li key={field}><Icon name="alert" size={13} />{field}</li>)}</ul>
            </div>
          ))}
        </div>
        <div className="dialog-actions"><button className="button primary" type="button" onClick={onClose}>Entendido</button></div>
      </section>
    </div>
  );
}

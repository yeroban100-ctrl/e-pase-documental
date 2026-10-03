'use client';

import { useEffect } from 'react';

import { Icon } from './Icons';

const labels = {
  ifi: 'Informe Final de Ins.',
  resolucion: 'Resolución Final',
  cedula: 'Cédula de notificación',
  all: 'los 3 documentos',
  refresh: 'vistas previas y documentos',
};

export function DocumentOperationOverlay({ operation, onCancel }) {
  useEffect(() => {
    if (!operation) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [operation, onCancel]);

  if (!operation) return null;

  const isPreview = operation.kind === 'preview';
  const isRefresh = operation.type === 'refresh';
  const action = isPreview ? 'Preparando vista previa PDF' : isRefresh ? 'Regenerando documentos oficiales' : 'Generando documento oficial';
  const target = labels[operation.type] || 'documento';
  const job = operation.job;
  const queued = !job || job.status === 'pending';
  const progress = job?.progressTotal ? `${job.progressCurrent || 0}/${job.progressTotal}` : '';
  const status = job?.currentStage === 'retrying'
    ? 'Reintentando automáticamente…'
    : queued
      ? 'En cola; se iniciará en breve…'
        : job?.status === 'processing'
        ? `${isPreview ? 'Convirtiendo la plantilla oficial…' : isRefresh ? 'Actualizando DOCX y PDF desde la plantilla oficial…' : 'Aplicando los datos a la plantilla oficial…'}${progress ? ` ${progress}` : ''}`
        : isPreview ? 'Construyendo el PDF desde la plantilla oficial…' : isRefresh ? 'Actualizando DOCX y PDF desde la plantilla oficial…' : 'Aplicando los datos a la plantilla oficial…';

  return (
    <div className="document-operation-backdrop" role="dialog" aria-modal="true" aria-labelledby="document-operation-title">
      <section className="document-operation-card">
        <div className={`document-operation-icon ${isPreview ? 'preview' : 'generate'}`} aria-hidden="true">
          <Icon name={isPreview ? 'source' : 'file'} size={25} />
        </div>
        <span className="eyebrow">PASE documental</span>
        <h2 id="document-operation-title">{action}</h2>
        <p>{target}</p>
        <div className="document-operation-progress" aria-label="Operación en curso"><i /></div>
        <span className="document-operation-status" aria-live="polite">
          {status}
        </span>
        <button className="button secondary document-operation-cancel" type="button" onClick={onCancel}>
          <Icon name="close" size={15} /> Cancelar
        </button>
      </section>
    </div>
  );
}

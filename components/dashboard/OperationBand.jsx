import { Icon } from './Icons';

const jobLabels = {
  document_analysis: 'Análisis OCR del documento',
  chat_completion: 'Consulta con el asistente',
  legal_document_generation: 'Generación de documentos oficiales',
};

const stageLabels = {
  queued: 'En cola',
  starting: 'Iniciando',
  processing: 'Procesando',
  retrying: 'Reintentando',
  completed: 'Completado',
  failed: 'Requiere atención',
};

function activeJob(jobs) {
  const items = jobs || [];
  return items.find((job) => ['pending', 'processing'].includes(job.status))
    || (items[0]?.status === 'failed' ? items[0] : null);
}

function operationFrom({ jobs, busy, uploading, generating, previewing, notice, error }) {
  if (error) return { tone: 'error', icon: 'alert', title: 'Operación requiere atención', detail: error };

  const job = activeJob(jobs);
  if (job) {
    const current = Number(job.progressCurrent || 0);
    const total = Number(job.progressTotal || 0);
    const stage = stageLabels[job.currentStage] || (job.status === 'pending' ? 'En cola' : 'Procesando');
    return {
      tone: job.status === 'failed' ? 'error' : job.status === 'pending' ? 'pending' : 'working',
      icon: job.status === 'failed' ? 'alert' : job.type === 'document_analysis' ? 'scan' : job.type === 'chat_completion' ? 'bot' : 'file',
      title: job.status === 'failed' ? 'Operación requiere atención' : jobLabels[job.type] || 'Operación en curso',
      detail: job.status === 'failed' ? (job.errorMessage || 'Abre la actividad para revisar el fallo y volver a intentarlo.') : `${stage}${total ? ` · ${current}/${total}` : ''}`,
      progress: total ? Math.min(100, Math.round((current / total) * 100)) : null,
      job,
    };
  }

  if (uploading) return { tone: 'working', icon: 'upload', title: 'Incorporando documentos', detail: 'Los archivos se están preparando para su análisis.' };
  if (generating) return { tone: 'working', icon: 'file', title: 'Generando documentos oficiales', detail: 'Aplicando la ficha a las plantillas vigentes.' };
  if (previewing) return { tone: 'working', icon: 'eye', title: 'Preparando vista previa PDF', detail: 'Convirtiendo la plantilla oficial.' };
  if (busy) return { tone: 'working', icon: 'bot', title: 'Consultando el expediente', detail: 'El asistente está organizando una respuesta basada en las fuentes.' };
  if (notice) return { tone: 'success', icon: 'check', title: 'Operación actualizada', detail: notice };
  return { tone: 'ready', icon: 'check', title: 'Operaciones listas', detail: 'Los análisis, consultas y documentos aparecerán aquí.' };
}

export function OperationBand({ jobs, busy, uploading, generating, previewing, notice, error, retryLabel, onRetry, onDismiss, onOpenActivity }) {
  const operation = operationFrom({ jobs, busy, uploading, generating, previewing, notice, error });
  if (operation.tone === 'ready') return null;
  const createdAt = operation.job?.createdAt ? new Date(operation.job.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }) : null;

  return (
    <section className={`operation-band ${operation.tone}`} aria-live="polite" aria-label="Estado de operaciones">
      <span className="operation-band-icon" aria-hidden="true"><Icon name={operation.icon} size={15} /></span>
      <div className="operation-band-copy">
        <strong>{operation.title}</strong>
        <span>{operation.detail}{createdAt ? ` · inició ${createdAt}` : ''}</span>
      </div>
      {Number.isFinite(operation.progress) && <span className="operation-band-progress" aria-label={`${operation.progress}% completado`}><i style={{ transform: `scaleX(${operation.progress / 100})` }} /></span>}
      <div className="operation-band-actions">
        {operation.job && <button className="operation-link" type="button" onClick={onOpenActivity}>Ver actividad</button>}
        {onRetry && error && <button className="operation-retry" type="button" onClick={onRetry}>{retryLabel || 'Reintentar'}</button>}
        {(notice || error) && <button className="operation-dismiss" type="button" aria-label="Cerrar estado" title="Cerrar" onClick={onDismiss}><Icon name="close" size={13} /></button>}
      </div>
    </section>
  );
}

'use client';

import { useEffect, useRef } from 'react';
import { Icon } from './Icons';
import { getCaseStatusLabel } from '@/lib/case-status';
import { OperationBand } from './OperationBand';

function displayAssistantText(content) {
  const original = String(content || '');
  const cleaned = original
    // Referencias que el modelo puede incluir aunque se le pida una respuesta limpia.
    .replace(/【[^】]*(?:p\.?\s*\d+)?[^】]*】/gi, '')
    .replace(/\[\s*[^\]\n]{1,180},\s*p\.?\s*\d+\s*\]/gi, '')
    .replace(/\n+\s*(?:#{1,6}\s*)?(?:Fuentes consultadas|Análisis completado)\b[\s\S]*$/i, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned || original;
}

function AssistantEvidence({ content, metadata, onOpenSource, onOpenReview }) {
  const citations = metadata?.citations || [];
  const activities = metadata?.activities || [];
  const hasVerificationWarning = /verific|confirm|dud|no se (?:pudo|logró)|inconsisten/i.test(String(content || ''));
  if (!citations.length && !activities.length && !hasVerificationWarning) return null;

  return (
    <aside className="assistant-evidence" aria-label="Evidencia de la respuesta">
      <div className="assistant-evidence-header"><span><Icon name="source" size={14} /> Evidencia consultada</span>{citations.length > 0 && <b>{citations.length} fuente{citations.length === 1 ? '' : 's'}</b>}</div>
      {citations.length > 0 && <div className="assistant-citations">{citations.slice(0, 3).map((citation, index) => (
        <button key={`${citation.documentId}-${citation.page}-${index}`} type="button" className="assistant-citation" onClick={() => onOpenSource?.(citation)} title={`Abrir ${citation.documentName || 'fuente'} · página ${citation.page || 1}`}>
          <Icon name="source" size={13} /><span>{citation.documentName || 'Documento fuente'} · p.{citation.page || 1}</span>
        </button>
      ))}</div>}
      {hasVerificationWarning && <p className="assistant-verification"><Icon name="alert" size={13} />Revisa la ficha antes de usar esta información en un documento oficial.</p>}
      {activities.some((activity) => activity.status === 'failed') && <p className="assistant-verification"><Icon name="alert" size={13} />Una fuente no pudo procesarse completamente.</p>}
      {onOpenReview && <button className="assistant-review-action" type="button" onClick={onOpenReview}><Icon name="edit" size={13} /> Revisar ficha</button>}
    </aside>
  );
}

export function ChatPanel({
  detail,
  selected,
  text,
  onTextChange,
  onSend,
  busy,
  uploading,
  onUpload,
  notice,
  error,
  dragActive,
  dragZone,
  onCreate,
  onBulkUpload,
  onDismissNotice,
  onDismissError,
  onRetry,
  retryLabel = 'Reintentar',
  jobs = [],
  generating,
  previewing,
  onOpenActivity,
  onOpenReview,
  onOpenSource,
}) {
  const messagesRef = useRef(null);
  const firstRunUploadRef = useRef(null);
  useEffect(() => {
    if (messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
  }, [detail?.messages, busy]);

  const documentCount = detail?.documents?.length || 0;
  const pageCount = detail?.documents?.reduce((total, document) => total + (document.pageCount || 0), 0) || 0;

  return (
    <section className={`workspace-panel chat-panel ${dragActive ? 'drag-active' : ''}`} aria-label="Asistente documental">
      <header className="chat-header">
        <div><span className="eyebrow assistant-eyebrow">Asistente documental</span><h1 className="case-title-header" title={detail?.case?.title || 'Selecciona un expediente'}>{detail?.case?.title || 'Selecciona un expediente'}</h1></div>
        {selected && <span className={`case-active-status ${detail?.case?.status || 'active'}`}><i aria-hidden="true" />Expediente {getCaseStatusLabel(detail?.case?.status).toLowerCase()}</span>}
      </header>

      {selected && (
        <div className="case-context"><span>i</span><strong>{documentCount} documento{documentCount === 1 ? '' : 's'} indexado{documentCount === 1 ? '' : 's'}</strong><i />{pageCount} página{pageCount === 1 ? '' : 's'}<i />Información persistente del expediente</div>
      )}

      <div className="chat-stage">
        <div className="chat-watermark" aria-hidden="true" />
        <div className="message-list" ref={messagesRef}>
          {detail?.messages?.length ? detail.messages.map((message, index) => (
            <article className={`message-row ${message.role}`} key={message.id || `${message.role}-${index}`}>
              {message.role === 'assistant' && <span className="message-avatar"><Icon name="bot" /></span>}
              <div className="message-content">
                <div className="message-bubble">{message.role === 'assistant' && <span className="message-kicker">Respuesta basada en el expediente</span>}{message.role === 'assistant' ? displayAssistantText(message.content) : (message.content || (busy ? 'Preparando respuesta…' : ''))}</div>
                {message.role === 'assistant' && <AssistantEvidence content={message.content} metadata={message.metadata} onOpenSource={onOpenSource} onOpenReview={onOpenReview} />}
                {message.createdAt && <time>{new Date(message.createdAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}</time>}
              </div>
            </article>
          )) : selected ? (
            <div className="chat-empty chat-empty-selected"><span><Icon name="bot" size={26} /></span><h2>Consulta este expediente</h2><p>Adjunta una papeleta o PDF y pregunta sobre sus datos. Recibirás respuestas claras basadas en el expediente.</p><div className="chat-steps" aria-label="Pasos para analizar un expediente"><span><b>1</b> Adjunta el documento</span><span><b>2</b> Espera el análisis</span><span><b>3</b> Revisa las propuestas</span></div></div>
          ) : (
            <div className="chat-empty onboarding-empty">
              <span><Icon name="bot" size={26} /></span>
              <h2>Comienza un expediente</h2>
              <p>Crea un expediente o carga varias imágenes para iniciar el análisis documental.</p>
              <div className="empty-actions">
                <button className="button primary" type="button" onClick={onCreate}><Icon name="plus" size={16} /> Crear expediente</button>
                <button className="button secondary" type="button" onClick={() => firstRunUploadRef.current?.click()}><Icon name="upload" size={16} /> Cargar imágenes</button>
              </div>
              <input ref={firstRunUploadRef} className="sr-only" type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(event) => { onBulkUpload?.(event.target.files); event.target.value = ''; }} />
            </div>
          )}
        </div>

        <OperationBand jobs={jobs} busy={busy} uploading={uploading} generating={generating} previewing={previewing} notice={notice} error={error} retryLabel={retryLabel} onRetry={onRetry} onDismiss={() => { if (error) onDismissError(); else onDismissNotice(); }} onOpenActivity={onOpenActivity} />
        {dragActive && dragZone === 'chat' && <div className="drop-overlay"><span><Icon name="upload" size={28} /></span><strong>Suelta los documentos para incorporarlos</strong><p>PDF, JPEG, PNG o WebP · máximo 25 MB por archivo</p></div>}
      </div>

      <div className="chat-composer" aria-label="Redactar consulta">
        <div className="composer-input">
          <textarea
            aria-label="Pregunta sobre tus documentos"
            value={text}
            onChange={(event) => onTextChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                onSend();
              }
            }}
            placeholder="Pregunta sobre tus documentos…"
            disabled={!selected || busy}
            rows={2}
          />
        </div>
        <div className="composer-actions" aria-label="Acciones del mensaje">
          <label className={`attach-button ${uploading ? 'is-busy' : ''}`} htmlFor="document-upload" title="Adjuntar documentos" aria-label="Adjuntar documentos"><Icon name="attach" size={20} /><span className="sr-only">Adjuntar documentos</span></label>
          <input id="document-upload" className="sr-only" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" disabled={uploading || !selected} onChange={onUpload} />
          <button className={`button primary send-button ${busy ? 'is-busy' : ''}`} type="button" onClick={onSend} disabled={!selected || busy || !text.trim()} aria-label={busy ? 'Consultando' : 'Enviar mensaje'} title={busy ? 'Consultando' : 'Enviar mensaje'}><Icon name={busy ? 'refresh' : 'sendModern'} size={18} /><span className="send-button-text">{busy ? 'Consultando…' : 'Enviar'}</span></button>
        </div>
      </div>
    </section>
  );
}

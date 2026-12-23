'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { isValidPaseField, PASE_FIELDS } from '@/lib/pase';
import { Icon } from './Icons';

const requirements = {
  resolucion: ['resol', 'ifi', 'nombre', 'dni', 'fecha_infr', 'papeleta', 'placa', 'distrito', 'provincia', 'departamento', 'domicilio', 'infraccion'],
  ifi: ['ifi', 'nombre', 'dni', 'fecha_infr', 'papeleta', 'placa', 'distrito', 'provincia', 'departamento', 'domicilio', 'infraccion'],
  cedula: ['resol', 'ifi', 'nombre', 'dni', 'distrito', 'provincia', 'departamento', 'domicilio'],
};

function isFieldValid(field) {
  return isValidPaseField(field?.fieldKey, field?.value);
}

const GEO_KEYS = new Set(['distrito', 'provincia', 'departamento']);

function fieldValue(value) {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function normalizeLocation(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es-PE')
    .trim();
}

function uniqueSorted(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es-PE'));
}

function GeographyInput({ field, value, fieldsByKey, catalog, onChange, onBlur }) {
  const department = fieldValue(fieldsByKey.department?.value);
  const province = fieldValue(fieldsByKey.province?.value);
  const query = normalizeLocation(value);
  const options = useMemo(() => {
    if (!catalog?.length) return [];

    const departmentMatch = normalizeLocation(department);
    const provinceMatch = normalizeLocation(province);
    const rows = catalog.filter((row) => {
      if (field.fieldKey === 'departamento') return true;
      if (departmentMatch && normalizeLocation(row.department) !== departmentMatch) return false;
      if (field.fieldKey === 'provincia') return true;
      if (provinceMatch && normalizeLocation(row.province) !== provinceMatch) return false;
      return true;
    });

    const names = field.fieldKey === 'departamento'
      ? rows.map((row) => row.department)
      : field.fieldKey === 'provincia'
        ? rows.map((row) => row.province)
        : rows.map((row) => row.district);

    return uniqueSorted(names).filter((name) => !query || normalizeLocation(name).includes(query));
  }, [catalog, department, field.fieldKey, province, query]);

  const listId = `geo-options-${field.id}`;
  return (
    <>
      <input
        type="text"
        list={listId}
        value={value}
        autoComplete="off"
        aria-autocomplete="list"
        aria-label={`${field.label}. Escribe para ver sugerencias`}
        placeholder={catalog ? 'Escribe para buscar…' : undefined}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
      />
      <datalist id={listId}>
        {options.map((option) => <option key={option} value={option} />)}
      </datalist>
    </>
  );
}

function SourceButton({ source, onOpenSource }) {
  if (!source) return <span>Sin fuente</span>;
  return <button className="source-link" type="button" onClick={() => onOpenSource(source)}>Ver fuente · p.{source.page}</button>;
}

const auditActionLabels = {
  case_created: 'Expediente creado',
  case_updated: 'Expediente actualizado',
  case_status_changed: 'Estado actualizado',
  document_uploaded: 'Documento incorporado',
  document_analyzed: 'Análisis completado',
  proposal_accepted: 'Propuesta aceptada',
  proposal_rejected: 'Propuesta rechazada',
  field_edited: 'Campo editado',
  document_previewed: 'Vista previa generada',
  documents_generated: 'Documentos generados',
  case_deleted: 'Expediente eliminado',
};

function auditDetail(event) {
  const details = event.details || {};
  if (event.action === 'field_edited') return `${details.label || details.fieldKey || 'Campo'}: ${details.from || 'Sin completar'} → ${details.to || 'Sin completar'}`;
  if (details.documentName) return `${details.documentName}${details.pages ? ` · ${details.pages} página${details.pages === 1 ? '' : 's'}` : ''}`;
  if (details.documents?.length) return details.documents.join(' · ');
  if (details.title) return details.title;
  if (details.from || details.to) return `${details.from || '—'} → ${details.to || '—'}`;
  return '';
}

function ProposalActions({ proposal, onResolve, onAccept, canAccept, placement = 'bottom' }) {
  return (
    <div className={`proposal-actions ${placement === 'top' ? 'proposal-actions-top' : ''}`}>
      <button className="button secondary compact" type="button" onClick={() => onResolve(proposal, false)}>Rechazar</button>
      <button className="button success compact" type="button" disabled={!canAccept} onClick={onAccept}>Aplicar seleccionados</button>
    </div>
  );
}

function ProposalCard({ proposal, fieldsByKey, onResolve, onOpenSource }) {
  const proposedFields = proposal.payload?.fields || [];
  const [selectedKeys, setSelectedKeys] = useState(() => proposedFields.filter((field) => !field.verificationRequired).map((field) => field.fieldKey));
  const [fieldEdits, setFieldEdits] = useState({});

  function toggleField(fieldKey) {
    setSelectedKeys((current) => current.includes(fieldKey) ? current.filter((key) => key !== fieldKey) : [...current, fieldKey]);
  }

  function acceptSelected() {
    const uncertain = proposedFields.filter((field) => selectedKeys.includes(field.fieldKey) && field.verificationRequired);
    onResolve(proposal, true, {
      selectedFieldKeys: selectedKeys,
      confirmedFieldKeys: uncertain.map((field) => field.fieldKey),
      fieldOverrides: Object.fromEntries(uncertain.map((field) => [field.fieldKey, fieldEdits[field.fieldKey] ?? fieldValue(field.value)])),
    });
  }

  return (
    <article className="proposal-card">
      <header><div><span className="proposal-kicker">Propuesta pendiente</span><h3>{`${proposedFields.length} campo${proposedFields.length === 1 ? '' : 's'} por revisar`}</h3></div><div className="proposal-header-meta"><time>{new Date(proposal.createdAt).toLocaleDateString('es-PE')}</time><ProposalActions proposal={proposal} onResolve={onResolve} onAccept={acceptSelected} canAccept={selectedKeys.length > 0} placement="top" /></div></header>
      {proposedFields.some((field) => field.verificationRequired) && <p className="proposal-review-hint">Los campos dudosos no se aplicarán hasta que los cotejes con la papeleta y los selecciones.</p>}
      <div className="proposal-changes">{proposedFields.map((field) => {
          const current = fieldsByKey[field.fieldKey];
          const source = field.sources?.[0];
          return (
            <div className="proposal-change" key={field.fieldKey}>
              <strong>{field.label || field.fieldKey}{field.derivedFrom && <em className="proposal-derived">Derivado de {field.derivedFrom.toUpperCase()}</em>}</strong>
              <div><span><small>Valor actual</small>{fieldValue(current?.value) || 'Sin completar'}</span><i>→</i><span className="proposed"><small>Valor propuesto</small>{fieldValue(field.value)}</span></div>
              <footer><b>{Math.round((field.confidence || 0) * 100)}% confianza</b>{field.verificationRequired && <em className="proposal-verification-warning" title={field.verificationReason || 'La lectura requiere cotejo visual.'}>Requiere verificación</em>}<SourceButton source={source} onOpenSource={onOpenSource} /></footer>
              {field.verificationRequired && <>
                {field.alternatives?.length > 0 && <small className="proposal-alternatives">Otras lecturas: {field.alternatives.map((item) => fieldValue(item.value)).join(' · ')}</small>}
                <label className="proposal-correction">Valor cotejado con la papeleta<input type="text" value={fieldEdits[field.fieldKey] ?? fieldValue(field.value)} onChange={(event) => setFieldEdits((current) => ({ ...current, [field.fieldKey]: event.target.value }))} /></label>
              </>}
              <label className="proposal-field-selection"><input type="checkbox" checked={selectedKeys.includes(field.fieldKey)} onChange={() => toggleField(field.fieldKey)} />{field.verificationRequired ? 'He cotejado este dato con la papeleta; aplicarlo' : 'Aplicar este campo'}</label>
            </div>
          );
        })}</div>
      <ProposalActions proposal={proposal} onResolve={onResolve} onAccept={acceptSelected} canAccept={selectedKeys.length > 0} />
    </article>
  );
}

function FieldCard({ field, fieldsByKey, ubigeoCatalog, savingFields, onFieldChange, onSaveField, onOpenSource }) {
  const valid = isFieldValid(field);
  const lowConfidence = field.confidence != null && Number(field.confidence) < .88;
  const needsReview = !valid || lowConfidence;
  return (
    <label className={`pase-field ${valid ? 'complete' : 'missing'} ${needsReview ? 'requires-review' : ''}`} key={field.id}>
      <span className="field-label">{field.label}{savingFields.includes(field.id) && <small>Guardando…</small>}<span className={`field-status ${needsReview ? 'review' : valid ? 'valid' : 'invalid'}`} role="img" aria-label={needsReview ? `${field.label}: requiere revisión` : `${field.label}: confirmado`} title={needsReview ? 'Campo que requiere revisión' : 'Campo confirmado'}><Icon name={needsReview ? 'alert' : 'check'} size={13} /></span></span>
      {GEO_KEYS.has(field.fieldKey) ? (
        <GeographyInput
          field={field}
          value={fieldValue(field.value)}
          fieldsByKey={fieldsByKey}
          catalog={ubigeoCatalog}
          onChange={(value) => onFieldChange(field.id, value)}
          onBlur={() => onSaveField(field)}
        />
      ) : (
        <input type={field.fieldType === 'date' ? 'date' : 'text'} value={fieldValue(field.value)} maxLength={field.fieldKey === 'infraccion' ? 4 : undefined} pattern={field.fieldKey === 'infraccion' ? '[LMG]-[0-9]{2}' : undefined} title={field.fieldKey === 'infraccion' ? 'Usa el formato L-00, M-00 o G-00' : undefined} placeholder={field.fieldKey === 'infraccion' ? 'Ej. G-12' : undefined} onChange={(event) => onFieldChange(field.id, event.target.value)} onBlur={() => onSaveField(field)} />
      )}
      <footer><span className={needsReview ? 'field-note attention' : 'field-note'}>{needsReview ? (!valid ? 'falta completar' : 'revisar dato') : 'correcto'}</span>{field.confidence != null && <b className={lowConfidence ? 'low-confidence' : ''}>{Math.round(field.confidence * 100)}%</b>}<SourceButton source={field.sources?.[0]} onOpenSource={onOpenSource} /></footer>
    </label>
  );
}

export function ReviewPanel({ detail, activeTab, onTabChange, onFieldChange, onSaveField, savingFields, onResolveProposal, onOpenSource, onDownload, onPreview, onRegenerate, generating, previewing, documentsStale }) {
  const [ubigeoCatalog, setUbigeoCatalog] = useState([]);
  const [auditAction, setAuditAction] = useState('all');
  const [auditDate, setAuditDate] = useState('');
  const reviewScrollRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/data/peru-ubigeo.json', { cache: 'force-cache' })
      .then((response) => (response.ok ? response.json() : []))
      .then((rows) => {
        if (!cancelled && Array.isArray(rows)) setUbigeoCatalog(rows);
      })
      .catch(() => {
        // Manual entry remains available if the optional catalog cannot load.
      });
    return () => { cancelled = true; };
  }, []);

  // Al volver a Datos (por ejemplo, después de aceptar una propuesta),
  // mostrar siempre los primeros campos de la ficha.
  useEffect(() => {
    if (activeTab !== 'data' || !reviewScrollRef.current) return;
    reviewScrollRef.current.scrollTop = 0;
  }, [activeTab]);

  const fields = useMemo(
    () => detail?.fields?.filter((field) => PASE_FIELDS.some((item) => item.fieldKey === field.fieldKey)) || [],
    [detail?.fields],
  );
  const fieldsByKey = useMemo(() => Object.fromEntries(fields.map((field) => [field.fieldKey, field])), [fields]);
  const pending = detail?.proposals?.filter((proposal) => proposal.status === 'pending') || [];
  const completed = fields.filter(isFieldValid).length;
  const attentionCount = fields.filter((field) => !isFieldValid(field) || (field.confidence != null && Number(field.confidence) < .88)).length;
  const fieldsSaving = savingFields.length > 0;
  const missingFor = (type) => requirements[type].filter((key) => !isFieldValid(fieldsByKey[key]));
  const allMissing = [...new Set(Object.values(requirements).flat())].filter((key) => !isFieldValid(fieldsByKey[key]));
  const auditEvents = useMemo(() => detail?.auditEvents || [], [detail?.auditEvents]);
  const auditActions = useMemo(() => [...new Set(auditEvents.map((event) => event.action))], [auditEvents]);
  const filteredAuditEvents = useMemo(() => auditEvents.filter((event) => {
    const actionMatches = auditAction === 'all' || event.action === auditAction;
    const dateMatches = !auditDate || String(event.createdAt || '').slice(0, 10) === auditDate;
    return actionMatches && dateMatches;
  }), [auditAction, auditDate, auditEvents]);
  const generatedDocuments = detail?.generatedDocuments || [];
  const currentDocuments = generatedDocuments.filter((document) => document.isCurrent !== false && document.hasBinary);
  const latestDocument = [...generatedDocuments].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];

  function exportAudit() {
    const header = ['Fecha', 'Actor', 'Acción', 'Resumen', 'Detalle'];
    const rows = filteredAuditEvents.map((event) => [
      new Date(event.createdAt).toLocaleString('es-PE'),
      event.actor || 'Usuario autenticado',
      auditActionLabels[event.action] || event.action,
      event.summary,
      auditDetail(event),
    ]);
    const csv = [header, ...rows].map((row) => row.map((value) => `"${String(value || '').replaceAll('"', '""')}"`).join(';')).join('\n');
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `historial-${detail?.case?.title || 'expediente'}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function printAudit() {
    const popup = window.open('', '_blank', 'width=900,height=700');
    if (!popup) return;
    const escapeHtml = (value) => String(value || '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
    const rows = filteredAuditEvents.map((event) => `<tr><td>${escapeHtml(new Date(event.createdAt).toLocaleString('es-PE'))}</td><td>${escapeHtml(auditActionLabels[event.action] || event.action)}</td><td>${escapeHtml(event.summary)}</td><td>${escapeHtml(auditDetail(event))}</td><td>${escapeHtml(event.actor || 'Usuario autenticado')}</td></tr>`).join('');
    popup.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Historial de actividad</title><style>body{font:12px Arial,sans-serif;color:#142b3d;padding:28px}h1{font-size:20px;margin:0 0 4px}p{color:#657989;margin:0 0 18px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d9e3e8;padding:8px;text-align:left;vertical-align:top}th{background:#e9f3fb;font-size:11px}td{font-size:10px}@media print{button{display:none}}</style></head><body><h1>Historial de actividad</h1><p>${escapeHtml(detail?.case?.title || 'Expediente')} · Generado ${escapeHtml(new Date().toLocaleString('es-PE'))}</p><table><thead><tr><th>Fecha</th><th>Acción</th><th>Resumen</th><th>Detalle</th><th>Actor</th></tr></thead><tbody>${rows}</tbody></table></body></html>`);
    popup.document.close();
    popup.focus();
    popup.setTimeout(() => popup.print(), 180);
  }

  return (
    <aside className="workspace-panel review-panel" aria-label="Revisión PASE">
      <header className="review-header">
        <div><h1 className="review-title-inline">Ficha de trámite - PASE</h1></div><strong>{completed} de {PASE_FIELDS.length} campos completos</strong>
        <div className={`completion-bar ${completed === PASE_FIELDS.length ? 'complete' : 'incomplete'}`} role="progressbar" aria-valuemin="0" aria-valuemax={PASE_FIELDS.length} aria-valuenow={completed} aria-label={`${completed} de ${PASE_FIELDS.length} campos completos`}><i style={{ transform: `scaleX(${completed / PASE_FIELDS.length})` }} /></div>
      </header>
      <nav className="review-tabs" aria-label="Secciones de revisión">
        <button className={activeTab === 'data' ? 'active' : ''} type="button" onClick={() => onTabChange('data')}>Datos</button>
        <button className={activeTab === 'proposals' ? 'active' : ''} type="button" onClick={() => onTabChange('proposals')}>Propuestas <span>{pending.length}</span></button>
        <button className={activeTab === 'documents' ? 'active' : ''} type="button" onClick={() => onTabChange('documents')}>Documentos</button>
        <button className={activeTab === 'activity' ? 'active' : ''} type="button" onClick={() => onTabChange('activity')}>Actividad <span>{auditEvents.length}</span></button>
        <button className={`review-regenerate-button ${documentsStale ? 'stale' : ''}`} type="button" title="Regenerar vistas previas y documentos descargables" aria-label="Regenerar vistas previas y documentos descargables" disabled={Boolean(generating) || Boolean(previewing) || fieldsSaving || allMissing.length > 0} onClick={onRegenerate}><Icon name="refresh" size={14} /><span>Regenerar</span></button>
      </nav>

      <div className="review-scroll" ref={reviewScrollRef}>
        {activeTab === 'data' && (
          <>
            {pending[0] && <ProposalCard key={pending[0].id} proposal={pending[0]} fieldsByKey={fieldsByKey} onResolve={onResolveProposal} onOpenSource={onOpenSource} />}
            <section className="field-group unified-fields">
<header><div><h2>DATOS DEL EXPEDIENTE</h2></div>{attentionCount > 0 && <small className="compact-fields-alert" role="status">{attentionCount} por completar o revisar</small>}</header>
              <div className="field-grid">{fields.map((field) => <FieldCard key={field.id} field={field} fieldsByKey={fieldsByKey} ubigeoCatalog={ubigeoCatalog} savingFields={savingFields} onFieldChange={onFieldChange} onSaveField={onSaveField} onOpenSource={onOpenSource} />)}</div>
            </section>
          </>
        )}

        {activeTab === 'proposals' && <div className="proposal-list">{pending.map((proposal) => <ProposalCard key={proposal.id} proposal={proposal} fieldsByKey={fieldsByKey} onResolve={onResolveProposal} onOpenSource={onOpenSource} />)}{!pending.length && <div className="large-empty"><span><Icon name="check" /></span><h2>Todo revisado</h2><p>No hay propuestas pendientes para este expediente.</p></div>}</div>}

        {activeTab === 'documents' && <div className="generated-list">
          <section className={`document-version-summary ${documentsStale ? 'stale' : currentDocuments.length ? 'current' : 'empty'}`} aria-label="Estado de versiones documentales">
            <span className="document-version-icon"><Icon name={documentsStale ? 'alert' : currentDocuments.length ? 'check' : 'file'} size={14} /></span>
            <div><strong>{documentsStale ? 'Datos modificados' : currentDocuments.length ? 'Documentos vigentes' : 'Aún sin documentos generados'}</strong><small>{documentsStale ? 'Las vistas previas y descargas requieren regeneración.' : currentDocuments.length ? `${currentDocuments.length} archivo${currentDocuments.length === 1 ? '' : 's'} actualizado${currentDocuments.length === 1 ? '' : 's'}` : 'Completa la ficha para generar la primera versión.'}</small></div>
            {latestDocument?.createdAt && <time title={new Date(latestDocument.createdAt).toLocaleString('es-PE')}>{new Date(latestDocument.createdAt).toLocaleDateString('es-PE')}</time>}
          </section>
          <h2>Historial de generación</h2>{detail?.generatedDocuments?.map((document) => {
          const format = document.format || (document.mimeType === 'application/pdf' ? 'pdf' : 'docx');
          return <article className={document.isCurrent === false ? 'stale' : ''} key={document.id}><span><Icon name="file" /></span><div><strong>{document.filename}</strong><small>{format.toUpperCase()} · {new Date(document.createdAt).toLocaleString('es-PE')}</small>{document.isCurrent === false && <small className="generated-stale">Desactualizado · Regenera los documentos</small>}</div>{document.hasBinary && document.isCurrent !== false ? <a className="generated-download" href={`/api/generated-documents/${document.id}?download=1`} download={document.filename} title={`Descargar ${document.filename}`} aria-label={`Descargar ${document.filename}`}><Icon name="download" size={14} /></a> : <small className="generated-unavailable">{document.isCurrent === false ? 'Requiere regeneración' : 'No disponible'}</small>}</article>;
          })}{!detail?.generatedDocuments?.length && <div className="large-empty"><span><Icon name="file" /></span><h2>Sin documentos generados</h2><p>Completa la ficha y utiliza los botones inferiores.</p></div>}</div>}

        {activeTab === 'activity' && (
          <div className="audit-panel">
            <div className="audit-toolbar">
              <label>Acción<select value={auditAction} onChange={(event) => setAuditAction(event.target.value)}><option value="all">Todas</option>{auditActions.map((action) => <option key={action} value={action}>{auditActionLabels[action] || action}</option>)}</select></label>
              <label>Fecha<input type="date" value={auditDate} onChange={(event) => setAuditDate(event.target.value)} /></label>
              <div className="audit-export-actions"><button className="button secondary compact" type="button" onClick={printAudit} disabled={!filteredAuditEvents.length}><Icon name="file" size={14} /> PDF</button><button className="button secondary compact" type="button" onClick={exportAudit} disabled={!filteredAuditEvents.length}><Icon name="download" size={14} /> CSV</button></div>
            </div>
            {filteredAuditEvents.length ? (
              <ol className="audit-timeline">{filteredAuditEvents.map((event) => <li key={event.id}><span className="audit-dot" aria-hidden="true"><Icon name={event.action.includes('proposal') ? 'check' : event.action.includes('document') ? 'file' : 'edit'} size={13} /></span><div><strong>{auditActionLabels[event.action] || event.action}</strong><p>{event.summary}</p>{auditDetail(event) && <small>{auditDetail(event)}</small>}<time>{new Date(event.createdAt).toLocaleString('es-PE')} · {event.actor || 'Usuario autenticado'}</time></div></li>)}</ol>
            ) : <div className="large-empty"><span><Icon name="activity" /></span><h2>Sin actividad</h2><p>No hay eventos que coincidan con los filtros seleccionados.</p></div>}
          </div>
        )}
      </div>

      <section className="document-generator-compact">
        <div className="generator-heading"><div><span><Icon name="file" /></span><h2>GENERAR DOCUMENTOS</h2></div><div className="generator-statuses">{documentsStale && <strong className="generator-stale-status">Cambios pendientes de regenerar</strong>}{allMissing.length > 0 && <strong>Faltan {allMissing.slice(0, 2).map((key) => fieldsByKey[key]?.label || key.toUpperCase()).join(' e ')}</strong>}</div></div>
        <div className="generator-buttons">
          {[['ifi', 'Informe Final de Ins.'], ['resolucion', 'Resolución Final'], ['cedula', 'Cédula de notificación']].map(([type, label]) => {
            const missing = missingFor(type);
            const ready = missing.length === 0;
            return (
              <div className="generator-option" key={type}>
                <span className="generator-document-label" title={label}>{label}</span>
                <p className={`generator-readiness ${ready ? 'ready' : 'pending'}`} aria-live="polite">{ready ? <><Icon name="check" size={12} /> Listo para generar</> : <>Faltan: {missing.slice(0, 3).map((key) => fieldsByKey[key]?.label || key.toUpperCase()).join(', ')}{missing.length > 3 ? ` +${missing.length - 3}` : ''}</>}</p>
                <div className="generator-actions">
                  <button className="button secondary" type="button" title={`Descargar ${label} en Word`} aria-label={`Descargar ${label} en Word`} disabled={Boolean(generating) || Boolean(previewing) || fieldsSaving || !ready} onClick={() => onDownload(type)}><Icon name="download" /><span>DOCX</span></button>
                  <button className="button preview-option" type="button" title={`Vista previa PDF de ${label}`} aria-label={`Vista previa PDF de ${label}`} disabled={Boolean(generating) || Boolean(previewing) || fieldsSaving || !ready} onClick={() => onPreview(type)}><Icon name="eye" /><span>PDF</span></button>
                </div>
              </div>
            );
          })}
        </div>
        <button className="button success download-all" type="button" disabled={Boolean(generating) || Boolean(previewing) || fieldsSaving || allMissing.length > 0} onClick={() => onDownload('all')}><Icon name="download" />{generating === 'all' ? 'Generando documentos…' : 'Descargar los 3'}</button>
      </section>
    </aside>
  );
}

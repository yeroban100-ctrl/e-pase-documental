'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icons';
import { getCaseStatusLabel } from '@/lib/case-status';

const statusLabels = {
  analyzed: 'Analizado',
  failed: 'Pendiente',
  processing: 'Analizando',
  uploaded: 'Guardado',
};

function formatBytes(bytes = 0) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function CaseSidebar({
  cases,
  selected,
  detail,
  filter,
  onFilterChange,
  onSelect,
  onCreate,
  onBulkUpload,
  uploading = false,
  dragActive = false,
  onRename,
  onToggleCompletion,
  onStatusChange,
  onDuplicate,
  onRequestDelete,
  onOpenDocument,
  onRetryDocument,
  onRequestDeleteDocument,
  selectedCaseIds = [],
  onToggleCaseSelection,
  onClearCaseSelection,
  onBulkComplete,
  onBulkDelete,
  analyzingIds,
  actionBusy,
}) {
  const [openMenu, setOpenMenu] = useState(null);
  const [menuPosition, setMenuPosition] = useState(null);
  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const holdTimer = useRef(null);
  const holdTriggered = useRef(false);
  const bulkUploadRef = useRef(null);
  const menuButtonRefs = useRef(new Map());
  const menuRef = useRef(null);

  useEffect(() => {
    function close(event) {
      if (event.key === 'Escape') setOpenMenu(null);
      if (event.type === 'pointerdown' && !event.target.closest('.case-card, .context-menu')) setOpenMenu(null);
    }
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', close);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', close);
    };
  }, []);

  useEffect(() => () => clearTimeout(holdTimer.current), []);

  function calculateMenuPosition(button, menuSize = { width: 180, height: 150 }) {
    if (!button || typeof window === 'undefined') return null;
    const rect = button.getBoundingClientRect();
    const padding = 8;
    const gap = 6;
    const left = Math.min(Math.max(padding, rect.right - menuSize.width), Math.max(padding, window.innerWidth - menuSize.width - padding));
    const canOpenBelow = rect.bottom + gap + menuSize.height <= window.innerHeight - padding;
    const top = canOpenBelow
      ? rect.bottom + gap
      : Math.max(padding, rect.top - menuSize.height - gap);
    return { top, left };
  }

  useLayoutEffect(() => {
    if (!openMenu) {
      setMenuPosition(null);
      return undefined;
    }

    function reposition() {
      const button = menuButtonRefs.current.get(openMenu);
      if (!button) return;
      const measuredMenu = menuRef.current?.getBoundingClientRect();
      setMenuPosition(calculateMenuPosition(button, measuredMenu ? { width: measuredMenu.width, height: measuredMenu.height } : undefined));
    }

    reposition();
    window.addEventListener('resize', reposition);
    document.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      document.removeEventListener('scroll', reposition, true);
    };
  }, [openMenu]);

  function toggleCaseMenu(caseId, event) {
    event.stopPropagation();
    if (openMenu === caseId) {
      setOpenMenu(null);
      return;
    }
    setMenuPosition(calculateMenuPosition(event.currentTarget));
    setOpenMenu(caseId);
  }

  function beginHold(caseId, event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    clearTimeout(holdTimer.current);
    holdTriggered.current = false;
    holdTimer.current = setTimeout(() => {
      holdTriggered.current = true;
      onToggleCaseSelection(caseId);
    }, 550);
  }

  function endHold() {
    clearTimeout(holdTimer.current);
  }

  function activateCase(caseId) {
    if (holdTriggered.current) {
      holdTriggered.current = false;
      return;
    }
    if (selectedCaseIds.length) onToggleCaseSelection(caseId);
    else onSelect(caseId);
  }

  const activeCount = cases.filter((item) => item.status !== 'completed').length;
  const completedCount = cases.filter((item) => item.status === 'completed').length;
  const visibleCases = cases.filter((item) => filter === 'completed' ? item.status === 'completed' : item.status !== 'completed');
  const allVisibleSelected = visibleCases.length > 0 && visibleCases.every((item) => selectedCaseIds.includes(item.id));

  function toggleAllVisible() {
    if (allVisibleSelected) {
      visibleCases.forEach((item) => { if (selectedCaseIds.includes(item.id)) onToggleCaseSelection(item.id); });
    } else {
      visibleCases.forEach((item) => { if (!selectedCaseIds.includes(item.id)) onToggleCaseSelection(item.id); });
    }
  }

  return (
    <aside className="workspace-panel case-sidebar" aria-label="Expedientes">
      {dragActive && (
        <div className="case-drop-overlay" aria-hidden="true">
          <span><Icon name="upload" size={28} /></span>
          <strong>Suelta aquí para crear expedientes</strong>
          <p>Se creará un expediente independiente por cada PDF o imagen</p>
        </div>
      )}
      <div className="section-heading">
        <div><h1 className="section-title-inline">Registro de expedientes</h1></div>
        <span className="count-badge">{cases.length}</span>
      </div>
      <div className="case-create-actions">
        <button className="button primary new-case-button" type="button" onClick={onCreate} disabled={uploading}><Icon name="plus" /> Nuevo expediente</button>
        <button className="button secondary bulk-upload-button" type="button" onClick={() => bulkUploadRef.current?.click()} disabled={uploading} title="Crear un expediente por cada documento"><Icon name="upload" /> Cargar imágenes</button>
        <input ref={bulkUploadRef} className="sr-only" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" disabled={uploading} onChange={(event) => { onBulkUpload(event.target.files); event.target.value = ''; }} />
      </div>
      <div className="segmented-control" aria-label="Filtrar expedientes">
        <button className={filter === 'active' ? 'active' : ''} type="button" onClick={() => onFilterChange('active')}>Activos <span>{activeCount}</span></button>
        <button className={filter === 'completed' ? 'active' : ''} type="button" onClick={() => onFilterChange('completed')}>Completados <span>{completedCount}</span></button>
      </div>
      {selectedCaseIds.length > 0 && (
        <div className="bulk-actions" role="toolbar" aria-label="Acciones masivas">
          <span><strong>{selectedCaseIds.length}</strong> seleccionados</span>
          <button className="bulk-action select-all" type="button" onClick={toggleAllVisible} disabled={actionBusy || !visibleCases.length} aria-pressed={allVisibleSelected}><Icon name="check" /> {allVisibleSelected ? 'Quitar selección' : 'Seleccionar todo'}</button>
          <button className="bulk-action complete" type="button" onClick={onBulkComplete} disabled={actionBusy}><Icon name="check" /> {filter === 'completed' ? 'Reactivar' : 'Completar'}</button>
          <button className="bulk-action danger" type="button" onClick={onBulkDelete} disabled={actionBusy}><Icon name="trash" /> Eliminar</button>
          <button className="bulk-clear" type="button" onClick={onClearCaseSelection} disabled={actionBusy}>Cancelar</button>
        </div>
      )}

      <div className="case-list">
        {visibleCases.map((caseItem) => (
          <article className={`case-card ${selected === caseItem.id ? 'selected' : ''} ${selectedCaseIds.includes(caseItem.id) ? 'multi-selected' : ''}`} key={caseItem.id}>
            {renamingId === caseItem.id ? (
              <form className="rename-form" onSubmit={(event) => { event.preventDefault(); onRename(caseItem, renameValue).then(() => setRenamingId(null)); }}>
                <input value={renameValue} onChange={(event) => setRenameValue(event.target.value)} autoFocus aria-label="Nuevo nombre" />
                <div><button className="button compact primary" disabled={!renameValue.trim() || actionBusy}>Guardar</button><button className="button compact ghost" type="button" onClick={() => setRenamingId(null)}>Cancelar</button></div>
              </form>
            ) : (
              <>
                <button className="case-select" type="button" title={selectedCaseIds.length ? 'Pulsa para seleccionar o quitar este expediente' : 'Mantén presionado para seleccionar varios expedientes'} onPointerDown={(event) => beginHold(caseItem.id, event)} onPointerUp={endHold} onPointerCancel={endHold} onPointerLeave={endHold} onClick={() => activateCase(caseItem.id)} aria-current={selected === caseItem.id ? 'true' : undefined} aria-pressed={selectedCaseIds.includes(caseItem.id)}>
                  {selectedCaseIds.length > 0 && <span className={`case-check ${selectedCaseIds.includes(caseItem.id) ? 'checked' : ''}`} aria-hidden="true">{selectedCaseIds.includes(caseItem.id) && <Icon name="check" size={13} />}</span>}
                  <strong title={caseItem.title}>{caseItem.title}</strong>
                  <span>{caseItem.documentCount || 0} documentos · {new Date(caseItem.updatedAt).toLocaleDateString('es-PE')}</span>
                  <small className={`case-state ${caseItem.pendingCount ? 'review' : caseItem.status}`}>{caseItem.pendingCount ? `${caseItem.pendingCount} por revisar` : getCaseStatusLabel(caseItem.status)}</small>
                </button>
                <button
                  ref={(node) => {
                    if (node) menuButtonRefs.current.set(caseItem.id, node);
                    else menuButtonRefs.current.delete(caseItem.id);
                  }}
                  className="icon-button case-menu-button"
                  type="button"
                  aria-label={`Opciones de ${caseItem.title}`}
                  aria-expanded={openMenu === caseItem.id}
                  onClick={(event) => toggleCaseMenu(caseItem.id, event)}
                >
                  <Icon name="more" />
                </button>
              </>
            )}
          </article>
        ))}
        {!visibleCases.length && <div className="compact-empty">No hay expedientes en esta sección.</div>}
      </div>

      {openMenu && menuPosition && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className="context-menu context-menu-floating"
          role="menu"
          style={{ top: menuPosition.top, left: menuPosition.left }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {(() => {
            const caseItem = cases.find((item) => item.id === openMenu);
            if (!caseItem) return null;
            return (
              <>
                <button role="menuitem" type="button" onClick={() => { setRenameValue(caseItem.title); setRenamingId(caseItem.id); setOpenMenu(null); }}><Icon name="edit" /> Renombrar</button>
                <button role="menuitem" type="button" onClick={() => { onDuplicate(caseItem); setOpenMenu(null); }}><Icon name="copy" /> Duplicar ficha</button>
                {caseItem.status !== 'active' && caseItem.status !== 'completed' && <button role="menuitem" type="button" onClick={() => { onStatusChange(caseItem, 'active'); setOpenMenu(null); }}><Icon name="refresh" /> Marcar activo</button>}
                {caseItem.status !== 'in_progress' && caseItem.status !== 'completed' && <button role="menuitem" type="button" onClick={() => { onStatusChange(caseItem, 'in_progress'); setOpenMenu(null); }}><Icon name="refresh" /> Marcar en proceso</button>}
                {caseItem.status !== 'completed'
                  ? <button role="menuitem" type="button" onClick={() => { onToggleCompletion(caseItem); setOpenMenu(null); }}><Icon name="check" /> Marcar completado</button>
                  : <button role="menuitem" type="button" onClick={() => { onToggleCompletion(caseItem); setOpenMenu(null); }}><Icon name="refresh" /> Reactivar</button>}
                <button className="danger-item" role="menuitem" type="button" onClick={() => { onRequestDelete(caseItem); setOpenMenu(null); }}><Icon name="trash" /> Eliminar</button>
              </>
            );
          })()}
        </div>,
        document.body,
      )}

      <section className="document-list" aria-label="Documentos del expediente">
        <div className="subsection-heading"><h2>Documentos del expediente</h2><span>{detail?.documents?.length || 0}</span></div>
        {detail?.documents?.map((document) => {
          const analyzing = analyzingIds.includes(document.id) || document.status === 'processing';
          const progress = document.pageCount ? Math.round((document.processedPages / document.pageCount) * 100) : 0;
          return (
            <article className="document-card" key={document.id}>
              <span className={`document-icon ${document.mimeType === 'application/pdf' ? 'pdf' : 'image'}`}><Icon name={document.mimeType === 'application/pdf' ? 'file' : 'image'} /></span>
              <button className="document-main" type="button" onClick={() => onOpenDocument(document.id)}>
                <strong>{document.name}</strong>
                <span>{document.pageCount ? `${document.pageCount} página${document.pageCount === 1 ? '' : 's'}` : formatBytes(document.size)}</span>
                {analyzing && document.pageCount && <i className="document-progress"><b style={{ width: `${progress}%` }} /></i>}
              </button>
              <span className={`document-status ${document.status}`}><i aria-hidden="true" />{statusLabels[document.status] || document.status}</span>
              <div className="document-actions">
                {(document.status === 'failed' || document.status === 'uploaded' || document.status === 'analyzed') && <button className="icon-button" type="button" title={document.status === 'analyzed' ? 'Reanalizar documento' : 'Reintentar análisis'} aria-label={`${document.status === 'analyzed' ? 'Reanalizar' : 'Reintentar'} ${document.name}`} onClick={() => onRetryDocument(document.id)} disabled={analyzing}><Icon name="refresh" /></button>}
                <button className="icon-button" type="button" title="Abrir documento" aria-label={`Abrir ${document.name}`} onClick={() => onOpenDocument(document.id)}><Icon name="external" /></button>
                <button className="icon-button danger-icon" type="button" title="Eliminar documento" aria-label={`Eliminar ${document.name}`} onClick={() => onRequestDeleteDocument(document)}><Icon name="trash" /></button>
              </div>
            </article>
          );
        })}
        {!detail?.documents?.length && <div className="compact-empty">Arrastra un documento aquí o usa Cargar imágenes.</div>}
      </section>
    </aside>
  );
}

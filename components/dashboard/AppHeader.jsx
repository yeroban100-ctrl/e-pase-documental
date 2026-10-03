'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icons';
import { getCaseStatusLabel } from '@/lib/case-status';

const searchScopes = [
  { value: 'all', label: 'Todo' },
  { value: 'cases', label: 'Expedientes' },
  { value: 'documents', label: 'Documentos' },
];

const searchStatuses = [
  { value: 'all', label: 'Todos los estados' },
  { value: 'active', label: 'Activos' },
  { value: 'in_progress', label: 'En proceso' },
  { value: 'completed', label: 'Completados' },
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightText(value, query) {
  const source = String(value || '');
  const term = query.trim();
  if (!term) return source;
  const matcher = new RegExp(`(${escapeRegExp(term)})`, 'ig');
  return source.split(matcher).map((part, index) => (
    part.toLocaleLowerCase('es-PE') === term.toLocaleLowerCase('es-PE')
      ? <mark key={`${part}-${index}`}>{part}</mark>
      : part
  ));
}

export function AppHeader({ health, query, onQueryChange, searchResults, searchLoading, searchError, searchScope, onSearchScopeChange, searchStatus, onSearchStatusChange, searchOpen, onSearchOpen, onSearchClose, onSelectResult, onLogout, onSettings, onRecords, recordsActive = false, notifications = [], onNotificationSelect }) {
  const ollamaConfigured = Boolean(health?.ollama?.configured);
  const ollamaReachable = Boolean(health?.ollama?.reachable);
  const ollamaAvailable = Boolean(health?.ollama?.available ?? health?.ollama?.reachable);
  const ollamaAuthorized = health?.ollama?.authorized !== false;
  const ollamaStatus = !health ? 'degraded' : !ollamaConfigured ? 'offline' : ollamaReachable && ollamaAvailable && ollamaAuthorized ? 'online' : 'degraded';
  const ollamaLabel = !health ? 'Comprobando Ollama Cloud…' : !ollamaConfigured ? 'Ollama sin configurar' : !ollamaReachable ? 'Ollama Cloud sin conexión' : !ollamaAuthorized ? 'API key de Ollama inválida' : !ollamaAvailable ? 'Ollama Cloud no disponible' : 'Ollama Cloud conectado';
  const ollamaDiagnostic = health?.ollama?.diagnostic || 'Estado de Ollama Cloud';
  const searchRef = useRef(null);
  const notificationRef = useRef(null);
  const [activeSearchIndex, setActiveSearchIndex] = useState(-1);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const hasSearchQuery = query.trim().length >= 2;
  const hasSearchFilters = searchScope !== 'all' || searchStatus !== 'all';
  const showSearchPanel = searchOpen && (hasSearchQuery || hasSearchFilters);

  useEffect(() => {
    setActiveSearchIndex(-1);
  }, [query, searchResults.length, searchScope, searchStatus]);

  useEffect(() => {
    function closeOnOutsidePointer(event) {
      if (!searchRef.current?.contains(event.target)) onSearchClose?.();
      if (!notificationRef.current?.contains(event.target)) setNotificationsOpen(false);
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer);
  }, [onSearchClose]);

  useEffect(() => {
    if (!notificationsOpen) return undefined;
    function closeOnEscape(event) {
      if (event.key === 'Escape') setNotificationsOpen(false);
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [notificationsOpen]);

  function selectActiveResult(index = activeSearchIndex) {
    const result = searchResults[index];
    if (!result) return;
    onSelectResult(result.id);
    setActiveSearchIndex(-1);
    onSearchClose?.();
  }

  function handleSearchKeyDown(event) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      onSearchOpen?.();
      if (searchResults.length) setActiveSearchIndex((current) => (current + 1) % searchResults.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      onSearchOpen?.();
      if (searchResults.length) setActiveSearchIndex((current) => (current <= 0 ? searchResults.length - 1 : current - 1));
    } else if (event.key === 'Enter') {
      if (activeSearchIndex >= 0) {
        event.preventDefault();
        selectActiveResult();
      } else if (searchResults.length === 1) {
        event.preventDefault();
        selectActiveResult(0);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setActiveSearchIndex(-1);
      onSearchClose?.();
    }
  }

  return (
    <header className="app-header">
      <div className="institution-lockup">
        <Image
          src="/branding/escudo-chincheros-recortado.png"
          alt="Escudo de la Municipalidad Provincial de Chincheros"
          width={166}
          height={220}
          className="institution-crest"
          priority
        />
        <div className="institution-name">
          <span>Municipalidad Provincial de</span>
          <strong>Chincheros</strong>
          <small>Sub Gerencia de Transporte y Seguridad Vial</small>
        </div>
        <span className="header-divider" aria-hidden="true" />
        <Image
          src="/branding/e-pase-emblem.png"
          alt="Logo e-PASE"
          width={445}
          height={445}
          className="product-logo"
          priority
        />
      </div>

      <div className="global-search" ref={searchRef}>
        <Icon name="search" size={19} />
        <input
          type="search"
          value={query}
          onChange={(event) => { onQueryChange(event.target.value); onSearchOpen?.(); }}
          onFocus={() => onSearchOpen?.()}
          onKeyDown={handleSearchKeyDown}
          placeholder="Buscar expediente o documento"
          aria-label="Buscar expediente o documento"
          aria-autocomplete="list"
          aria-controls="global-search-results"
          aria-expanded={showSearchPanel}
          aria-activedescendant={activeSearchIndex >= 0 ? `search-result-${activeSearchIndex}` : undefined}
        />
        {searchLoading && <span className="search-loading-indicator" aria-label="Buscando" title="Buscando"><i aria-hidden="true" /></span>}
        {showSearchPanel && (
          <div className="search-results" id="global-search-results" role="listbox" aria-label="Resultados de búsqueda">
            <div className="search-filters" role="group" aria-label="Filtros de búsqueda">
              <label>Buscar en<select value={searchScope} onChange={(event) => { onSearchScopeChange(event.target.value); onSearchOpen?.(); }} aria-label="Buscar en">
                {searchScopes.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select></label>
              <label>Estado<select value={searchStatus} onChange={(event) => { onSearchStatusChange(event.target.value); onSearchOpen?.(); }} aria-label="Filtrar por estado">
                {searchStatuses.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select></label>
            </div>
            {searchLoading ? <p className="search-loading" role="status"><i aria-hidden="true" /> Buscando…</p> : searchError ? <p className="search-error" role="alert">{searchError}</p> : searchResults.length ? searchResults.map((result, index) => (
              <button id={`search-result-${index}`} className="search-result" type="button" role="option" aria-selected={activeSearchIndex === index} key={result.id} onMouseEnter={() => setActiveSearchIndex(index)} onClick={() => selectActiveResult(index)}>
                <strong>{highlightText(result.title, query)}</strong>
                {result.documentName && <small>Documento: {highlightText(result.documentName, query)}</small>}
                <span><b>{getCaseStatusLabel(result.status)}</b>{result.matchType && <em>{result.matchType === 'document' ? 'Coincidencia en documento' : result.matchType === 'field' ? 'Coincidencia en datos' : 'Coincidencia en expediente'}</em>}</span>
              </button>
            )) : <p>{hasSearchQuery ? 'Sin coincidencias' : 'Selecciona un filtro o escribe para buscar.'}</p>}
          </div>
        )}
      </div>

      <div className="header-actions">
        <span className={`cloud-status ${ollamaStatus}`} title={ollamaDiagnostic} aria-label={`${ollamaLabel}. ${ollamaDiagnostic}`}>
          <i aria-hidden="true" />
          {ollamaLabel}
        </span>
        <div className="notification-wrap" ref={notificationRef}>
          <button className="icon-button notification-button" type="button" aria-label={`Notificaciones${notifications.length ? `: ${notifications.length} pendientes` : ''}`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen((current) => !current)}><Icon name="bell" />{notifications.length > 0 && <i aria-hidden="true">{notifications.length > 9 ? '9+' : notifications.length}</i>}</button>
          {notificationsOpen && (
            <div className="notification-menu" role="dialog" aria-label="Centro de notificaciones">
              <div className="notification-menu-header"><strong>Notificaciones</strong><span>{notifications.length ? `${notifications.length} pendiente${notifications.length === 1 ? '' : 's'}` : 'Todo al día'}</span></div>
              {notifications.length ? notifications.map((notification) => (
                <button className={`notification-item ${notification.tone || ''}`} type="button" key={notification.id} onClick={() => { setNotificationsOpen(false); onNotificationSelect?.(notification); }}>
                  <span className="notification-item-icon"><Icon name={notification.icon || 'info'} size={15} /></span>
                  <span><strong>{notification.title}</strong><small>{notification.body}</small><em>{notification.actionLabel || 'Revisar'}</em></span>
                </button>
              )) : <p className="notification-empty"><Icon name="check" size={17} />No tienes notificaciones pendientes.</p>}
            </div>
          )}
        </div>
        <button className={`icon-button records-header-button ${recordsActive ? 'active' : ''}`} type="button" aria-label="Registros de expedientes completados" title="Registros de expedientes completados" aria-pressed={recordsActive} onClick={onRecords}><Icon name="archive" /></button>
        <button className="icon-button settings-button" type="button" aria-label="Configuración de usuario" title="Configuración de usuario" onClick={onSettings}><Image src="/branding/configuracion-engranaje.png" alt="" width={22} height={22} className="settings-image" /></button>
        <div className="avatar" aria-label="Usuario local">YO</div>
        <button className="button secondary compact logout-button" type="button" onClick={onLogout}>Salir</button>
      </div>
    </header>
  );
}

'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from './Icons';
import PaseEmblem from '@/components/branding/PaseEmblem';

const navigationGroups = [
  {
    label: 'Gestión',
    items: [
      { id: 'cases', label: 'Expedientes', icon: 'archive', indicator: 'cases' },
  ],
  },
  {
    label: 'Seguimiento',
    items: [
      { id: 'records', label: 'Registros históricos', icon: 'history' },
      { id: 'documents', label: 'Documentos generados', icon: 'file', indicator: 'documents' },
      { id: 'activity', label: 'Actividad y auditoría', icon: 'audit', indicator: 'activity' },
    ],
  },
];

const quickActions = [
  { id: 'create', label: 'Nuevo expediente', icon: 'plus', tone: 'primary' },
  { id: 'upload', label: 'Cargar documentos', icon: 'upload' },
];

const PINNED_PREFERENCE_KEY = 'epase.navigation-sidebar.pinned';
const PINNED_PREFERENCE_EVENT = 'epase:navigation-sidebar-pinned';

function subscribeToPinnedPreference(callback) {
  window.addEventListener('storage', callback);
  window.addEventListener(PINNED_PREFERENCE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(PINNED_PREFERENCE_EVENT, callback);
  };
}

function getPinnedPreferenceSnapshot() {
  return window.localStorage.getItem(PINNED_PREFERENCE_KEY) === 'true';
}

function getServerPinnedPreferenceSnapshot() {
  return false;
}

const roleLabels = {
  administrator: 'Administrador',
  reviewer: 'Revisor',
  operator: 'Operador',
  consultation: 'Consulta',
};

function getInitials(user) {
  const source = user?.displayName || user?.username || 'Usuario';
  return source.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

export function NavigationSidebar({
  active = 'cases',
  user,
  darkMode = false,
  indicators = {},
  onCases,
  onCreate,
  onBulkUpload,
  onRecords,
  onDocuments,
  onActivity,
  onSettings,
  onDarkModeChange,
  onLogout,
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const pinned = useSyncExternalStore(subscribeToPinnedPreference, getPinnedPreferenceSnapshot, getServerPinnedPreferenceSnapshot);
  const uploadRef = useRef(null);
  const toggleRef = useRef(null);
  const menuRef = useRef(null);
  const hoverIntentRef = useRef(null);
  const [menuHasOverflow, setMenuHasOverflow] = useState(false);
  const navigationState = isMobile
    ? (mobileOpen ? 'mobile-open' : 'collapsed')
    : (pinned ? 'pinned' : previewOpen ? 'preview' : 'collapsed');
  const isOpen = navigationState !== 'collapsed';
  const displayName = user?.displayName || user?.username || 'Usuario local';
  const roleLabel = roleLabels[user?.role] || 'Gestión documental';

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 850px)');
    const syncViewport = () => setIsMobile(mediaQuery.matches);
    syncViewport();
    mediaQuery.addEventListener('change', syncViewport);
    return () => mediaQuery.removeEventListener('change', syncViewport);
  }, []);

  useEffect(() => {
    if (isMobile) setPreviewOpen(false);
    else setMobileOpen(false);
  }, [isMobile]);

  useEffect(() => () => window.clearTimeout(hoverIntentRef.current), []);

  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return undefined;

    let frameId = 0;
    const updateOverflow = () => {
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        setMenuHasOverflow(menu.scrollHeight > menu.clientHeight + 1);
      });
    };

    updateOverflow();
    const resizeObserver = new window.ResizeObserver(updateOverflow);
    const mutationObserver = new window.MutationObserver(updateOverflow);
    resizeObserver.observe(menu);
    mutationObserver.observe(menu, { childList: true, subtree: true, characterData: true });
    return () => {
      window.cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [indicators, isMobile, isOpen]);

  useEffect(() => {
    function handleGlobalShortcut(event) {
      if (event.defaultPrevented || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;

      const key = event.key.toLowerCase();
      if (key === 'n') {
        event.preventDefault();
        onCreate?.();
      }
      if (key === 'u') {
        event.preventDefault();
        uploadRef.current?.click();
      }
      if (key === 'g') {
        event.preventDefault();
        onDocuments?.();
      }
    }

    window.addEventListener('keydown', handleGlobalShortcut);
    return () => window.removeEventListener('keydown', handleGlobalShortcut);
  }, [onCreate, onDocuments]);

  function setPinnedPreference(value) {
    const nextValue = typeof value === 'function' ? value(pinned) : value;
    window.localStorage.setItem(PINNED_PREFERENCE_KEY, String(Boolean(nextValue)));
    window.dispatchEvent(new Event(PINNED_PREFERENCE_EVENT));
  }

  function closeTransientSidebar() {
    window.clearTimeout(hoverIntentRef.current);
    if (isMobile) setMobileOpen(false);
    else if (!pinned) setPreviewOpen(false);
  }

  function closeSidebar({ returnFocus = false } = {}) {
    window.clearTimeout(hoverIntentRef.current);
    if (isMobile) setMobileOpen(false);
    else {
      setPinnedPreference(false);
      setPreviewOpen(false);
    }
    if (returnFocus) window.setTimeout(() => toggleRef.current?.focus(), 0);
  }

  function handlePointerEnter(event) {
    if (isMobile || pinned || event.pointerType !== 'mouse') return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    window.clearTimeout(hoverIntentRef.current);
    hoverIntentRef.current = window.setTimeout(() => setPreviewOpen(true), 120);
  }

  function handlePointerLeave() {
    closeTransientSidebar();
  }

  function handleToggle() {
    window.clearTimeout(hoverIntentRef.current);
    if (isMobile) {
      setMobileOpen((value) => !value);
      return;
    }
    setPreviewOpen(false);
    setPinnedPreference((value) => !value);
  }

  function runAction(id) {
    if (id === 'cases') onCases?.();
    if (id === 'create') onCreate?.();
    if (id === 'upload') uploadRef.current?.click();
    if (id === 'records') onRecords?.();
    if (id === 'documents') onDocuments?.();
    if (id === 'activity') onActivity?.();
    closeTransientSidebar();
  }

  function handleBlur(event) {
    if (!isMobile && !pinned && !event.currentTarget.contains(event.relatedTarget)) setPreviewOpen(false);
  }

  function handleKeyDown(event) {
    if (!isOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSidebar({ returnFocus: true });
      return;
    }

    const entry = event.target instanceof HTMLElement ? event.target.closest('[data-sidebar-entry="true"]') : null;
    if (entry && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const entries = [...event.currentTarget.querySelectorAll('[data-sidebar-entry="true"]:not(:disabled)')];
      const currentIndex = entries.indexOf(entry);
      if (currentIndex >= 0) {
        event.preventDefault();
        const nextIndex = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? entries.length - 1
            : (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
        entries[nextIndex]?.focus();
      }
      return;
    }

    if (event.key !== 'Tab' || !isMobile || !mobileOpen) return;

    const focusable = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function getIndicator(item) {
    const source = indicators[item.indicator];
    const config = source && typeof source === 'object' ? source : { count: source };
    const value = Number(config.count || 0);
    if (!Number.isFinite(value) || value <= 0) return null;
    return {
      count: Math.min(value, 99),
      label: config.label || `${value} pendiente${value === 1 ? '' : 's'}`,
      tone: ['info', 'warning', 'error'].includes(config.tone) ? config.tone : 'warning',
    };
  }

  return (
    <>
      <button
        className={`navigation-scrim ${isOpen ? 'is-visible' : ''}`}
        type="button"
        aria-label="Cerrar navegación"
        tabIndex={isMobile && mobileOpen ? 0 : -1}
        onClick={() => closeSidebar({ returnFocus: true })}
      />
      <aside
        className={`navigation-sidebar ${isOpen ? 'is-open' : ''} ${!isMobile && pinned ? 'is-pinned' : ''}`}
        data-state={navigationState}
        aria-label="Navegación principal"
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onFocusCapture={() => { if (!isMobile && !pinned) setPreviewOpen(true); }}
        onBlurCapture={handleBlur}
        onKeyDown={handleKeyDown}
      >
        <div className="navigation-head">
          <button
            ref={toggleRef}
            className="navigation-toggle"
            type="button"
            aria-label={isMobile ? (mobileOpen ? 'Cerrar navegación' : 'Abrir navegación') : (pinned ? 'Desfijar navegación' : 'Fijar navegación abierta')}
            aria-expanded={isOpen}
            aria-pressed={isMobile ? undefined : pinned}
            onClick={handleToggle}
          >
            <span className="navigation-toggle-glyph" aria-hidden="true"><span /><span /><span /></span>
          </button>
          <div className="navigation-brand" aria-hidden={!isOpen}>
            <PaseEmblem className="navigation-brand-emblem" decorative />
            <span><strong>E-PASE</strong><small>Gestión documental</small></span>
          </div>
        </div>

        <div className="navigation-profile" aria-hidden={!isOpen}>
          <span className="navigation-avatar" aria-hidden="true">{getInitials(user)}</span>
          <span className="navigation-profile-copy"><strong>{displayName}</strong><small>{roleLabel}</small></span>
        </div>

        <div className="navigation-quick-actions" aria-label="Acciones rápidas">
          {quickActions.map((item) => (
            <button
              className={`navigation-quick-action ${item.tone ? `is-${item.tone}` : ''}`}
              type="button"
              key={item.id}
              data-sidebar-entry="true"
              onClick={() => runAction(item.id)}
              title={isOpen ? undefined : item.label}
              aria-describedby={isOpen ? undefined : `quick-action-tooltip-${item.id}`}
            >
              <Icon name={item.icon} size={18} />
              <span className="navigation-quick-label">{item.label}</span>
              <span className="navigation-tooltip" id={`quick-action-tooltip-${item.id}`} role="tooltip">{item.label}</span>
            </button>
          ))}
        </div>

        <nav ref={menuRef} className={`navigation-menu ${menuHasOverflow ? 'has-overflow' : ''}`} aria-label="Módulos de E-PASE">
          {navigationGroups.map((group) => (
            <div className="navigation-group" key={group.label}>
              <span className="navigation-section-label">{group.label}</span>
              {group.items.map((item) => {
                const indicator = getIndicator(item);
                return (
                  <button
                    className={active === item.id ? 'navigation-item active' : 'navigation-item'}
                    type="button"
                    key={item.id}
                    data-sidebar-entry="true"
                    onClick={() => runAction(item.id)}
                    title={isOpen ? undefined : item.label}
                    aria-current={active === item.id ? 'page' : undefined}
                    aria-label={indicator ? `${item.label}: ${indicator.label}` : undefined}
                    aria-describedby={isOpen ? undefined : `navigation-tooltip-${item.id}`}
                  >
                    <Icon name={item.icon} size={18} />
                    <span className="navigation-item-label">{item.label}</span>
                    {indicator && <span className={`navigation-badge is-${indicator.tone}`} aria-hidden="true">{indicator.count}</span>}
                    <span className="navigation-tooltip" id={`navigation-tooltip-${item.id}`} role="tooltip">{indicator ? `${item.label} · ${indicator.label}` : item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="navigation-footer">
          <button className="navigation-item" type="button" data-sidebar-entry="true" onClick={() => { onSettings?.(); closeTransientSidebar(); }} title={isOpen ? undefined : 'Configuración'}>
            <Icon name="settings" size={18} />
            <span className="navigation-item-label">Configuración</span>
            <span className="navigation-tooltip" role="tooltip">Configuración</span>
          </button>
          <button className="navigation-item navigation-theme" type="button" data-sidebar-entry="true" aria-label={darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'} aria-pressed={darkMode} onClick={() => onDarkModeChange?.(!darkMode)} title={isOpen ? undefined : darkMode ? 'Modo claro' : 'Modo oscuro'}>
            <Icon name={darkMode ? 'sun' : 'moon'} size={18} />
            <span className="navigation-item-label">{darkMode ? 'Modo claro' : 'Modo oscuro'}</span>
            <span className={`navigation-theme-switch ${darkMode ? 'is-active' : ''}`} aria-hidden="true"><i /></span>
            <span className="navigation-tooltip" role="tooltip">{darkMode ? 'Modo claro' : 'Modo oscuro'}</span>
          </button>
          <button className="navigation-item navigation-logout" type="button" data-sidebar-entry="true" onClick={onLogout} title={isOpen ? undefined : 'Cerrar sesión'}>
            <Icon name="logout" size={18} />
            <span className="navigation-item-label">Cerrar sesión</span>
            <span className="navigation-tooltip" role="tooltip">Cerrar sesión</span>
          </button>
        </div>

        <input ref={uploadRef} className="sr-only" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => { onBulkUpload?.(event.target.files); event.target.value = ''; }} />
      </aside>
    </>
  );
}

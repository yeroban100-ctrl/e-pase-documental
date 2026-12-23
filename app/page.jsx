'use client';

import { upload as uploadBlob } from '@vercel/blob/client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { AppHeader } from '@/components/dashboard/AppHeader';
import { CaseSidebar } from '@/components/dashboard/CaseSidebar';
import { ChatPanel } from '@/components/dashboard/ChatPanel';
import { CompletedRecordsPanel } from '@/components/dashboard/CompletedRecordsPanel';
import { ConfirmDialog } from '@/components/dashboard/ConfirmDialog';
import { CompletionGuardDialog } from '@/components/dashboard/CompletionGuardDialog';
import { DocumentPreviewModal } from '@/components/dashboard/DocumentPreviewModal';
import { DocumentOperationOverlay } from '@/components/dashboard/DocumentOperationOverlay';
import { ReviewPanel } from '@/components/dashboard/ReviewPanel';
import { NavigationSidebar } from '@/components/dashboard/NavigationSidebar';
import { SettingsPanel } from '@/components/dashboard/SettingsPanel';
import { api, csrfHeaders } from '@/lib/api-client';
import { playNotificationSound } from '@/lib/ui-sounds';
import { isValidPaseField, PASE_FIELDS } from '@/lib/pase';

const DOCUMENT_REQUIREMENTS = {
  resolucion: ['resol', 'ifi', 'nombre', 'dni', 'fecha_infr', 'papeleta', 'placa', 'distrito', 'provincia', 'departamento', 'domicilio', 'infraccion'],
  ifi: ['ifi', 'nombre', 'dni', 'fecha_infr', 'papeleta', 'placa', 'distrito', 'provincia', 'departamento', 'domicilio', 'infraccion'],
  cedula: ['resol', 'ifi', 'nombre', 'dni', 'distrito', 'provincia', 'departamento', 'domicilio'],
};

const allowedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const documentTypeLabels = { resolucion: 'Resolución', ifi: 'Informe final', cedula: 'Cédula' };

function isAllowedDocumentFile(file) {
  const type = String(file?.type || '').toLowerCase();
  if (allowedTypes.has(type)) return true;
  // Windows Explorer can expose dragged files without a MIME type (or as
  // application/octet-stream). Use the extension as a safe fallback.
  return (!type || type === 'application/octet-stream')
    && /\.(?:pdf|jpe?g|png|webp)$/i.test(String(file?.name || ''));
}

function documentError(data, fallback) {
  if (data?.error === 'missing_fields') return `Completa: ${(data.fields || []).join(', ')}.`;
  if (data?.error === 'invalid_infraccion') return 'La infracción debe tener el formato L-00, M-00 o G-00.';
  if (data?.error === 'unknown_infraccion') return `La infracción “${data.value || ''}” no existe en el ANEXO 1.`;
  if (data?.error === 'pdf_converter_unavailable') return data.message || 'No hay un conversor Office disponible para generar el PDF oficial.';
  return data?.message || fallback;
}

function responseFilename(response, fallback) {
  const disposition = response.headers.get('content-disposition') || '';
  const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/)?.[1];
  if (encodedName) {
    try { return decodeURIComponent(encodedName); } catch { /* use the ASCII fallback below */ }
  }
  return disposition.match(/filename="([^"]+)"/)?.[1] || fallback;
}

async function waitForJob(jobId, onProgress) {
  const startedAt = Date.now();
  while (true) {
    const data = await api(`/api/jobs/${encodeURIComponent(jobId)}`);
    const job = data.job;
    onProgress?.(job);
    if (job.status === 'completed') return job;
    if (job.status === 'failed') {
      const error = new Error(job.errorMessage || 'El trabajo no pudo completarse.');
      error.code = job.errorCode;
      error.details = job;
      throw error;
    }
    if (job.status === 'canceled') throw new Error('La operación fue cancelada.');
    if (Date.now() - startedAt > 15 * 60 * 1000) {
      const error = new Error('La operación está tardando demasiado. Puedes revisar su estado o reintentarlo.');
      error.code = 'job_timeout';
      throw error;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1000));
  }
}

export default function Dashboard() {
  const router = useRouter();
  const [cases, setCases] = useState([]);
  const [completedRecords, setCompletedRecords] = useState([]);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [recordsError, setRecordsError] = useState('');
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [health, setHealth] = useState(null);
  const [sessionUser, setSessionUser] = useState(null);
  const [caseFilter, setCaseFilter] = useState('active');
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [rightTab, setRightTab] = useState('data');
  const [mobileTab, setMobileTab] = useState('chat');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searchScope, setSearchScope] = useState('all');
  const [searchStatus, setSearchStatus] = useState('all');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [analyzingIds, setAnalyzingIds] = useState([]);
  const [savingFields, setSavingFields] = useState([]);
  const [generating, setGenerating] = useState('');
  const [previewing, setPreviewing] = useState('');
  const [documentJob, setDocumentJob] = useState(null);
  const [preview, setPreview] = useState(null);
  const documentOperationRef = useRef(null);
  const jobOperationRef = useRef(null);
  const [dragActive, setDragActive] = useState(false);
  const [dragZone, setDragZone] = useState(null);
  const dragDepthRef = useRef(0);
  const dragContextRef = useRef({ selected: null, uploading: false });
  const [caseActionBusy, setCaseActionBusy] = useState(false);
  const [selectedCaseIds, setSelectedCaseIds] = useState([]);
  const [confirmation, setConfirmation] = useState(null);
  const [completionWarning, setCompletionWarning] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retryAction, setRetryAction] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);

  const notifications = useMemo(() => {
    const items = [];
    if (health?.ollama && (!health.ollama.reachable || health.ollama.authorized === false || health.ollama.available === false)) {
      items.push({ id: 'ollama-health', tone: 'warning', icon: 'alert', title: 'Conexión de IA no disponible', body: 'Ollama Cloud requiere revisión para analizar documentos y responder consultas.', action: 'settings', actionLabel: 'Revisar conexión' });
    }
    cases.filter((item) => Number(item.pendingCount || 0) > 0).slice(0, 8).forEach((item) => {
      const count = Number(item.pendingCount || 0);
      items.push({ id: `proposals-${item.id}`, tone: 'proposal', icon: 'info', title: `${count} propuesta${count === 1 ? '' : 's'} pendiente${count === 1 ? '' : 's'}`, body: item.title || 'Expediente pendiente de revisión.', action: 'proposals', caseId: item.id, actionLabel: 'Revisar propuestas' });
    });
    if (detail?.documents?.some((document) => document.status === 'failed')) {
      items.push({ id: `document-${selected}`, tone: 'error', icon: 'alert', title: 'Análisis documental fallido', body: 'Un documento requiere reintentar el análisis.', action: 'document', caseId: selected, actionLabel: 'Abrir expediente' });
    }
    return items;
  }, [cases, health, detail, selected]);

  const sidebarIndicators = useMemo(() => {
    const pendingProposals = cases.reduce((total, item) => total + Number(item.pendingCount || 0), 0);
    const failedDocuments = detail?.documents?.filter((document) => document.status === 'failed').length || 0;
    const staleDocuments = detail?.generatedDocuments?.filter((document) => document.isCurrent === false).length || (detail?.documentsStale ? 1 : 0);
    const activityTone = notifications.some((item) => item.tone === 'error')
      ? 'error'
      : notifications.some((item) => item.tone === 'warning')
        ? 'warning'
        : 'info';

    return {
      cases: pendingProposals ? {
        count: pendingProposals,
        tone: 'warning',
        label: `${pendingProposals} propuesta${pendingProposals === 1 ? '' : 's'} pendiente${pendingProposals === 1 ? '' : 's'}`,
      } : null,
      documents: failedDocuments ? {
        count: failedDocuments,
        tone: 'error',
        label: `${failedDocuments} análisis documental${failedDocuments === 1 ? '' : 'es'} fallido${failedDocuments === 1 ? '' : 's'}`,
      } : staleDocuments ? {
        count: staleDocuments,
        tone: 'warning',
        label: `${staleDocuments} documento${staleDocuments === 1 ? '' : 's'} pendiente${staleDocuments === 1 ? '' : 's'} de regenerar`,
      } : null,
      activity: notifications.length ? {
        count: notifications.length,
        tone: activityTone,
        label: `${notifications.length} novedad${notifications.length === 1 ? '' : 'es'} de actividad`,
      } : null,
    };
  }, [cases, detail, notifications]);

  // El listener global de arrastre se registra una sola vez; estos valores
  // mantienen su contexto actualizado sin recrear el listener en cada render.
  dragContextRef.current.selected = selected;
  dragContextRef.current.uploading = uploading;

  useEffect(() => {
    if (error) playNotificationSound('error');
  }, [error]);

  useEffect(() => {
    if (!notice || uploading || generating || previewing || busy) return undefined;
    const timer = window.setTimeout(() => setNotice(''), 5500);
    return () => window.clearTimeout(timer);
  }, [notice, uploading, generating, previewing, busy]);

  function handleUnauthorized(requestError) {
    if (requestError.message !== 'UNAUTHORIZED') return false;
    router.replace('/login');
    return true;
  }

  function handleNotificationSelect(notification) {
    if (notification.action === 'settings') {
      setSettingsOpen(true);
      return;
    }
    if (notification.caseId) setSelected(notification.caseId);
    setRecordsOpen(false);
    if (notification.action === 'proposals') {
      setRightTab('proposals');
      setMobileTab('review');
    } else {
      setMobileTab('chat');
    }
  }

  async function loadCases(preferredId) {
    const data = await api('/api/cases');
    setCases(data.cases);
    if (preferredId) setSelected(preferredId);
    else if (!selected && data.cases[0]) setSelected(data.cases[0].id);
    return data.cases;
  }

  async function loadDetail(caseId = selected) {
    if (!caseId) return null;
    const fresh = await api(`/api/cases/${caseId}`);
    setDetail(fresh);
    if (fresh.case) setCases((current) => current.map((item) => item.id === caseId ? { ...item, title: fresh.case.title, status: fresh.case.status } : item));
    return fresh;
  }

  // La conectividad de Ollama puede recuperarse después de iniciar la
  // aplicación (por ejemplo, al autorizar Node.js en el firewall). No
  // dejamos el indicador congelado en "sin conexión" hasta recargar toda la
  // plataforma.
  useEffect(() => {
    let active = true;
    const refreshHealth = () => {
      api('/api/health')
        .then((data) => { if (active) setHealth(data); })
        .catch(() => { /* El estado visible conserva el último diagnóstico. */ });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshHealth();
    };
    const timer = window.setInterval(refreshHealth, 30000);
    window.addEventListener('focus', refreshHealth);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshHealth);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem('pase-theme');
    const initialDark = savedTheme === 'dark';
    document.documentElement.dataset.theme = initialDark ? 'dark' : 'light';
    const themeTimer = window.setTimeout(() => setDarkMode(initialDark), 0);
    Promise.all([api('/api/cases'), api('/api/health'), api('/api/auth/session')])
      .then(([caseData, healthData, sessionData]) => {
        setCases(caseData.cases);
        setSelected(caseData.cases[0]?.id || null);
        setHealth(healthData);
        setSessionUser(sessionData.user);
      })
      .catch((loadError) => {
        if (!handleUnauthorized(loadError)) setError(loadError.message);
      });
    return () => window.clearTimeout(themeTimer);
    // La carga inicial solo debe ejecutarse una vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function changeDarkMode(enabled) {
    setDarkMode(enabled);
    document.documentElement.dataset.theme = enabled ? 'dark' : 'light';
    window.localStorage.setItem('pase-theme', enabled ? 'dark' : 'light');
  }

  useEffect(() => {
    if (!selected) return;
    let active = true;
    api(`/api/cases/${selected}`)
      .then((fresh) => {
        if (!active) return;
        setDetail(fresh);
        if (fresh.case) setCases((current) => current.map((item) => item.id === selected ? { ...item, title: fresh.case.title, status: fresh.case.status } : item));
      })
      .catch((loadError) => {
        if (active && !handleUnauthorized(loadError)) setError(loadError.message);
      });
    return () => { active = false; };
    // La selección es la única dependencia funcional.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  // Los trabajos quedan persistidos en la ficha, por lo que una recarga del
  // navegador puede reanudar la supervisión sin volver a lanzar el proceso.
  useEffect(() => {
    const activeJobs = (detail?.jobs || []).filter((job) => ['pending', 'processing'].includes(job.status));
    if (!selected || !activeJobs.length) return undefined;
    let disposed = false;
    const poll = async () => {
      const updates = await Promise.all(activeJobs.map(async (job) => {
        try { return (await api(`/api/jobs/${job.id}`)).job; } catch { return null; }
      }));
      if (disposed) return;
      setDetail((current) => {
        if (!current) return current;
        let changed = false;
        const jobs = (current.jobs || []).map((job) => {
          const update = updates.find((item) => item?.id === job.id);
          if (!update) return job;
          if (update.status !== job.status || update.progressCurrent !== job.progressCurrent || update.progressTotal !== job.progressTotal || update.currentStage !== job.currentStage) changed = true;
          return update;
        });
        return changed ? { ...current, jobs } : current;
      });
      if (updates.some((job) => ['completed', 'failed', 'canceled'].includes(job?.status))) {
        await Promise.all([loadDetail(selected), loadCases(selected)]).catch(() => {});
      }
    };
    const timer = window.setInterval(() => { void poll(); }, 1200);
    void poll();
    return () => { disposed = true; window.clearInterval(timer); };
    // loadDetail/loadCases are stable workflow helpers for this polling loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, detail?.jobs]);

  useEffect(() => {
    if (!recordsOpen) return undefined;
    let active = true;
    const completed = cases.filter((item) => item.status === 'completed');
    setRecordsLoading(true);
    setRecordsError('');
    if (!completed.length) {
      setCompletedRecords([]);
      setRecordsLoading(false);
      return undefined;
    }
    Promise.all(completed.map(async (item) => {
      const data = await api(`/api/cases/${item.id}`);
      const values = Object.fromEntries((data.fields || []).map((field) => [field.fieldKey, field.value]));
      return { ...item, ...(data.case || {}), values };
    }))
      .then((records) => { if (active) setCompletedRecords(records); })
      .catch((loadError) => { if (active) setRecordsError(loadError.message || 'No se pudieron cargar los registros completados.'); })
      .finally(() => { if (active) setRecordsLoading(false); });
    return () => { active = false; };
  }, [recordsOpen, cases]);

  useEffect(() => {
    if (!recordsOpen) return undefined;
    const closeOnEscape = (event) => { if (event.key === 'Escape') setRecordsOpen(false); };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [recordsOpen]);

  useEffect(() => {
    // Capturamos el arrastre en window porque Chrome/Windows puede entregar
    // dragenter/dragover a un hijo del layout (o al propio navegador) sin
    // hacer burbujearlo hasta el contenedor React esperado. La fase capture
    // también evita que el navegador intente abrir el archivo al soltarlo.
    const onWindowDragEnter = (event) => handleFileDragEnter(event);
    const onWindowDragOver = (event) => handleFileDragOver(event);
    const onWindowDragLeave = (event) => handleFileDragLeave(event);
    const onWindowDrop = (event) => handleFileDrop(event);
    const clearDragState = () => {
      dragDepthRef.current = 0;
      setDragActive(false);
      setDragZone(null);
    };

    window.addEventListener('dragenter', onWindowDragEnter, true);
    window.addEventListener('dragover', onWindowDragOver, true);
    window.addEventListener('dragleave', onWindowDragLeave, true);
    window.addEventListener('drop', onWindowDrop, true);
    window.addEventListener('dragend', clearDragState);
    return () => {
      window.removeEventListener('dragenter', onWindowDragEnter, true);
      window.removeEventListener('dragover', onWindowDragOver, true);
      window.removeEventListener('dragleave', onWindowDragLeave, true);
      window.removeEventListener('drop', onWindowDrop, true);
      window.removeEventListener('dragend', clearDragState);
    };
    // Los handlers leen el contexto mutable de dragContextRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const term = searchQuery.trim();
    const canSearch = term.length >= 2 || searchScope !== 'all' || searchStatus !== 'all';
    if (!canSearch) {
      setSearchResults([]);
      setSearchLoading(false);
      setSearchError('');
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearchLoading(true);
      setSearchError('');
      const params = new URLSearchParams();
      if (term) params.set('q', term);
      if (searchScope !== 'all') params.set('scope', searchScope);
      if (searchStatus !== 'all') params.set('status', searchStatus);
      try {
        const data = await api(`/api/search?${params.toString()}`, { signal: controller.signal });
        if (!controller.signal.aborted) setSearchResults(data.results);
      } catch (searchError) {
        if (!controller.signal.aborted) {
          setSearchResults([]);
          setSearchError(searchError.message);
        }
      } finally {
        if (!controller.signal.aborted) setSearchLoading(false);
      }
    }, 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [searchQuery, searchScope, searchStatus]);

  async function createCase() {
    setCaseActionBusy(true);
    try {
      const data = await api('/api/cases', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Nuevo expediente' }),
      });
      setCases((current) => [data.case, ...current]);
      setSelected(data.case.id);
      setMobileTab('chat');
      setNotice('Expediente creado. Ya puedes adjuntar una papeleta.');
    } catch (requestError) {
      if (!handleUnauthorized(requestError)) setError(requestError.message);
    } finally { setCaseActionBusy(false); }
  }

  async function renameCase(caseItem, title) {
    if (!title.trim() || title.trim() === caseItem.title) return;
    setCaseActionBusy(true);
    try {
      await api(`/api/cases/${caseItem.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: title.trim() }) });
      setCases((current) => current.map((item) => item.id === caseItem.id ? { ...item, title: title.trim(), updatedAt: new Date().toISOString() } : item));
      setDetail((current) => current?.case?.id === caseItem.id ? { ...current, case: { ...current.case, title: title.trim() } } : current);
      setNotice('Expediente renombrado.');
    } catch (requestError) { setError(requestError.message); } finally { setCaseActionBusy(false); }
  }

  async function toggleCompletion(caseItem) {
    const status = caseItem.status === 'completed' ? 'active' : 'completed';
    setCaseActionBusy(true);
    try {
      if (status === 'completed') {
        const missing = await getMissingFields(caseItem.id);
        if (missing.length) {
          setCompletionWarning({ cases: [{ id: caseItem.id, title: caseItem.title, missing }] });
          return;
        }
      }
      await api(`/api/cases/${caseItem.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status }) });
      setCases((current) => current.map((item) => item.id === caseItem.id ? { ...item, status } : item));
      setDetail((current) => current?.case?.id === caseItem.id ? { ...current, case: { ...current.case, status } } : current);
      setNotice(status === 'completed' ? 'Expediente completado.' : 'Expediente reactivado.');
    } catch (requestError) { setError(requestError.message); } finally { setCaseActionBusy(false); }
  }

  async function getMissingFields(caseId) {
    const source = detail?.case?.id === caseId ? detail : await api(`/api/cases/${caseId}`);
    return getMissingFieldsFromDetail(source);
  }

  function getMissingFieldsFromDetail(source, type = 'all') {
    const fieldsByKey = Object.fromEntries((source?.fields || []).map((field) => [field.fieldKey, field]));
    const keys = type === 'all'
      ? PASE_FIELDS.map((field) => field.fieldKey)
      : (DOCUMENT_REQUIREMENTS[type] || PASE_FIELDS.map((field) => field.fieldKey));
    return keys
      .filter((key) => !isValidPaseField(key, fieldsByKey[key]?.value))
      .map((key) => PASE_FIELDS.find((field) => field.fieldKey === key)?.label || key);
  }

  async function changeCaseStatus(caseItem, status) {
    if (!caseItem || caseItem.status === status) return;
    setCaseActionBusy(true);
    try {
      await api(`/api/cases/${caseItem.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status }) });
      setCases((current) => current.map((item) => item.id === caseItem.id ? { ...item, status } : item));
      setDetail((current) => current?.case?.id === caseItem.id ? { ...current, case: { ...current.case, status } } : current);
      const labels = { active: 'activo', in_progress: 'en proceso', completed: 'completado' };
      setNotice(`Expediente marcado como ${labels[status] || status}.`);
    } catch (requestError) { setError(requestError.message); } finally { setCaseActionBusy(false); }
  }

  function toggleCaseSelection(caseId) {
    setSelectedCaseIds((current) => current.includes(caseId)
      ? current.filter((id) => id !== caseId)
      : [...current, caseId]);
  }

  function clearCaseSelection() {
    setSelectedCaseIds([]);
  }

  async function bulkCompleteCases() {
    if (!selectedCaseIds.length || caseActionBusy) return;
    const action = caseFilter === 'completed' ? 'restore' : 'complete';
    setCaseActionBusy(true);
    try {
      if (action === 'complete') {
        const missingByCase = await Promise.all(selectedCaseIds.map(async (id) => {
          const item = cases.find((caseItem) => caseItem.id === id);
          return { id, title: item?.title || 'Expediente', missing: await getMissingFields(id) };
        }));
        const incomplete = missingByCase.filter((item) => item.missing.length);
        if (incomplete.length) {
          setCompletionWarning({ cases: incomplete });
          return;
        }
      }
      const result = await api('/api/cases/bulk', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: selectedCaseIds, action }),
      });
      const status = result.status || (action === 'complete' ? 'completed' : 'active');
      setCases((current) => current.map((item) => selectedCaseIds.includes(item.id) ? { ...item, status } : item));
      setDetail((current) => current?.case && selectedCaseIds.includes(current.case.id)
        ? { ...current, case: { ...current.case, status } }
        : current);
      clearCaseSelection();
      setNotice(`${result.affected} expediente${result.affected === 1 ? '' : 's'} ${action === 'complete' ? 'completado' : 'reactivado'}${result.affected === 1 ? '' : 's'}.`);
    } catch (requestError) { setError(requestError.message); } finally { setCaseActionBusy(false); }
  }

  async function duplicateCase(caseItem) {
    setCaseActionBusy(true);
    try {
      const data = await api('/api/cases', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: `${caseItem.title} · copia`, duplicateOf: caseItem.id }) });
      setCases((current) => [data.case, ...current]);
      setSelected(data.case.id);
      setNotice('Se duplicó la ficha del expediente sin copiar documentos ni fuentes.');
    } catch (requestError) { setError(requestError.message); } finally { setCaseActionBusy(false); }
  }

  async function confirmDestructiveAction() {
    if (!confirmation) return;
    setCaseActionBusy(true);
    try {
      if (confirmation.kind === 'case' || confirmation.kind === 'cases') {
        const items = confirmation.kind === 'cases' ? confirmation.items : [confirmation.item];
        const ids = items.map((item) => item.id);
        if (ids.length === 1) await api(`/api/cases/${ids[0]}`, { method: 'DELETE' });
        else await api('/api/cases/bulk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids, action: 'delete' }) });
        const remaining = cases.filter((item) => !ids.includes(item.id));
        setCases(remaining);
        setSelectedCaseIds((current) => current.filter((id) => !ids.includes(id)));
        if (ids.includes(selected)) {
          setSelected(remaining[0]?.id || null);
          setDetail(null);
        }
        setNotice(`${ids.length} expediente${ids.length === 1 ? '' : 's'} y sus datos relacionados fueron eliminados.`);
      } else {
        await api(`/api/documents/${confirmation.item.id}`, { method: 'DELETE' });
        setDetail((current) => ({ ...current, documents: current.documents.filter((document) => document.id !== confirmation.item.id) }));
        setCases((current) => current.map((item) => item.id === selected ? { ...item, documentCount: Math.max(0, (item.documentCount || 1) - 1) } : item));
        setNotice('Documento eliminado.');
      }
      setConfirmation(null);
    } catch (requestError) { setError(requestError.message); } finally { setCaseActionBusy(false); }
  }

  async function analyzeDocument(documentId, caseId = selected, reprocess = false, silent = false) {
    if (!caseId || (!silent && analyzingIds.includes(documentId))) return;
    setAnalyzingIds((current) => [...current, documentId]);
    if (!silent) { setError(''); setNotice('Documento enviado a la cola de análisis…'); }
    try {
      const query = reprocess ? '?reprocess=1' : '';
      const queued = await api(`/api/documents/${documentId}/analyze${query}`, { method: 'POST' });
      let progress = queued;
      if (queued.queued && queued.job?.id) {
        let finished = false;
        while (!finished) {
          const jobResponse = await api(`/api/jobs/${queued.job.id}`);
          const job = jobResponse.job;
          const result = job.result || {};
          if (!silent) setDetail((current) => ({
            ...current,
            documents: (current?.documents || []).map((document) => document.id === documentId
              ? { ...document, status: job.status === 'completed' ? 'analyzed' : job.status === 'failed' ? 'failed' : 'processing', processedPages: job.progressCurrent, pageCount: job.progressTotal || result.pageCount }
              : document),
          }));
          if (job.status === 'completed') { progress = result; finished = true; break; }
          if (job.status === 'failed') {
            const failure = new Error(job.errorMessage || 'El análisis documental falló.');
            failure.code = job.errorCode;
            throw failure;
          }
          if (job.status === 'canceled') throw new Error('El análisis fue cancelado.');
          await new Promise((resolve) => window.setTimeout(resolve, 1000));
        }
      }
      // La carga masiva usa el mismo trabajador, pero en segundo plano. Antes
      // de este refresco la API sí guardaba la propuesta y la barra lateral
      // seguía mostrando "0" hasta recargar toda la página.
      const shouldRefreshSelectedCase = selected === caseId;
      // Una carga secuencial espera el resultado aunque React todavía no haya
      // aplicado el nuevo `selected`; por eso el expediente explícitamente
      // procesado siempre debe recargarse al terminar.
      const shouldLoadDetail = !silent || shouldRefreshSelectedCase;
      const [freshDetail] = await Promise.all([
        shouldLoadDetail ? loadDetail(caseId) : Promise.resolve(null),
        (!silent || shouldRefreshSelectedCase) ? loadCases(caseId) : loadCases(),
      ]);
      if (shouldLoadDetail && progress.proposalCreated) {
        setRightTab('proposals');
      }
      if (!silent) {
        setRightTab(progress.proposalCreated ? 'proposals' : 'data');
        setNotice(progress.warning || 'Análisis completado. Revisa los datos extraídos.');
        if (!progress.warning) playNotificationSound('success');
      } else if (shouldRefreshSelectedCase && freshDetail?.proposals?.length) {
        setNotice('Análisis completado. Hay una propuesta pendiente de revisión.');
        playNotificationSound('success');
      }
      return progress;
    } catch (requestError) {
      if (!silent) {
        setError(requestError.message);
        setNotice('El archivo permanece guardado y puede reintentarse.');
        await loadDetail(caseId).catch(() => {});
      } else throw requestError;
    } finally { setAnalyzingIds((current) => current.filter((id) => id !== documentId)); }
  }

  async function uploadOne(file, caseId = selected, syncCurrent = true, backgroundAnalysis = false) {
    if (!caseId) throw new Error('Primero crea o selecciona un expediente.');
    if (!isAllowedDocumentFile(file)) throw new Error(`“${file.name}” no tiene un formato compatible.`);
    if (file.size > 25 * 1024 * 1024) throw new Error(`“${file.name}” supera el límite de 25 MB.`);
    const storage = await api('/api/uploads');
    let data;
    if (storage.blobEnabled) {
      const blob = await uploadBlob(file.name, file, { access: 'private', handleUploadUrl: '/api/uploads' });
      data = await api('/api/documents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ caseId, name: file.name, mimeType: file.type, size: file.size, url: blob.url }) });
    } else {
      const form = new FormData();
      form.append('file', file); form.append('caseId', caseId);
      data = await api('/api/documents', { method: 'POST', body: form });
    }
    if (syncCurrent) {
      setDetail((current) => ({ ...current, documents: [data.document, ...(current?.documents || [])] }));
      setCases((current) => current.map((item) => item.id === caseId ? { ...item, documentCount: (item.documentCount || 0) + 1 } : item));
    }
    // El modo de análisis en segundo plano se conserva para flujos que no
    // necesitan presentar la propuesta inmediatamente. La carga masiva de
    // expedientes usa explícitamente el modo no silencioso más abajo para
    // respetar la cola uno-a-uno solicitada.
    if (backgroundAnalysis) {
      void analyzeDocument(data.document.id, caseId, false, true).catch((analysisError) => {
        console.error('[bulk-upload] background analysis failed', { documentId: data.document.id, message: analysisError?.message });
      });
      return data.document;
    }
    let analysis;
    try {
      analysis = await analyzeDocument(data.document.id, caseId, false, !syncCurrent);
    } catch (analysisError) {
      analysisError.documentId ||= data.document.id;
      throw analysisError;
    }
    if (!analysis) {
      const analysisError = new Error('El archivo se guardó, pero el análisis no terminó. Puedes reintentarlo.');
      analysisError.documentId = data.document.id;
      throw analysisError;
    }
    return data.document;
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || !selected) return;
    setUploading(true); setError(''); setRetryAction(null);
    try {
      for (const [index, file] of files.entries()) {
        setNotice(`Incorporando ${index + 1} de ${files.length}: ${file.name}`);
        await uploadOne(file);
      }
      setNotice(`${files.length} archivo${files.length === 1 ? '' : 's'} incorporado${files.length === 1 ? '' : 's'} correctamente.`);
    } catch (requestError) {
      setError(requestError.message);
      setRetryAction(requestError.documentId
        ? { label: 'Reintentar análisis', run: () => analyzeDocument(requestError.documentId, selected, true) }
        : { label: 'Reintentar carga', run: () => uploadFiles(files) });
    } finally { setUploading(false); }
  }

  // Los archivos arrastrados desde el Explorador no siempre disparan los
  // eventos sobre el elemento exacto bajo el puntero. Gestionamos el ciclo
  // en el contenedor raíz y usamos un contador para evitar que el overlay
  // parpadee al pasar por los hijos del layout.
  function isFileDrag(event) {
    const types = Array.from(event.dataTransfer?.types || []);
    const items = Array.from(event.dataTransfer?.items || []);
    return types.includes('Files')
      || types.includes('application/x-moz-file')
      || items.some((item) => item.kind === 'file')
      || Boolean(event.dataTransfer?.files?.length);
  }

  function isCaseSidebarDrop(event) {
    const target = event?.target;
    return Boolean(target && typeof target.closest === 'function' && target.closest('.case-sidebar'));
  }

  function getDragZone(event) {
    const { selected: currentSelected, uploading: currentUploading } = dragContextRef.current;
    if (currentUploading) return null;
    if (isCaseSidebarDrop(event)) return 'cases';
    return currentSelected ? 'chat' : null;
  }

  function handleFileDragEnter(event) {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    const zone = getDragZone(event);
    event.dataTransfer.dropEffect = zone ? 'copy' : 'none';
    dragDepthRef.current += 1;
    if (zone) { setDragActive(true); setDragZone(zone); }
  }

  function handleFileDragOver(event) {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    const zone = getDragZone(event);
    event.dataTransfer.dropEffect = zone ? 'copy' : 'none';
    if (zone) { setDragActive(true); setDragZone(zone); }
  }

  function resetFileDrag(event) {
    if (event && !isFileDrag(event)) return;
    dragDepthRef.current = 0;
    setDragActive(false);
    setDragZone(null);
  }

  function handleFileDragLeave(event) {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  }

  function handleFileDrop(event) {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const files = event.dataTransfer?.files;
    const dropOnSidebar = isCaseSidebarDrop(event);
    resetFileDrag();
    const { selected: currentSelected, uploading: currentUploading } = dragContextRef.current;
    if (currentUploading || !files?.length) return;
    if (dropOnSidebar) void uploadImagesAsCases(files);
    else if (currentSelected) void uploadFiles(files);
  }

  async function uploadImagesAsCases(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setUploading(true); setError('');
    const createdCases = [];
    const failures = [];
    try {
      for (const [index, file] of files.entries()) {
        setNotice(`Procesando expediente ${index + 1} de ${files.length}: ${file.name}`);
        try {
          if (!isAllowedDocumentFile(file)) throw new Error('solo se admiten archivos PDF, JPEG, PNG o WebP');
          const caseData = await api('/api/cases', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Nuevo expediente', titleMode: 'automatic' }) });
          // Cada archivo tiene su propio expediente y se selecciona mientras
          // se ejecuta su análisis. Esto hace visible la propuesta antes de
          // iniciar el siguiente elemento de la cola.
          const provisionalCase = { ...caseData.case, documentCount: 0 };
          createdCases.push(provisionalCase);
          setCases((current) => [provisionalCase, ...current.filter((item) => item.id !== provisionalCase.id)]);
          setSelected(caseData.case.id);
          setRightTab('data');
          await loadDetail(caseData.case.id);
          // No se usa el modo silencioso: la cola espera a que OCR + CRM
          // visual + propuesta terminen para pasar al siguiente expediente.
          await uploadOne(file, caseData.case.id, true, false);
          setCases((current) => current.map((item) => item.id === caseData.case.id ? { ...item, documentCount: 1 } : item));
        } catch (requestError) {
          failures.push(`${file.name}: ${requestError.message}`);
        }
      }
      if (createdCases.length) {
        const lastCase = createdCases[createdCases.length - 1];
        await loadCases(lastCase.id);
        await loadDetail(lastCase.id);
      }
      setNotice(`${createdCases.length} expediente${createdCases.length === 1 ? '' : 's'} creado${createdCases.length === 1 ? '' : 's'} y analizado${createdCases.length === 1 ? '' : 's'} en cola.${failures.length ? ` ${failures.length} archivo${failures.length === 1 ? '' : 's'} requiere${failures.length === 1 ? '' : 'n'} revisión.` : ''}`);
      if (failures.length) setError(failures.join(' · '));
    } finally { setUploading(false); }
  }

  async function sendMessage(contentOverride) {
    const content = typeof contentOverride === 'string' ? contentOverride.trim() : text.trim();
    if (!content || !selected || busy) return;
    const streamingId = `stream-${Date.now()}`;
    const clientMessageId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `message-${Date.now()}`;
    setText(''); setBusy(true); setError(''); setRetryAction(null);
    setDetail((current) => ({ ...current, messages: [...(current?.messages || []), { id: `user-${Date.now()}`, role: 'user', content, createdAt: new Date().toISOString() }, { id: streamingId, role: 'assistant', content: '', metadata: { citations: [], activities: [] } }] }));
    try {
      const response = await fetch(`/api/cases/${selected}/chat?async=1`, { method: 'POST', headers: { 'content-type': 'application/json', ...csrfHeaders() }, body: JSON.stringify({ message: content, clientMessageId }) });
      if (!response.ok) { const data = await response.json(); throw new Error(data.message || data.error || 'No se pudo consultar.'); }
      const queued = await response.json();
      if (!queued.job?.id) throw new Error('No se pudo crear el trabajo de consulta.');
      const job = await waitForJob(queued.job.id, (current) => {
        if (current.status === 'processing') setNotice('Consultando el expediente con los agentes de IA…');
      });
      const result = job.result || {};
      setDetail((current) => {
        const messages = current.messages.map((item) => item.id === streamingId
          ? { ...item, id: result.messageId || item.id, content: result.content || '', metadata: result.metadata || { citations: [], activities: [] } }
          : item);
        return { ...current, messages, proposals: [...(result.proposals || []), ...(current.proposals || [])] };
      });
      if (result.proposals?.length) setRightTab('proposals');
      await loadCases(selected);
    } catch (requestError) {
      setError(requestError.message);
      setRetryAction({ label: 'Reintentar consulta', run: () => sendMessage(content) });
      setDetail((current) => ({ ...current, messages: current.messages.filter((message) => message.id !== streamingId || message.content) }));
    } finally { setBusy(false); }
  }

  function updateField(fieldId, value) {
    setDetail((current) => ({ ...current, fields: current.fields.map((field) => field.id === fieldId ? { ...field, value } : field) }));
  }

  async function saveField(field) {
    if (savingFields.includes(field.id)) return;
    setSavingFields((current) => [...current, field.id]);
    try {
      const result = await api(`/api/cases/${selected}/canvas`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fieldId: field.id, value: field.value, version: field.version }) });
      setDetail((current) => ({ ...current, documentsStale: (current.generatedDocuments || []).length > 0, generatedDocuments: (current.generatedDocuments || []).map((document) => ({ ...document, isCurrent: false })), case: { ...current.case, updatedAt: new Date().toISOString(), ...(result.caseStatus ? { status: result.caseStatus } : {}), ...(result.caseTitle ? { title: result.caseTitle } : {}) }, fields: current.fields.map((item) => item.id === field.id ? { ...item, value: result.value ?? item.value, version: result.version, confidence: null, sources: [] } : item) }));
      if (result.caseStatus || result.caseTitle) setCases((current) => current.map((item) => item.id === selected ? { ...item, ...(result.caseStatus ? { status: result.caseStatus } : {}), ...(result.caseTitle ? { title: result.caseTitle } : {}) } : item));
    } catch (requestError) {
      setError(requestError.status === 409 ? 'El campo cambió mientras lo editabas. Se cargó la versión más reciente.' : requestError.message);
      if (requestError.status !== 409) setRetryAction({ label: 'Reintentar guardado', run: () => saveField(field) });
      if (requestError.status === 409) await loadDetail(selected);
    } finally { setSavingFields((current) => current.filter((id) => id !== field.id)); }
  }

  async function resolveProposal(proposal, accept, selection = {}) {
    setError(''); setRetryAction(null);
    try {
      await api(`/api/cases/${selected}/proposals`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proposalId: proposal.id, accept, ...selection }) });
      await Promise.all([loadDetail(selected), loadCases(selected)]);
      if (accept) setRightTab('data');
      setNotice(accept ? 'Cambios aplicados al expediente.' : 'Propuesta rechazada.');
    } catch (requestError) { setError(requestError.message); setRetryAction({ label: 'Reintentar propuesta', run: () => resolveProposal(proposal, accept, selection) }); }
  }

  function openSource(source) {
    if (!source?.documentId) return;
    window.open(`/api/documents/${source.documentId}#page=${source.page || 1}`, '_blank', 'noopener,noreferrer');
  }

  async function downloadDocuments(type, options = {}) {
    const refresh = options.refresh === true;
    if (!selected || generating) return;
    const controller = new AbortController();
    documentOperationRef.current = controller;
    setGenerating(refresh ? 'refresh' : type); setError(''); setRetryAction(null); setNotice(refresh ? 'Regenerando vistas previas y documentos oficiales…' : 'Generando desde las plantillas oficiales…'); playNotificationSound('start');
    setDocumentJob(null);
    try {
      const fresh = await loadDetail(selected);
      const persistedMissing = getMissingFieldsFromDetail(fresh, type);
      if (persistedMissing.length) throw new Error('Completa: ' + persistedMissing.join(', ') + '.');
      const response = await fetch(`/api/cases/${selected}/legal-documents`, { signal: controller.signal, method: 'POST', headers: { 'content-type': 'application/json', ...csrfHeaders() }, body: JSON.stringify({ type, refresh }) });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(documentError(data, 'No se pudieron generar los documentos.'));
      }
      const queued = await response.json();
      const jobId = queued.job?.id;
      if (!jobId) throw new Error('No se pudo crear el trabajo de generación.');
      jobOperationRef.current = jobId;
      const job = await waitForJob(jobId, (current) => {
        setDocumentJob(current);
        if (current.status === 'processing') setNotice(`Generando documentos… ${current.progressCurrent || 0}/${current.progressTotal || 0}`);
      });
      if (!refresh) {
        const artifactId = job.result?.artifactId;
        if (!artifactId) throw new Error('La generación terminó sin producir un documento descargable.');
        const artifactResponse = await fetch(`/api/generated-documents/${encodeURIComponent(artifactId)}?download=1`, { signal: controller.signal });
        if (!artifactResponse.ok) throw new Error('No se pudo recuperar el documento generado.');
        const filename = responseFilename(artifactResponse, job.result?.filename || 'documento.docx');
        const url = URL.createObjectURL(await artifactResponse.blob());
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.style.display = 'none';
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      await loadDetail(selected);
      setNotice(refresh ? 'Vistas previas y documentos actualizados.' : type === 'all' ? 'Se generaron los tres documentos.' : 'Documento generado correctamente.');
      playNotificationSound('success');
    } catch (requestError) {
      if (requestError.name === 'AbortError') { setError(''); setNotice('Descarga cancelada.'); }
      else { setError(requestError.message); setNotice(''); setRetryAction({ label: 'Reintentar generación', run: () => downloadDocuments(type, options) }); }
    } finally {
      if (documentOperationRef.current === controller) documentOperationRef.current = null;
      if (jobOperationRef.current) jobOperationRef.current = null;
      setDocumentJob(null);
      setGenerating('');
    }
  }

  function closePreview() {
    setPreview((current) => {
      if (current?.url?.startsWith('blob:')) URL.revokeObjectURL(current.url);
      return null;
    });
  }

  async function previewDocuments(type) {
    if (!selected || generating || previewing) return;
    const controller = new AbortController();
    documentOperationRef.current = controller;
    setPreviewing(type); setError(''); setRetryAction(null); setNotice('Preparando la vista previa PDF…'); playNotificationSound('start');
    setDocumentJob(null);
    try {
      const fresh = await loadDetail(selected);
      const persistedMissing = getMissingFieldsFromDetail(fresh, type);
      if (persistedMissing.length) throw new Error('Completa: ' + persistedMissing.join(', ') + '.');
      const baseUrl = `/api/cases/${selected}/legal-documents?type=${encodeURIComponent(type)}&preview=pdf`;
      const response = await fetch(baseUrl, { signal: controller.signal });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(documentError(data, 'No se pudo generar la vista previa PDF oficial.'));
      }
      const queued = await response.json();
      const jobId = queued.job?.id;
      if (!jobId) throw new Error('No se pudo crear el trabajo de vista previa.');
      jobOperationRef.current = jobId;
      const job = await waitForJob(jobId, (current) => {
        setDocumentJob(current);
        if (current.status === 'processing') setNotice('Convirtiendo la plantilla oficial a PDF…');
      });
      const artifactId = job.result?.artifactId;
      if (!artifactId) throw new Error('La vista previa terminó sin producir un PDF.');
      const filename = job.result?.filename || `${documentTypeLabels[type] || type}.pdf`;
      const url = `/api/generated-documents/${encodeURIComponent(artifactId)}`;
      const downloadUrl = `${url}?download=1`;
      setPreview((current) => {
        if (current?.url?.startsWith('blob:')) URL.revokeObjectURL(current.url);
        return { type, url, downloadUrl, filename, title: `Vista previa PDF · ${documentTypeLabels[type] || type}` };
      });
    } catch (requestError) {
      setPreviewing('');
      if (requestError.name === 'AbortError') { setError(''); setNotice('Vista previa cancelada.'); }
      else { setError(requestError.message); setNotice(''); setRetryAction({ label: 'Reintentar vista previa', run: () => previewDocuments(type) }); }
      if (documentOperationRef.current === controller) documentOperationRef.current = null;
      if (jobOperationRef.current) jobOperationRef.current = null;
      setDocumentJob(null);
    }
  }

  function previewReady() {
    setPreviewing('');
    setDocumentJob(null);
    documentOperationRef.current = null;
    setNotice('Vista previa PDF lista.');
    playNotificationSound('success');
  }

  function previewFailed() {
    setPreviewing('');
    setDocumentJob(null);
    documentOperationRef.current = null;
    setPreview((current) => {
      if (current?.url?.startsWith('blob:')) URL.revokeObjectURL(current.url);
      return null;
    });
    setError('No se pudo cargar la vista previa PDF oficial.');
    setRetryAction({ label: 'Reintentar vista previa', run: () => previewDocuments(preview?.type) });
  }

  function cancelDocumentOperation() {
    documentOperationRef.current?.abort();
    const jobId = jobOperationRef.current;
    if (jobId) {
      void api(`/api/jobs/${encodeURIComponent(jobId)}`, { method: 'POST', headers: { 'content-type': 'application/json', ...csrfHeaders() }, body: JSON.stringify({ action: 'cancel' }) }).catch(() => {});
      jobOperationRef.current = null;
      setDocumentJob((current) => current ? { ...current, status: 'canceled', currentStage: 'canceled' } : current);
    }
    if (previewing) {
      setPreviewing('');
      setPreview((current) => {
        if (current?.url?.startsWith('blob:')) URL.revokeObjectURL(current.url);
        return null;
      });
      setNotice('Vista previa cancelada.');
      documentOperationRef.current = null;
    }
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST', headers: csrfHeaders() });
    router.replace('/login');
  }

  return (
    <main className="app-shell">
      <AppHeader
        health={health}
        query={searchQuery}
        onQueryChange={(value) => { setSearchQuery(value); if (value.trim().length < 2 && searchScope === 'all' && searchStatus === 'all') setSearchResults([]); }}
        searchResults={searchResults}
        searchLoading={searchLoading}
        searchError={searchError}
        searchScope={searchScope}
        onSearchScopeChange={setSearchScope}
        searchStatus={searchStatus}
        onSearchStatusChange={setSearchStatus}
        searchOpen={searchOpen}
        onSearchOpen={() => setSearchOpen(true)}
        onSearchClose={() => setSearchOpen(false)}
        onSelectResult={(id) => { setSelected(id); setSearchQuery(''); setSearchResults([]); setSearchOpen(false); setMobileTab('chat'); }}
        onLogout={logout}
        onSettings={() => setSettingsOpen(true)}
        onRecords={() => { clearCaseSelection(); setRecordsOpen(true); }}
        recordsActive={recordsOpen}
        notifications={notifications}
        onNotificationSelect={handleNotificationSelect}
      />

      <nav className="mobile-tabs" aria-label="Áreas de trabajo">
        <button className={mobileTab === 'cases' ? 'active' : ''} type="button" onClick={() => setMobileTab('cases')}>Expedientes</button>
        <button className={mobileTab === 'chat' ? 'active' : ''} type="button" onClick={() => setMobileTab('chat')}>Chat</button>
        <button className={mobileTab === 'review' ? 'active' : ''} type="button" onClick={() => setMobileTab('review')}>Revisión</button>
      </nav>

      <NavigationSidebar
        active={recordsOpen ? 'records' : mobileTab === 'review' && rightTab === 'documents' ? 'documents' : mobileTab === 'review' && rightTab === 'activity' ? 'activity' : 'cases'}
        user={sessionUser}
        darkMode={darkMode}
        indicators={sidebarIndicators}
        onCases={() => setMobileTab('cases')}
        onCreate={createCase}
        onBulkUpload={uploadImagesAsCases}
        onRecords={() => { clearCaseSelection(); setRecordsOpen(true); }}
        onDocuments={() => { setRightTab('documents'); setMobileTab('review'); }}
        onActivity={() => { setRightTab('activity'); setMobileTab('review'); }}
        onSettings={() => setSettingsOpen(true)}
        onDarkModeChange={changeDarkMode}
        onLogout={logout}
      />

      <div className="workspace-grid">
        <div className={`mobile-pane ${mobileTab === 'cases' ? 'mobile-active' : ''}`}>
          <CaseSidebar cases={cases} selected={selected} detail={detail} filter={caseFilter} onFilterChange={(value) => { clearCaseSelection(); setCaseFilter(value); }} onSelect={(id) => { setSelected(id); setMobileTab('chat'); }} onCreate={createCase} onBulkUpload={uploadImagesAsCases} uploading={uploading} dragActive={dragActive && dragZone === 'cases'} onRename={renameCase} onToggleCompletion={toggleCompletion} onStatusChange={changeCaseStatus} onDuplicate={duplicateCase} onRequestDelete={(item) => setConfirmation({ kind: 'case', item })} onBulkDelete={() => setConfirmation({ kind: 'cases', items: cases.filter((item) => selectedCaseIds.includes(item.id)) })} onBulkComplete={bulkCompleteCases} onClearCaseSelection={clearCaseSelection} onToggleCaseSelection={toggleCaseSelection} selectedCaseIds={selectedCaseIds} onOpenDocument={(id) => window.open(`/api/documents/${id}`, '_blank', 'noopener,noreferrer')} onRetryDocument={(id) => analyzeDocument(id, selected, true)} onRequestDeleteDocument={(item) => setConfirmation({ kind: 'document', item })} analyzingIds={analyzingIds} actionBusy={caseActionBusy} />
        </div>
        <div className={`mobile-pane ${mobileTab === 'chat' ? 'mobile-active' : ''}`}>
          <ChatPanel detail={detail} selected={selected} text={text} onTextChange={setText} onSend={sendMessage} busy={busy} uploading={uploading} generating={generating} previewing={previewing} jobs={detail?.jobs || []} onUpload={(event) => { uploadFiles(event.target.files); event.target.value = ''; }} onCreate={createCase} onBulkUpload={uploadImagesAsCases} notice={notice} error={error} onDismissNotice={() => setNotice('')} onDismissError={() => { setError(''); setRetryAction(null); }} onRetry={retryAction ? () => { const action = retryAction.run; setRetryAction(null); action(); } : null} retryLabel={retryAction?.label} onOpenActivity={() => { setRightTab('activity'); setMobileTab('review'); }} onOpenReview={() => { setRightTab(detail?.proposals?.some((proposal) => proposal.status === 'pending') ? 'proposals' : 'data'); setMobileTab('review'); }} onOpenSource={openSource} dragActive={dragActive && dragZone === 'chat'} dragZone={dragZone} />
        </div>
        <div className={`mobile-pane ${mobileTab === 'review' ? 'mobile-active' : ''}`}>
          <ReviewPanel detail={detail} activeTab={rightTab} onTabChange={setRightTab} onFieldChange={updateField} onSaveField={saveField} savingFields={savingFields} onResolveProposal={resolveProposal} onOpenSource={openSource} onDownload={downloadDocuments} onPreview={previewDocuments} onRegenerate={() => downloadDocuments('all', { refresh: true })} generating={generating} previewing={previewing} documentsStale={Boolean(detail?.documentsStale)} />
        </div>
      </div>

      {recordsOpen && (
        <div className="records-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRecordsOpen(false); }}>
          <div className="records-modal-dialog" role="dialog" aria-modal="true" aria-label="Registros de expedientes completados">
            <CompletedRecordsPanel records={completedRecords} loading={recordsLoading} error={recordsError} onClose={() => setRecordsOpen(false)} onRetry={() => { setRecordsOpen(false); window.setTimeout(() => setRecordsOpen(true), 0); }} onSelect={(id) => { setSelected(id); setRecordsOpen(false); setMobileTab('chat'); }} />
          </div>
        </div>
      )}

      <ConfirmDialog open={Boolean(confirmation)} title={confirmation?.kind === 'cases' ? `Eliminar ${confirmation.items.length} expedientes` : confirmation?.kind === 'case' ? 'Eliminar expediente' : 'Eliminar documento'} description={confirmation?.kind === 'cases' ? `Se eliminarán ${confirmation.items.length} expedientes con sus documentos, mensajes, campos y propuestas. Esta acción no puede deshacerse.` : confirmation?.kind === 'case' ? `Se eliminará “${confirmation?.item?.title}”, sus documentos, mensajes, campos y propuestas. Esta acción no puede deshacerse.` : `Se eliminará “${confirmation?.item?.name}” y todo su análisis. Esta acción no puede deshacerse.`} confirmLabel="Eliminar definitivamente" busy={caseActionBusy} onCancel={() => setConfirmation(null)} onConfirm={confirmDestructiveAction} />
      <CompletionGuardDialog open={Boolean(completionWarning)} cases={completionWarning?.cases || []} onClose={() => setCompletionWarning(null)} />
      <DocumentPreviewModal preview={preview} onClose={closePreview} onReady={previewReady} onError={previewFailed} />
      <DocumentOperationOverlay operation={generating ? { kind: 'download', type: generating, job: documentJob } : previewing ? { kind: 'preview', type: previewing, job: documentJob } : null} onCancel={cancelDocumentOperation} />
      <SettingsPanel open={settingsOpen} user={sessionUser} onClose={() => setSettingsOpen(false)} darkMode={darkMode} onDarkModeChange={changeDarkMode} onLogout={logout} />
    </main>
  );
}

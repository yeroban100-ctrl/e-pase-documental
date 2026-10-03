'use client';

import { useMemo, useState } from 'react';
import Image from 'next/image';
import { Icon } from './Icons';

const columns = [
  ['resol', 'N.º resolución'],
  ['ifi', 'IFI'],
  ['nombre', 'Nombre'],
  ['dni', 'DNI'],
  ['fecha_infr', 'Fecha infr.'],
  ['papeleta', 'Papeleta'],
  ['placa', 'Placa'],
  ['distrito', 'Distrito'],
  ['provincia', 'Provincia'],
  ['departamento', 'Departamento'],
  ['domicilio', 'Domicilio'],
  ['infraccion', 'Infracción'],
];

function fieldText(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return Object.values(value).filter(Boolean).join(' · ') || '—';
  return String(value);
}

function displayDate(value) {
  const text = fieldText(value);
  if (text === '—') return text;
  const date = new Date(`${text}T00:00:00`);
  return Number.isNaN(date.getTime()) ? text : date.toLocaleDateString('es-PE');
}

function isoDate(value) {
  const text = fieldText(value);
  if (text === '—') return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const local = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  return local ? `${local[3]}-${local[2].padStart(2, '0')}-${local[1].padStart(2, '0')}` : '';
}

function resolutionNumber(row) {
  const source = row.values?.resol || row.title || '';
  const match = String(source).match(/\d+/);
  return match ? Number(match[0]) : Number.POSITIVE_INFINITY;
}

function sortedRecords(records) {
  return [...records].sort((left, right) => {
    const difference = resolutionNumber(left) - resolutionNumber(right);
    if (difference !== 0) return difference;
    return String(left.values?.resol || left.title || '').localeCompare(String(right.values?.resol || right.title || ''), 'es', { numeric: true });
  });
}

function excelText(value) {
  return String(fieldText(value)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function exportExcel(records) {
  const headers = ['Expediente', ...columns.map(([, label]) => label), 'Estado'];
  const rows = records.map((record) => [
    record.title || 'Expediente sin nombre',
    ...columns.map(([key]) => key === 'fecha_infr' ? displayDate(record.values?.[key]) : fieldText(record.values?.[key])),
    'Completado',
  ]);
  const tableRows = [headers, ...rows].map((row, index) => `<tr>${row.map((cell) => `<${index === 0 ? 'th' : 'td'}>${excelText(cell)}</${index === 0 ? 'th' : 'td'}>`).join('')}</tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>table{border-collapse:collapse;font-family:Arial;font-size:10pt}th,td{border:1px solid #9aa9b2;padding:6px;text-align:left}th{background:#dceef9}</style></head><body><table>${tableRows}</table></body></html>`;
  const blob = new Blob([`\uFEFF${html}`], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'Registro_Expedientes_Completados.xls';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CompletedRecordsPanel({ records = [], loading = false, error = '', onRetry, onSelect, onClose }) {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [query, setQuery] = useState('');
  const orderedRecords = useMemo(() => sortedRecords(records), [records]);
  const filteredRecords = useMemo(() => orderedRecords.filter((record) => {
    const date = isoDate(record.values?.fecha_infr);
    const searchable = [record.title, ...columns.map(([key]) => record.values?.[key])].map(fieldText).join(' ').toLocaleLowerCase('es-PE');
    const searchMatch = !query.trim() || searchable.includes(query.trim().toLocaleLowerCase('es-PE'));
    return searchMatch && (!fromDate || (date && date >= fromDate)) && (!toDate || (date && date <= toDate));
  }), [orderedRecords, fromDate, toDate, query]);

  return (
    <section className="workspace-panel completed-records-panel" aria-label="Registros de expedientes completados">
      <div className="records-print-brand" aria-hidden="true">
        <Image src="/branding/escudo-chincheros-recortado.png" alt="" width={58} height={58} priority unoptimized />
        <div><span>Municipalidad Provincial de</span><strong>Chincheros</strong><small>Sub Gerencia de Transporte y Seguridad Vial</small></div>
      </div>
      <header className="records-header">
        <div>
          <span className="eyebrow">Registro histórico</span>
          <h1>Expedientes completados</h1>
          <p>Consulta los 12 campos consolidados y ordena visualmente por el número de resolución generado.</p>
        </div>
        <div className="records-header-tools">
          <button className="icon-button records-close-button" type="button" aria-label="Cerrar registros" title="Cerrar registros" onClick={onClose}><Icon name="close" size={17} /></button>
          <div className="records-summary"><Icon name="check" size={16} /><strong>{filteredRecords.length}</strong><span>de {records.length} registro{records.length === 1 ? '' : 's'}</span></div>
          <div className="records-toolbar" role="toolbar" aria-label="Acciones de registros">
            <button className="button compact secondary" type="button" onClick={() => exportExcel(filteredRecords)} disabled={!filteredRecords.length}><Icon name="download" size={14} /> Excel</button>
            <button className="button compact secondary" type="button" onClick={() => window.print()} disabled={!filteredRecords.length}><Icon name="print" size={14} /> Imprimir</button>
          </div>
        </div>
      </header>

      <div className="records-filters" aria-label="Filtrar registros por fecha de infracción">
        <label className="records-search-field"><Icon name="search" size={14} /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar resolución, expediente, papeleta o nombre" aria-label="Buscar en registros" /></label>
        <strong>Fecha de infracción</strong>
        <label>Desde<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label>
        <label>Hasta<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>
        {(query || fromDate || toDate) && <button className="button compact ghost" type="button" onClick={() => { setQuery(''); setFromDate(''); setToDate(''); }}>Limpiar</button>}
      </div>

      {loading && (
        <div className="records-state" role="status"><span className="loading-spinner" aria-hidden="true" />Cargando registros completados…</div>
      )}
      {!loading && error && (
        <div className="records-state records-error" role="alert"><span>{error}</span>{onRetry && <button className="button compact secondary" type="button" onClick={onRetry}>Reintentar</button>}</div>
      )}
      {!loading && !error && !records.length && (
        <div className="records-state records-empty"><Icon name="check" size={22} /><strong>Aún no hay expedientes completados</strong><span>Cuando completes los 12 campos y marques un expediente como completado, aparecerá aquí.</span></div>
      )}
      {!loading && !error && records.length > 0 && !filteredRecords.length && (
        <div className="records-state records-empty"><Icon name="search" size={22} /><strong>No hay coincidencias</strong><span>Prueba con otros criterios o limpia los filtros para ver todos los expedientes.</span></div>
      )}
      {!loading && !error && filteredRecords.length > 0 && (
        <div className="records-table-wrap">
          <div className="records-table-meta"><span>{filteredRecords.length} expediente{filteredRecords.length === 1 ? '' : 's'} con información completa</span><span>Orden: N.º de resolución ascendente</span></div>
          <table className="records-table">
            <thead>
              <tr>
                <th scope="col">Expediente</th>
                {columns.map(([, label]) => <th scope="col" key={label}>{label}</th>)}
                <th scope="col">Estado</th>
              </tr>
            </thead>
            <tbody>
              {filteredRecords.map((record) => (
                <tr key={record.id} onClick={() => onSelect?.(record.id)} tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect?.(record.id); } }}>
                  <th scope="row" title={record.title}>{record.title || 'Expediente sin nombre'}</th>
                  {columns.map(([key]) => <td key={key} title={fieldText(record.values?.[key])}>{key === 'fecha_infr' ? displayDate(record.values?.[key]) : fieldText(record.values?.[key])}</td>)}
                  <td><span className="records-status"><Icon name="check" size={12} /> Completado</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

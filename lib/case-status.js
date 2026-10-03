export const CASE_STATUSES = ['active', 'in_progress', 'completed'];

export const CASE_STATUS_LABELS = {
  active: 'Activo',
  in_progress: 'En proceso',
  completed: 'Completado',
};

export function getCaseStatusLabel(status) {
  return CASE_STATUS_LABELS[status] || CASE_STATUS_LABELS.active;
}

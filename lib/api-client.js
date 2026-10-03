const messages = {
  analysis_failed: 'El archivo se guardó, pero no se pudo completar el análisis.',
  auth_not_configured: 'El acceso no está configurado. Define APP_PASSWORD_HASH en el entorno del servidor.',
  already_resolved: 'Esta propuesta ya fue revisada. Actualiza el expediente para ver su estado.',
  blob_not_configured: 'El almacenamiento de archivos no está configurado.',
  forbidden: 'Tu usuario no tiene permisos para realizar esta acción.',
  csrf_invalid: 'La sesión de seguridad expiró. Recarga la página e inténtalo de nuevo.',
  csrf_origin_invalid: 'La solicitud fue bloqueada por seguridad de origen.',
  username_exists: 'Ese nombre de usuario ya está registrado.',
  invalid_role: 'El rol indicado no es válido.',
  last_admin_required: 'Debe existir al menos un administrador activo.',
  bulk_action_failed: 'No se pudo completar la acción masiva. Actualiza la lista e inténtalo de nuevo.',
  file_too_large: 'El archivo supera el límite de 25 MB.',
  invalid_action: 'La acción masiva no es válida.',
  invalid_ids: 'No hay expedientes seleccionados.',
  invalid_request: 'La solicitud de propuesta no es válida. Actualiza la página e inténtalo de nuevo.',
  ollama_unreachable: 'No se pudo conectar con Ollama Cloud. Puedes reintentar.',
  ollama_unauthorized: 'La API key de Ollama Cloud no es válida. Revisa la configuración y reinicia el servidor.',
  ollama_service_unavailable: 'Ollama Cloud no está disponible en este momento. Puedes reintentar.',
  invalid_current_password: 'La contraseña actual no es correcta.',
  invalid_infraccion: 'La infracción debe tener el formato L-00, M-00 o G-00.',
  password_too_long: 'La nueva contraseña es demasiado larga.',
  password_too_short: 'La nueva contraseña debe tener al menos 8 caracteres.',
  password_update_failed: 'No se pudo actualizar la contraseña.',
  analysis_enqueue_failed: 'No se pudo poner el análisis en cola. Reintenta la operación.',
  job_failed: 'El trabajo no pudo completarse. Puedes reintentarlo.',
  job_timeout: 'La operación está tardando demasiado. Revisa el estado o reintenta.',
  proposal_not_found: 'La propuesta ya no existe en este expediente. Actualiza la página.',
  proposal_resolution_failed: 'No se pudo actualizar la propuesta. Revisa la conexión e inténtalo de nuevo.',
  too_many_pages: 'El PDF supera el límite de 50 páginas.',
  unsupported_type: 'Formato no compatible. Usa PDF, JPEG, PNG o WebP.',
  unsupported_proposal: 'Ese tipo de propuesta ya no está disponible.',
  version_conflict: 'Los datos cambiaron en otra operación.',
};

export async function api(url, options) {
  const requestOptions = { ...(options || {}) };
  const method = String(requestOptions.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && typeof document !== 'undefined') {
    const token = document.cookie.match(/(?:^|;\s*)pase_csrf=([^;]+)/)?.[1];
    if (token) requestOptions.headers = { ...(requestOptions.headers || {}), 'x-csrf-token': decodeURIComponent(token) };
  }
  const response = await fetch(url, requestOptions);
  let data = {};
  try {
    data = await response.json();
  } catch {
    // Algunas descargas válidas no contienen JSON.
  }
  if (response.status === 401) {
    const error = new Error('UNAUTHORIZED');
    error.status = 401;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(data.message || messages[data.error] || data.error || 'Ocurrió un error inesperado.');
    error.code = data.error;
    error.status = response.status;
    error.details = data;
    throw error;
  }
  return data;
}

export function csrfHeaders() {
  if (typeof document === 'undefined') return {};
  const token = document.cookie.match(/(?:^|;\s*)pase_csrf=([^;]+)/)?.[1];
  return token ? { 'x-csrf-token': decodeURIComponent(token) } : {};
}

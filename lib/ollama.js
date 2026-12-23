import { Ollama } from 'ollama';
const host = process.env.OLLAMA_HOST || 'https://ollama.com';
export const reasoningModel = process.env.OLLAMA_REASONING_MODEL || 'gpt-oss:120b';
export const visionModel = process.env.OLLAMA_VISION_MODEL || 'gemma4:31b';

export const ollamaClient = new Ollama({ host, headers: process.env.OLLAMA_API_KEY ? { Authorization: `Bearer ${process.env.OLLAMA_API_KEY}` } : undefined });

export async function checkOllamaConnection(timeoutMs = 5000) {
  if (!process.env.OLLAMA_API_KEY) return { reachable: false, available: false, authorized: false, reason: 'missing_api_key' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(host, {
      method: 'GET',
      headers: process.env.OLLAMA_API_KEY ? { Authorization: `Bearer ${process.env.OLLAMA_API_KEY}` } : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });
    const unauthorized = response.status === 401 || response.status === 403;
    const available = response.ok || [401, 403, 404, 405].includes(response.status);
    return {
      reachable: true,
      available,
      authorized: !unauthorized,
      statusCode: response.status,
      reason: unauthorized ? 'invalid_api_key' : available ? 'connected' : 'service_unavailable',
    };
  } catch (error) {
    return {
      reachable: false,
      available: false,
      authorized: false,
      reason: error?.name === 'AbortError' ? 'timeout' : 'network_blocked',
      causeCode: error?.cause?.code || null,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function describeOllamaFailure(error) {
  const message = error instanceof Error ? error.message : String(error || '');
  const statusCode = Number(error?.status || error?.statusCode || error?.status_code || error?.cause?.statusCode || 0) || null;
  const causeCode = error?.cause?.code || null;
  const unauthorized = [401, 403].includes(statusCode) || /unauthorized|forbidden|invalid.*(key|token)|api key/i.test(message);
  const networkFailure = message === 'fetch failed' || ['EACCES', 'ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT'].includes(causeCode) || /socket no permitido|access denied|network/i.test(message);

  if (unauthorized) {
    return { code: 'ollama_unauthorized', message: 'La API key de Ollama Cloud no es válida o no tiene permisos. Revisa OLLAMA_API_KEY y reinicia el servidor.', retryable: false, statusCode, causeCode };
  }
  if (networkFailure) {
    return { code: 'ollama_unreachable', message: causeCode === 'EACCES' ? 'El servidor local no tiene permiso para conectarse a Ollama Cloud. Autoriza conexiones HTTPS salientes para Node.js y reintenta.' : 'No se pudo conectar con Ollama Cloud. Verifica la red del servidor y reintenta.', retryable: true, statusCode, causeCode };
  }
  return { code: 'ollama_service_unavailable', message: 'Ollama Cloud respondió con un error. Revisa el estado del servicio y reintenta.', retryable: true, statusCode, causeCode };
}

export async function chat(options) {
  return ollamaClient.chat(options);
}

export async function visionText(imageBase64, prompt) {
  const response = await chat({
    model: visionModel,
    stream: false,
    messages: [{ role: 'user', content: prompt, images: [imageBase64] }],
  });
  return response.message?.content || '';
}

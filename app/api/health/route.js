import { authStatus, PERMISSIONS, requireAuth } from '@/lib/auth';
import { checkOllamaConnection } from '@/lib/ollama';

export const runtime = 'nodejs';

export async function GET() {
  try {
    await requireAuth(PERMISSIONS.SYSTEM_READ);
    const configured = Boolean(process.env.OLLAMA_API_KEY);
    const connection = configured ? await checkOllamaConnection() : { reachable: false, available: false, authorized: false, reason: 'missing_api_key' };
    const diagnosticMessages = {
      connected: 'Conexión disponible.',
      missing_api_key: 'Falta configurar OLLAMA_API_KEY.',
      invalid_api_key: 'La API key fue rechazada por Ollama Cloud.',
      network_blocked: 'El servidor no puede abrir una conexión HTTPS hacia Ollama Cloud.',
      timeout: 'Ollama Cloud no respondió dentro del tiempo esperado.',
      service_unavailable: 'Ollama Cloud respondió con un estado no disponible.',
    };
    return Response.json({
      ollama: {
        configured,
        ...connection,
        diagnostic: diagnosticMessages[connection.reason] || 'No se pudo determinar el estado de Ollama Cloud.',
        host: process.env.OLLAMA_HOST || 'https://ollama.com',
        reasoningModel: process.env.OLLAMA_REASONING_MODEL || 'gpt-oss:120b',
        visionModel: process.env.OLLAMA_VISION_MODEL || 'gemma4:31b',
      },
      storage: process.env.BLOB_READ_WRITE_TOKEN ? 'vercel-blob' : 'sqlite',
      database: process.env.TURSO_DATABASE_URL?.startsWith('file:') ? 'sqlite-local' : 'turso',
    });
  } catch (error) {
    return Response.json({ error: error.message === 'UNAUTHORIZED' ? 'unauthorized' : error.message === 'FORBIDDEN' ? 'forbidden' : error.message }, { status: authStatus(error) });
  }
}

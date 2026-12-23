# Pase · AI

Aplicación personal para organizar expedientes, subir imágenes/PDF, conversar con Ollama Cloud y mantener un lienzo de datos persistentes.

## Desarrollo

1. Copia `.env.example` a `.env.local`.
2. Con el runtime Node/pnpm instalado, ejecuta `pnpm install`.
3. En Windows, ejecuta `start-local.cmd` y abre `http://localhost:3000`. Mantén abierta la ventana del servidor; `Ctrl+C` lo detiene.

También puedes usar `pnpm dev` si Node y pnpm están disponibles en `PATH`. Para un arranque oculto opcional, usa `powershell -File scripts/start-local.ps1`; los logs se guardan en `.local/`.

Sin `APP_PASSWORD_HASH`, el modo desarrollo acepta `demo` con el usuario inicial `admin`. Las sesiones se almacenan de forma persistente, expiran y pueden revocarse; los roles disponibles son `administrator` (administrador), `reviewer` (revisor), `operator` (operador) y `consultation` (consulta), con permisos aplicados en cada API. Los administradores pueden crear y revocar usuarios desde Configuración de usuario. Sin `BLOB_READ_WRITE_TOKEN`, los archivos de desarrollo se guardan temporalmente como BLOB base64 en SQLite; en producción configura Vercel Blob privado.

## Producción

Configura `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `BLOB_READ_WRITE_TOKEN`, `OLLAMA_API_KEY`, `APP_PASSWORD_HASH` (SHA-256 hexadecimal de la contraseña, compatible con la migración) y un `SESSION_SECRET` aleatorio de al menos 32 caracteres. Ejecuta `pnpm db:migrate` contra Turso antes del primer despliegue.

El acceso directo a Ollama Cloud usa `OLLAMA_HOST=https://ollama.com`, `OLLAMA_REASONING_MODEL=gpt-oss:120b` y `OLLAMA_VISION_MODEL=gemma4:31b`.

Para papeletas PASE, el OCR usa texto nativo antes de visión; los PDF con texto
suficiente no se rasterizan. En imágenes relee siempre nombre/identidad e
infracción mediante recortes, y la fecha solo si es dudosa. Las discrepancias,
placas incompletas y lecturas de identidad sin fuente independiente se proponen
para cotejo humano: la propuesta permite corregir y aplicar campos por separado.
Las dos lecturas de Gemma no cuentan como motores independientes ni garantizan
precisión; antes de automatizar la confirmación se requiere un corpus etiquetado
y una segunda lectura OCR independiente. Puedes ajustar `OCR_MAX_CONCURRENT_JOBS`
(por defecto `1`), `OCR_MAX_VISION_CALLS_PER_DOCUMENT` (por defecto `4`) y
`OCR_VISION_TIMEOUT_MS` (por defecto `25000`). Cada ejecución guarda solo
métricas técnicas, estrategia, hash de origen y advertencias; no duplica el
texto ni las imágenes del documento en telemetría.

## Trabajos asíncronos

El análisis OCR, las consultas de IA y la generación DOCX/PDF se registran en
la tabla `jobs` y devuelven un `jobId`. El frontend consulta su progreso y puede
cancelar operaciones pendientes desde la misma pantalla. Los estados posibles
son `pending`, `processing`, `completed`, `failed` y `canceled`; los errores
transitorios se reintentan automáticamente hasta tres veces.

En desarrollo, el trabajador se ejecuta dentro del proceso Node para que pueda
probarse con `pnpm dev`. En producción se recomienda mover los mismos runners a
un worker persistente o a una cola administrada (Redis/BullMQ, QStash o SQS),
manteniendo la tabla de trabajos como registro de auditoría y recuperación.

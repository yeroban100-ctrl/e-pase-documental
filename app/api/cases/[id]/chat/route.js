import { PERMISSIONS, requireAuth } from '@/lib/auth';
import { exec, id, json, now, query } from '@/lib/db';
import { chat, describeOllamaFailure, reasoningModel, visionText } from '@/lib/ollama';
import { proposalSchema } from '@/lib/schemas';
import { extractSatCode, getSatInfraction, SAT_INFRACTIONS_SOURCE } from '@/lib/sat-infracciones';
import { enqueueJob, registerJobRunner } from '@/lib/job-queue';

export const runtime = 'nodejs';
export const maxDuration = 300;

const tools = [
  {
    type: 'function',
    function: {
      name: 'search_documents',
      description: 'Busca fragmentos relevantes del expediente y devuelve documento, página y texto.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_canvas',
      description: 'Lee los campos actuales del lienzo PASE.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_canvas_change',
      description: 'Propone un cambio que el usuario deberá confirmar; nunca modifica directamente.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['field_patch'] },
          payload: { type: 'object' },
        },
        required: ['kind', 'payload'],
      },
    },
  },
];

function normalizeArguments(value) {
  if (value && typeof value === 'object') return value;
  return json(value, {});
}

async function executeTool(name, rawArguments, caseId) {
  const args = normalizeArguments(rawArguments);
  if (name === 'search_documents') {
    const rawQuery = String(args.query || '').slice(0, 120);
    const term = rawQuery
      .replace(/[^\p{L}\p{N} ]/gu, ' ')
      .trim()
      .split(/\s+/)
      .slice(0, 8)
      .join(' OR ');
    let rows = [];
    try {
      rows = await query(`SELECT c.document_id AS documentId,d.name AS documentName,
        c.page_number AS page,c.content
        FROM document_chunks_fts f
        JOIN document_chunks c ON c.rowid=f.rowid
        JOIN documents d ON d.id=c.document_id
        WHERE d.case_id=? AND f MATCH ? LIMIT 12`, [caseId, term || 'x']);
    } catch {
      rows = await query(`SELECT c.document_id AS documentId,d.name AS documentName,
        c.page_number AS page,c.content
        FROM document_chunks c JOIN documents d ON d.id=c.document_id
        WHERE d.case_id=? AND c.content LIKE ? LIMIT 12`, [caseId, `%${rawQuery.slice(0, 80)}%`]);
    }
    const citations = rows.map((row) => ({
      documentId: row.documentId,
      documentName: row.documentName,
      page: Number(row.page),
      excerpt: String(row.content || '').slice(0, 280),
    }));
    return { content: JSON.stringify(citations), citations };
  }
  if (name === 'get_canvas') {
    const fields = await query(
      'SELECT field_key AS fieldKey,label,value_json AS value,confidence,sources_json AS sources FROM canvas_fields WHERE case_id=?',
      [caseId],
    );
    return { content: JSON.stringify(fields), citations: [] };
  }
  if (name === 'propose_canvas_change') {
    const parsed = proposalSchema.safeParse({ caseId, kind: args.kind, payload: args.payload });
    if (!parsed.success) return { content: JSON.stringify({ error: 'invalid_proposal' }), citations: [] };
    const proposal = { id: id(), ...parsed.data, status: 'pending', createdAt: now() };
    await exec(
      'INSERT INTO agent_proposals(id,case_id,kind,payload_json,created_at) VALUES(?,?,?,?,?)',
      [proposal.id, caseId, proposal.kind, JSON.stringify(proposal.payload), proposal.createdAt],
    );
    return { content: JSON.stringify(proposal), citations: [], proposal };
  }
  return { content: JSON.stringify({ error: 'unknown_tool' }), citations: [] };
}

function uniqueCitations(citations) {
  const seen = new Set();
  return citations.filter((citation) => {
    const key = `${citation.documentId}:${citation.page}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sendEvent(controller, encoder, event) {
  controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
}

async function documentBytes(document) {
  if (document.storage_kind === 'sqlite') return Buffer.from(document.blob_data || '', 'base64');
  if (!document.blob_url) throw new Error('document_blob_missing');
  const response = await fetch(document.blob_url, {
    headers: process.env.BLOB_READ_WRITE_TOKEN
      ? { Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}` }
      : undefined,
  });
  if (!response.ok) throw new Error('document_blob_fetch_failed');
  return Buffer.from(await response.arrayBuffer());
}

async function collectVisualEvidence(caseId, question) {
  const documents = await query(
    `SELECT id,name,mime_type,storage_kind,blob_url,blob_data
     FROM documents WHERE case_id=? AND mime_type IN ('image/jpeg','image/png','image/webp')
     ORDER BY created_at DESC LIMIT 4`,
    [caseId],
  );
  const evidence = [];
  const citations = [];
  const activities = [];

  for (const document of documents) {
    activities.push({ name: 'analyze_image', status: 'started' });
    try {
      const bytes = await documentBytes(document);
      const answer = await visionText(
        bytes.toString('base64'),
        `Analiza visualmente esta papeleta peruana de infracción de tránsito para responder la pregunta del usuario.
Pregunta del usuario: ${question.slice(0, 500)}
Lee únicamente la información visible en la imagen: nombre, DNI, fecha, número de papeleta, placa, distrito, provincia, departamento, domicilio e infracción. Comprueba especialmente fechas y el código L-00, M-00 o G-00. Si un dato no se distingue, indica NO_LEGIBLE. No inventes ni completes datos por contexto. Devuelve una transcripción breve y factual con las etiquetas que puedas verificar.`,
      );
      const excerpt = String(answer || '').trim().slice(0, 1800);
      if (excerpt) {
        evidence.push(`[${document.name}, p.1]\n${excerpt}`);
        citations.push({ documentId: document.id, documentName: document.name, page: 1, excerpt: excerpt.slice(0, 280) });
      }
      activities[activities.length - 1].status = 'completed';
    } catch (error) {
      activities[activities.length - 1].status = 'failed';
      console.error('[cases/chat] visual evidence failed', { documentId: document.id, message: error.message });
    }
  }
  return { evidence, citations, activities };
}

async function collectSatEvidence(caseId, question) {
  const asksAboutInfraction = /papeleta|infracci[oó]n|c[oó]digo|multa|sanci[oó]n|puntos/i.test(question);
  if (!asksAboutInfraction) return { context: '', code: '', source: '' };

  let code = extractSatCode(question);
  if (!code) {
    const fields = await query(
      'SELECT field_key AS fieldKey,value_json AS value FROM canvas_fields WHERE case_id=? AND field_key=? LIMIT 1',
      [caseId, 'infraccion'],
    );
    if (fields[0]) {
      try { code = extractSatCode(JSON.parse(fields[0].value)); } catch { code = extractSatCode(fields[0].value); }
    }
  }
  if (!code) return { context: '', code: '', source: '' };

  const entry = await getSatInfraction(code);
  if (!entry) return { context: `No se encontró el código ${code} en la tabla oficial consultada. Indica al usuario que verifique la lectura del código.`, code, source: SAT_INFRACTIONS_SOURCE };
  const context = [
    `CONSULTA OFICIAL SAT PARA ${entry.code}`,
    `Descripción: ${entry.description}`,
    `Calificación: ${entry.classification}`,
    `Monto de multa: S/ ${entry.fineAmount || 'no indicado'}`,
    `Monto con descuento: S/ ${entry.discountAmount || 'no indicado'}`,
    `Sanción: ${entry.sanction || 'no indicada'}`,
    `Puntos: ${entry.points || 'no indicados'}`,
    `Medida preventiva: ${entry.preventiveMeasure || 'no indicada'}`,
    `Obligado solidario: ${entry.jointLiability || 'no indicado'}`,
    `Fuente: ${SAT_INFRACTIONS_SOURCE}`,
  ].join('\n');
  return { context, code, source: SAT_INFRACTIONS_SOURCE };
}

async function generateChatAnswer(caseId, question, { updateProgress = async () => {}, isCanceled = async () => false } = {}) {
  const userMessage = question.trim();
  await exec('INSERT INTO messages(id,case_id,role,content,created_at) VALUES(?,?,?,?,?)', [id(), caseId, 'user', userMessage, now()]);
  await updateProgress({ current: 1, total: 4, stage: 'collecting_evidence' });
  const history = await query('SELECT role,content FROM messages WHERE case_id=? ORDER BY created_at DESC LIMIT 20', [caseId]);
  const visual = await collectVisualEvidence(caseId, userMessage);
  if (await isCanceled()) return { canceled: true };
  await updateProgress({ current: 2, total: 4, stage: 'consulting_sat' });
  const sat = await collectSatEvidence(caseId, userMessage);
  const visualContext = visual.evidence.length
    ? `\n\nEVIDENCIA VISUAL OBTENIDA POR GEMMA (úsala internamente; no muestres el nombre del archivo ni la página):\n${visual.evidence.join('\n\n')}`
    : '';
  const satContext = sat.context
    ? `\n\nDATOS OFICIALES DEL SAT (prioriza estos datos para responder sobre el código; no inventes ni sustituyas montos):\n${sat.context}`
    : '';
  const messages = [{
    role: 'system',
    content: `Eres un asistente documental en español para expedientes de tránsito. Cuando la pregunta trate sobre una papeleta, prioriza los datos oficiales del SAT cuando estén disponibles y usa la evidencia visual proporcionada por Gemma para los datos particulares del documento. Contrasta con search_documents si es necesario. Explica el código, su descripción, calificación, monto, descuento, sanción, puntos y medida preventiva cuando la consulta lo pida. Usa las fuentes internamente, pero responde únicamente con una explicación clara y directa: no escribas referencias entre corchetes, nombres de archivos, números de página ni apartados de fuentes. No inventes datos; si la evidencia es ilegible, dilo claramente. Para modificar los campos del lienzo usa propose_canvas_change y espera confirmación humana.${satContext}${visualContext}`,
  }, ...history.reverse()];

  await updateProgress({ current: 3, total: 4, stage: 'consulting_ollama' });
  if (await isCanceled()) return { canceled: true };
  let response = await chat({ model: reasoningModel, messages, tools, stream: false });
  const proposals = [];
  const citations = [...visual.citations];
  const activities = [...visual.activities];
  for (let round = 0; round < 3 && response.message?.tool_calls?.length; round += 1) {
    if (await isCanceled()) return { canceled: true };
    messages.push(response.message);
    for (const call of response.message.tool_calls) {
      const name = call.function.name;
      activities.push({ name, status: 'started' });
      const result = await executeTool(name, call.function.arguments, caseId);
      messages.push({ role: 'tool', tool_name: name, content: result.content });
      citations.push(...result.citations);
      if (result.proposal) proposals.push(result.proposal);
      activities.push({ name, status: 'completed' });
    }
    response = await chat({ model: reasoningModel, messages, tools, stream: false });
  }
  const content = response.message?.content || 'No pude elaborar una respuesta con la información disponible.';
  const sourceList = uniqueCitations(citations);
  const metadata = { citations: sourceList, activities };
  const assistantId = id();
  await exec('INSERT INTO messages(id,case_id,role,content,metadata,created_at) VALUES(?,?,?,?,?,?)', [assistantId, caseId, 'assistant', content, JSON.stringify(metadata), now()]);
  await updateProgress({ current: 4, total: 4, stage: 'response_ready' });
  return { messageId: assistantId, content, metadata, proposals };
}

async function runChatJob(job, context) {
  const result = await generateChatAnswer(job.payload.caseId, job.payload.message, context);
  return result;
}

registerJobRunner('chat_completion', runChatJob);

export async function POST(request, { params }) {
  try {
    const session = await requireAuth(PERMISSIONS.CHAT_USE);
    const { id: caseId } = await params;
    const { message, clientMessageId } = await request.json();
    if (!message?.trim()) return Response.json({ error: 'message_required' }, { status: 400 });

    if (new URL(request.url).searchParams.get('async') === '1') {
      const job = await enqueueJob({
        type: 'chat_completion',
        payload: { caseId, message: message.trim().slice(0, 4000), clientMessageId: clientMessageId || id() },
        caseId,
        createdBy: session.user.id,
        priority: 50,
        idempotencyKey: `chat:${caseId}:${clientMessageId || id()}`,
      });
      return Response.json({ queued: true, job }, { status: 202 });
    }

    await exec(
      'INSERT INTO messages(id,case_id,role,content,created_at) VALUES(?,?,?,?,?)',
      [id(), caseId, 'user', message.trim(), now()],
    );
    const history = await query(
      'SELECT role,content FROM messages WHERE case_id=? ORDER BY created_at DESC LIMIT 20',
      [caseId],
    );
    const visual = await collectVisualEvidence(caseId, message.trim());
    const sat = await collectSatEvidence(caseId, message.trim());
    const visualContext = visual.evidence.length
      ? `\n\nEVIDENCIA VISUAL OBTENIDA POR GEMMA (úsala internamente; no muestres el nombre del archivo ni la página):\n${visual.evidence.join('\n\n')}`
      : '';
    const satContext = sat.context
      ? `\n\nDATOS OFICIALES DEL SAT (prioriza estos datos para responder sobre el código; no inventes ni sustituyas montos):\n${sat.context}`
      : '';
    const messages = [
      {
        role: 'system',
        content: `Eres un asistente documental en español para expedientes de tránsito. Cuando la pregunta trate sobre una papeleta, prioriza los datos oficiales del SAT cuando estén disponibles y usa la evidencia visual proporcionada por Gemma para los datos particulares del documento. Contrasta con search_documents si es necesario. Explica el código, su descripción, calificación, monto, descuento, sanción, puntos y medida preventiva cuando la consulta lo pida. Usa las fuentes internamente, pero responde únicamente con una explicación clara y directa: no escribas referencias entre corchetes, nombres de archivos, números de página ni apartados de fuentes. No inventes datos; si la evidencia es ilegible, dilo claramente. Para modificar los campos del lienzo usa propose_canvas_change y espera confirmación humana.${satContext}${visualContext}`,
      },
      ...history.reverse(),
    ];

    let response = await chat({ model: reasoningModel, messages, tools, stream: false });
    const proposals = [];
    const citations = [...visual.citations];
    const activities = [...visual.activities];

    for (let round = 0; round < 3 && response.message?.tool_calls?.length; round += 1) {
      messages.push(response.message);
      for (const call of response.message.tool_calls) {
        const name = call.function.name;
        activities.push({ name, status: 'started' });
        const result = await executeTool(name, call.function.arguments, caseId);
        messages.push({ role: 'tool', tool_name: name, content: result.content });
        citations.push(...result.citations);
        if (result.proposal) proposals.push(result.proposal);
        activities.push({ name, status: 'completed' });
      }
      response = await chat({ model: reasoningModel, messages, tools, stream: false });
    }

    const content = response.message?.content || 'No pude elaborar una respuesta con la información disponible.';
    const sourceList = uniqueCitations(citations);
    const metadata = { citations: sourceList, activities };
    const assistantId = id();
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        for (const activity of activities) {
          sendEvent(controller, encoder, { type: `tool.${activity.status}`, tool: activity.name });
        }
        for (const citation of sourceList) {
          sendEvent(controller, encoder, { type: 'citation', citation });
        }
        for (let offset = 0; offset < content.length; offset += 80) {
          sendEvent(controller, encoder, { type: 'message.delta', text: content.slice(offset, offset + 80) });
        }
        for (const proposal of proposals) {
          sendEvent(controller, encoder, { type: 'proposal.created', proposal });
        }
        await exec(
          'INSERT INTO messages(id,case_id,role,content,metadata,created_at) VALUES(?,?,?,?,?,?)',
          [assistantId, caseId, 'assistant', content, JSON.stringify(metadata), now()],
        );
        sendEvent(controller, encoder, { type: 'message.done', messageId: assistantId });
        controller.close();
      },
    });
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failure = describeOllamaFailure(error);
    console.error('[cases/chat] failed', { message, causeCode: failure.causeCode, statusCode: failure.statusCode });
    if (message === 'UNAUTHORIZED') return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    if (message === 'FORBIDDEN') return Response.json({ error: 'forbidden' }, { status: 403 });
    return Response.json({
      error: failure.code,
      message: failure.code === 'ollama_service_unavailable' ? failure.message : failure.message || message,
      retryable: failure.retryable,
    }, { status: failure.code === 'ollama_unauthorized' ? 502 : failure.code.startsWith('ollama_') ? 503 : 500 });
  }
}

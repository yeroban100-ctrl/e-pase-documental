-- Elimina datos huérfanos creados antes de que las rutas aplicaran borrado explícito.
DELETE FROM messages WHERE case_id NOT IN (SELECT id FROM cases);
DELETE FROM canvas_fields WHERE case_id NOT IN (SELECT id FROM cases);
DELETE FROM agent_proposals WHERE case_id NOT IN (SELECT id FROM cases);
DELETE FROM analysis_runs WHERE document_id NOT IN (SELECT id FROM documents);
DELETE FROM document_pages WHERE document_id NOT IN (SELECT id FROM documents);
DELETE FROM document_chunks WHERE document_id NOT IN (SELECT id FROM documents);

-- Un fragmento por página evita duplicados en reintentos.
DELETE FROM document_chunks
WHERE rowid NOT IN (
  SELECT MIN(rowid) FROM document_chunks GROUP BY document_id, page_number
);
CREATE UNIQUE INDEX IF NOT EXISTS document_chunks_document_page_uq
  ON document_chunks(document_id, page_number);

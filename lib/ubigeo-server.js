import fs from 'node:fs';
import path from 'node:path';

let catalog;

/**
 * Loads the bundled Peru UBIGEO catalog once per server process. Keeping this
 * server-only avoids duplicating the 1,892-row catalog in the client bundle.
 */
export function getPeruUbigeoCatalog() {
  if (catalog) return catalog;
  try {
    const filename = path.join(process.cwd(), 'public', 'data', 'peru-ubigeo.json');
    const parsed = JSON.parse(fs.readFileSync(filename, 'utf8'));
    catalog = Array.isArray(parsed) ? parsed : [];
  } catch {
    catalog = [];
  }
  return catalog;
}

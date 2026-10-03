import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function executableCandidates() {
  if (process.env.LIBREOFFICE_PATH) return [process.env.LIBREOFFICE_PATH];
  if (process.platform === 'win32') {
    return [
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
    ];
  }
  return ['soffice', 'libreoffice'];
}

async function convertWithLibreOffice(inputPath, outputDir) {
  const profilePath = path.join(outputDir, 'libreoffice-profile');
  const userInstallation = pathToFileURL(profilePath).href;
  for (const executable of executableCandidates()) {
    try {
      const result = await execFileAsync(executable, [
        `-env:UserInstallation=${userInstallation}`,
        '--headless', '--norestore', '--nodefault', '--nolockcheck', '--nofirststartwizard',
        '--convert-to', 'pdf:writer_pdf_Export', '--outdir', outputDir, inputPath,
      ], { timeout: 45000, windowsHide: true, maxBuffer: 1024 * 1024 });
      const outputPath = path.join(outputDir, `${path.basename(inputPath, path.extname(inputPath))}.pdf`);
      const buffer = await fs.readFile(outputPath);
      if (buffer.subarray(0, 5).toString() === '%PDF-') return { buffer, converter: 'libreoffice' };
      if (result?.stdout) continue;
    } catch {
      // Try the next converter (or the Windows Word adapter below).
    }
  }
  return null;
}

async function convertWithWord(inputPath, outputPath) {
  if (process.platform !== 'win32' || process.env.PASE_DISABLE_WORD_CONVERTER === '1') return null;
  const script = [
    'param([string]$InputPath, [string]$OutputPath)',
    "$ErrorActionPreference = 'Stop'",
    '$word = $null; $doc = $null',
    'try {',
    '  $word = New-Object -ComObject Word.Application',
    '  $word.Visible = $false',
    '  $word.DisplayAlerts = 0',
    '  $doc = $word.Documents.Open($InputPath)',
    // 17 = wdExportFormatPDF, 0 = print/export all document content.
    '  $doc.ExportAsFixedFormat($OutputPath, 17)',
    '} finally {',
    '  if ($doc) { $doc.Close($false) }',
    '  if ($word) { $word.Quit() }',
    '}',
  ].join('; ');
  const scriptPath = path.join(path.dirname(inputPath), 'convert-to-pdf.ps1');
  try {
    await fs.writeFile(scriptPath, script, 'utf8');
    await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
      inputPath, outputPath,
    ], { timeout: 45000, windowsHide: true, maxBuffer: 1024 * 1024 });
    const buffer = await fs.readFile(outputPath);
    if (buffer.subarray(0, 5).toString() === '%PDF-') return { buffer, converter: 'word' };
  } catch {
    // Word may be unavailable on a server or blocked by the host policy.
  }
  return null;
}

/**
 * Converts a populated official DOCX to a real PDF. The adapter prefers
 * LibreOffice (Linux/Vercel self-hosted) and uses Microsoft Word locally on
 * Windows. A null result means that no real Office converter was available;
 * callers must surface that condition instead of fabricating a text-only PDF.
 */
export async function convertDocxToPdf(document) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pase-pdf-'));
  const inputPath = path.join(tempDir, document.filename);
  const outputPath = path.join(tempDir, `${path.basename(document.filename, '.docx')}.pdf`);
  try {
    await fs.writeFile(inputPath, document.buffer);
    const libreOffice = await convertWithLibreOffice(inputPath, tempDir);
    if (libreOffice) return libreOffice;
    const word = await convertWithWord(inputPath, outputPath);
    if (word) return word;
    return null;
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

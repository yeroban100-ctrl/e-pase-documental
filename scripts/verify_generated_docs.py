"""Quick structural check for legal-document DOCX output.

This tool is deliberately dependency-free so it can validate bookmark replacements
in a generated DOCX/ZIP without needing Microsoft Word.
"""

from __future__ import annotations

import json
import re
import sys
import zipfile
from pathlib import Path


def document_text(docx_path: Path) -> str:
    """Return text from document and header/footer XML parts."""
    with zipfile.ZipFile(docx_path) as archive:
        parts = [
            part
            for part in archive.namelist()
            if part.startswith("word/") and part.endswith(".xml")
        ]
        xml = "".join(archive.read(part).decode("utf-8") for part in parts)
    return re.sub(r"<[^>]+>", " ", xml)


def main() -> int:
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else ".local/legal-docs-output")
    if not folder.is_dir():
        raise SystemExit(f"No existe el directorio de salida: {folder}")

    checks = []
    for document in sorted(folder.glob("*.docx")):
        text = document_text(document)
        placeholders = sorted(set(re.findall(r"\[([^\]]+)\]", text)))
        checks.append(
            {
                "file": document.name,
                "bytes": document.stat().st_size,
                "unreplaced_placeholders": placeholders,
                "contains": {
                    "resol": "083" in text,
                    "ifi": "025" in text,
                    "name": "ESCALANTE PUNIL ROBERTO EMERSSON" in text,
                    "dni": "43166028" in text,
                    "infraction": "M-02" in text,
                    "fine": "S/2,750.00" in text,
                },
            }
        )

    print(json.dumps(checks, ensure_ascii=False, indent=2))
    if not checks:
        raise SystemExit("No se encontraron archivos DOCX para verificar")
    if any(check["unreplaced_placeholders"] for check in checks):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

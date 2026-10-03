from __future__ import annotations

import hashlib
import json
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parents[1]
WORKBOOK = ROOT / "MACRO PASE - PAPELETAS.xlsm"
TEMPLATES = [
    ROOT / "PLANTILLA CÉDULA DE NOTIFICACIÓN.docx",
    ROOT / "PLANTILLA INFORME FINAL DE INSTRUCCIÓN.docx",
    ROOT / "PLANTILLA RESOLUCIÓN DE PRESCRIPCIÓN.docx",
]
W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
NS = {"w": W_NS}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def cell_payload(cell, cached_cell=None):
    return {
        "coordinate": cell.coordinate,
        "value": cell.value,
        "cached": cached_cell.value if cached_cell else None,
        "data_type": cell.data_type,
        "number_format": cell.number_format,
    }


def inspect_workbook():
    workbook = load_workbook(WORKBOOK, data_only=False, keep_vba=True)
    cached = load_workbook(WORKBOOK, data_only=True, keep_vba=True)
    result = {
        "path": str(WORKBOOK),
        "sha256": sha256(WORKBOOK),
        "defined_names": [
            {"name": item.name, "attr_text": item.attr_text}
            for item in workbook.defined_names.values()
        ],
        "sheets": [],
    }
    for sheet in workbook.worksheets:
        cached_sheet = cached[sheet.title]
        sheet_info = {
            "title": sheet.title,
            "dimensions": sheet.calculate_dimension(),
            "tables": [],
            "cells": [],
        }
        for table in sheet.tables.values():
            headers = [column.name for column in table.tableColumns]
            sheet_info["tables"].append(
                {"name": table.name, "ref": table.ref, "headers": headers}
            )
        for row in sheet.iter_rows():
            for cell in row:
                if cell.value is None:
                    continue
                sheet_info["cells"].append(
                    cell_payload(cell, cached_sheet[cell.coordinate])
                )
        result["sheets"].append(sheet_info)
    return result


def bookmark_inventory(root: ET.Element):
    bookmarks = []
    for paragraph_index, paragraph in enumerate(root.findall(".//w:p", NS), start=1):
        paragraph_text = "".join(
            node.text or "" for node in paragraph.findall(".//w:t", NS)
        )
        for bookmark in paragraph.findall(".//w:bookmarkStart", NS):
            name = bookmark.attrib.get(f"{{{W_NS}}}name")
            if not name or name.startswith("_"):
                continue
            bookmarks.append(
                {
                    "name": name,
                    "paragraph_index": paragraph_index,
                    "context": paragraph_text,
                }
            )
    return bookmarks


def inspect_template(path: Path):
    with zipfile.ZipFile(path) as archive:
        word_parts = sorted(
            name
            for name in archive.namelist()
            if name.startswith("word/") and name.endswith(".xml")
        )
        bookmarks = []
        visible_parts = []
        for part in word_parts:
            try:
                root = ET.fromstring(archive.read(part))
            except ET.ParseError:
                continue
            part_bookmarks = bookmark_inventory(root)
            for item in part_bookmarks:
                item["part"] = part
            bookmarks.extend(part_bookmarks)
            paragraphs = []
            for paragraph in root.findall(".//w:p", NS):
                text = "".join(
                    node.text or "" for node in paragraph.findall(".//w:t", NS)
                ).strip()
                if text:
                    paragraphs.append(text)
            if paragraphs:
                visible_parts.append({"part": part, "paragraphs": paragraphs})
        document_root = ET.fromstring(archive.read("word/document.xml"))
        sections = document_root.findall(".//w:sectPr", NS)
        return {
            "path": str(path),
            "sha256": sha256(path),
            "package_parts": len(archive.namelist()),
            "word_xml_parts": word_parts,
            "section_count": len(sections),
            "bookmarks": bookmarks,
            "visible_parts": visible_parts,
        }


def main():
    payload = {
        "workbook": inspect_workbook(),
        "templates": [inspect_template(path) for path in TEMPLATES],
    }
    json.dump(payload, sys.stdout, ensure_ascii=False, indent=2, default=str)


if __name__ == "__main__":
    main()

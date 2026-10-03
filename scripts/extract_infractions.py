from __future__ import annotations

import json
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.utils.cell import range_boundaries


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "MACRO PASE - PAPELETAS.xlsm"
OUTPUT = ROOT / "lib" / "infracciones.json"


def clean(value):
    if value is None:
        return ""
    return str(value).strip()


def main():
    workbook = load_workbook(SOURCE, data_only=True, read_only=False)
    sheet = workbook["ANEXO 1"]
    table = sheet.tables["Tabla2"]
    min_col, min_row, max_col, max_row = range_boundaries(table.ref)
    records = []

    for row in sheet.iter_rows(
        min_row=min_row + 1,
        max_row=max_row,
        min_col=min_col,
        max_col=max_col,
        values_only=True,
    ):
        code = clean(row[0])
        if not code:
            continue
        records.append(
            {
                "code": code,
                "description": clean(row[1]),
                "classification": clean(row[2]),
                "fineText": clean(row[3]),
                "fineAmount": clean(row[4]),
                "sanction": clean(row[5]),
                "points": clean(row[6]),
                "preventiveMeasure": clean(row[7]),
                "jointLiability": clean(row[8]),
                "pointsClause": clean(row[9]),
                "measureClause": clean(row[10]),
            }
        )

    OUTPUT.write_text(
        json.dumps(records, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"{len(records)} infracciones exportadas a {OUTPUT}")


if __name__ == "__main__":
    main()

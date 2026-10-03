from pathlib import Path

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "output" / "diagnostico-plataforma-pase.docx"

BLUE = "173F5F"
BLUE_DARK = "102B43"
PALE_BLUE = "EAF2F7"
PALE_GRAY = "F5F7F8"
GRAY = "5B6870"
BLACK = "000000"
RED = "A53C46"
AMBER = "9A6500"
GREEN = "0B7659"


def set_cell_shading(cell, fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn("w:shd"))
    if shd is None:
        shd = OxmlElement("w:shd")
        tc_pr.append(shd)
    shd.set(qn("w:fill"), fill)


def set_cell_borders(cell, color="D9D9D9", size="6"):
    tc_pr = cell._tc.get_or_add_tcPr()
    borders = tc_pr.first_child_found_in("w:tcBorders")
    if borders is None:
        borders = OxmlElement("w:tcBorders")
        tc_pr.append(borders)
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        tag = f"w:{edge}"
        element = borders.find(qn(tag))
        if element is None:
            element = OxmlElement(tag)
            borders.append(element)
        element.set(qn("w:val"), "single")
        element.set(qn("w:sz"), size)
        element.set(qn("w:space"), "0")
        element.set(qn("w:color"), color)


def set_cell_margins(cell, top=100, start=120, bottom=100, end=120):
    tc = cell._tc
    tc_pr = tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for margin, value in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tc_mar.find(qn(f"w:{margin}"))
        if node is None:
            node = OxmlElement(f"w:{margin}")
            tc_mar.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def set_repeat_table_header(row):
    tr_pr = row._tr.get_or_add_trPr()
    tbl_header = OxmlElement("w:tblHeader")
    tbl_header.set(qn("w:val"), "true")
    tr_pr.append(tbl_header)


def set_font(run, size=10.5, bold=False, color=BLACK, name="Aptos"):
    run.font.name = name
    run._element.get_or_add_rPr().rFonts.set(qn("w:ascii"), name)
    run._element.get_or_add_rPr().rFonts.set(qn("w:hAnsi"), name)
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = RGBColor.from_string(color)


def style_paragraph(paragraph, before=0, after=6, line=1.12, alignment=None):
    fmt = paragraph.paragraph_format
    fmt.space_before = Pt(before)
    fmt.space_after = Pt(after)
    fmt.line_spacing = line
    if alignment is not None:
        paragraph.alignment = alignment


def add_run(paragraph, text, **kwargs):
    run = paragraph.add_run(text)
    set_font(run, **kwargs)
    return run


def add_body(doc, text, after=6):
    p = doc.add_paragraph(style="Normal")
    style_paragraph(p, after=after)
    add_run(p, text, size=10.5, color="26343D")
    return p


def add_bullet(doc, text, level=0):
    p = doc.add_paragraph(style="List Bullet")
    p.paragraph_format.left_indent = Inches(0.22 + level * 0.22)
    p.paragraph_format.first_line_indent = Inches(-0.14)
    style_paragraph(p, after=3, line=1.08)
    add_run(p, text, size=10.2, color="26343D")
    return p


def add_number(doc, text):
    p = doc.add_paragraph(style="List Number")
    p.paragraph_format.left_indent = Inches(0.25)
    style_paragraph(p, after=3, line=1.08)
    add_run(p, text, size=10.2, color="26343D")
    return p


def add_heading(doc, text, level=1):
    p = doc.add_paragraph(style=f"Heading {level}")
    p.paragraph_format.keep_with_next = True
    style_paragraph(p, before=10 if level == 1 else 7, after=5, line=1.05)
    add_run(p, text, size=15 if level == 1 else 11.5, bold=True, color=BLACK)
    return p


def add_status_table(doc, rows):
    table = doc.add_table(rows=1, cols=3)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    widths = [Inches(1.48), Inches(2.62), Inches(2.9)]
    headers = ["Área", "Funcionalidad actual", "Valor operativo"]
    for index, cell in enumerate(table.rows[0].cells):
        cell.width = widths[index]
        set_cell_shading(cell, BLUE)
        set_cell_borders(cell)
        set_cell_margins(cell)
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        p = cell.paragraphs[0]
        style_paragraph(p, after=0)
        add_run(p, headers[index], size=9.5, bold=True, color="FFFFFF")
    set_repeat_table_header(table.rows[0])
    for row_index, row in enumerate(rows):
        cells = table.add_row().cells
        for index, value in enumerate(row):
            cells[index].width = widths[index]
            set_cell_borders(cells[index])
            set_cell_margins(cells[index])
            set_cell_shading(cells[index], "FFFFFF" if row_index % 2 == 0 else PALE_GRAY)
            cells[index].vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            p = cells[index].paragraphs[0]
            style_paragraph(p, after=0, line=1.05)
            add_run(p, value, size=9.2, bold=index == 0, color=BLUE_DARK if index == 0 else "26343D")
    doc.add_paragraph().paragraph_format.space_after = Pt(1)
    return table


def add_priority_table(doc, rows):
    table = doc.add_table(rows=1, cols=3)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    widths = [Inches(1.25), Inches(2.75), Inches(3.0)]
    headers = ["Prioridad", "Recomendación", "Motivo"]
    for index, cell in enumerate(table.rows[0].cells):
        cell.width = widths[index]
        set_cell_shading(cell, BLUE_DARK)
        set_cell_borders(cell)
        set_cell_margins(cell)
        p = cell.paragraphs[0]
        style_paragraph(p, after=0)
        add_run(p, headers[index], size=9.5, bold=True, color="FFFFFF")
    set_repeat_table_header(table.rows[0])
    fills = {"Crítica": "FBE9EA", "Alta": "FFF4D9", "Media": PALE_BLUE}
    colors = {"Crítica": RED, "Alta": AMBER, "Media": BLUE}
    for row_index, row in enumerate(rows):
        cells = table.add_row().cells
        for index, value in enumerate(row):
            cells[index].width = widths[index]
            set_cell_borders(cells[index])
            set_cell_margins(cells[index])
            set_cell_shading(cells[index], "FFFFFF" if row_index % 2 == 0 else PALE_GRAY)
            p = cells[index].paragraphs[0]
            style_paragraph(p, after=0, line=1.05)
            add_run(p, value, size=9.1, bold=index == 0, color=colors.get(value, "26343D") if index == 0 else "26343D")
    doc.add_paragraph().paragraph_format.space_after = Pt(1)
    return table


def add_footer(section):
    footer = section.footer
    p = footer.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    style_paragraph(p, after=0)
    add_run(p, "PASE Documental · Diagnóstico funcional y técnico · 18 de septiembre de 2026", size=8, color=GRAY)


def build_document():
    doc = Document()
    section = doc.sections[0]
    section.top_margin = Inches(0.65)
    section.bottom_margin = Inches(0.62)
    section.left_margin = Inches(0.72)
    section.right_margin = Inches(0.72)
    add_footer(section)

    styles = doc.styles
    normal = styles["Normal"]
    normal.font.name = "Aptos"
    normal._element.rPr.rFonts.set(qn("w:ascii"), "Aptos")
    normal._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos")
    normal.font.size = Pt(10.5)
    normal.font.color.rgb = RGBColor.from_string("26343D")
    for name in ("Title", "Heading 1", "Heading 2"):
        styles[name].font.name = "Aptos Display"
        styles[name]._element.rPr.rFonts.set(qn("w:ascii"), "Aptos Display")
        styles[name]._element.rPr.rFonts.set(qn("w:hAnsi"), "Aptos Display")
        styles[name].font.color.rgb = RGBColor.from_string(BLACK)

    title = doc.add_paragraph(style="Title")
    title.alignment = WD_ALIGN_PARAGRAPH.LEFT
    style_paragraph(title, before=0, after=4, line=1.0)
    add_run(title, "Diagnóstico funcional y técnico de la plataforma PASE Documental", size=23, bold=True, color=BLACK)

    subtitle = doc.add_paragraph()
    style_paragraph(subtitle, after=14, line=1.05)
    add_run(subtitle, "Situación actual, riesgos y recomendaciones priorizadas", size=12, color=BLUE)

    add_body(doc, "Este documento presenta una evaluación de la plataforma PASE Documental de la Municipalidad Provincial de Chincheros, considerando sus funcionalidades actuales y el objetivo operativo de transformar papeletas de infracción de tránsito en expedientes revisables y documentos administrativos oficiales. El diagnóstico no incluye implementación de cambios.", after=8)
    add_body(doc, "Conclusión ejecutiva: la plataforma ya cubre el flujo principal de registro, análisis asistido por IA, revisión humana, conversación sobre el expediente y generación documental. Las mejoras más importantes deben concentrarse en la precisión de lectura de fechas e infracciones, seguridad de archivos, trazabilidad administrativa y procesamiento resiliente.", after=10)

    add_heading(doc, "1. Alcance y objetivo operativo", 1)
    add_body(doc, "El sistema está orientado a centralizar el trámite de papeletas de tránsito: cada expediente agrupa documentos, campos PASE, propuestas de extracción, mensajes del chat y documentos generados. El usuario debe poder pasar de una imagen o PDF a una ficha validada y, finalmente, a documentos Word y PDF basados en las plantillas institucionales.")

    add_heading(doc, "2. Funcionalidades actuales", 1)
    add_status_table(doc, [
        ("Expedientes", "Creación, renombrado, duplicación, eliminación, selección múltiple y acciones masivas.", "Organiza el trabajo por trámite y permite operar grupos de expedientes."),
        ("Carga documental", "Carga de imágenes y PDF, carga múltiple, arrastre desde el explorador y almacenamiento local o Blob privado.", "Reduce el trabajo manual de incorporación y soporta distintos escenarios de despliegue."),
        ("Análisis IA", "Procesamiento por páginas con agente visual y modelo de texto; reintento y continuidad del análisis.", "Convierte la papeleta en texto y propuestas de campos estructurados."),
        ("Ficha PASE", "Doce campos con edición manual, validación, estados visuales, fuentes y catálogo UBIGEO del Perú.", "Permite verificar y corregir los datos antes de emitir documentos."),
        ("Propuestas", "Aceptación o rechazo individual de propuestas, acciones al inicio y final, y retorno automático a Datos.", "Mantiene el control humano sobre la información extraída."),
        ("Chat", "Consulta del expediente mediante recuperación de fragmentos, agente visual y respuestas en streaming SSE.", "Facilita preguntas sobre la papeleta sin abandonar el expediente."),
        ("Documentos", "Generación individual o conjunta de Resolución Final, Informe Final de Ins. y Cédula de notificación.", "Acelera la preparación de documentos administrativos repetitivos."),
        ("Estados", "Activo, En proceso y Completado, con bloqueo cuando faltan campos válidos.", "Representa el avance del trámite y evita cierres incompletos."),
        ("Interfaz", "Diseño responsive de tres paneles, modo oscuro, configuración de contraseña y sonidos de notificación.", "Adapta la operación a distintas pantallas y condiciones de trabajo."),
    ])

    add_heading(doc, "3. Fortalezas identificadas", 1)
    for item in [
        "Existe revisión humana antes de aplicar cambios sugeridos por la IA.",
        "La edición de campos utiliza control de versión para detectar conflictos de concurrencia.",
        "La infracción se normaliza y valida en el formato L-00, M-00 o G-00.",
        "El catálogo nacional de UBIGEO permite sugerencias y derivación jerárquica de provincia y departamento.",
        "El análisis puede continuar por páginas y permite reintentar documentos fallidos.",
        "Se conservan fuentes y páginas de origen para la trazabilidad de los datos.",
        "La finalización del expediente exige completar correctamente los doce campos.",
        "La generación usa las plantillas DOCX oficiales suministradas por la institución.",
        "La interfaz incluye confirmaciones para acciones destructivas y operaciones masivas.",
    ]:
        add_bullet(doc, item)

    add_heading(doc, "4. Riesgos y brechas principales", 1)
    add_heading(doc, "4.1 Precisión de reconocimiento visual", 2)
    add_body(doc, "El mayor riesgo funcional está en la lectura de FECHA.INFR e INFRACCIÓN. El análisis usa recortes porcentuales fijos para la fecha, de modo que una fotografía inclinada, desplazada o con otra escala puede llevar al modelo a leer una casilla distinta. Además, algunos prompts contienen ejemplos concretos como G-28; aunque se presentan como formato, pueden sesgar una respuesta ambigua.")
    add_body(doc, "La verificación visual tampoco se ejecuta con la misma intensidad en todos los casos: si un PDF tiene suficiente texto extraído, puede pasar por una ruta textual sin una comprobación visual completa. El resultado es un campo con formato válido, pero potencialmente incorrecto.")

    add_heading(doc, "4.2 Chat y consumo de IA", 2)
    add_body(doc, "Cada pregunta puede volver a enviar hasta cuatro imágenes al modelo visual. Esto aumenta latencia y consumo, y repite análisis ya realizados. El chat depende de Ollama Cloud y, ante una falla de red, no existe una cola persistente que retome automáticamente la operación.")

    add_heading(doc, "4.3 Generación y vista previa PDF", 2)
    add_body(doc, "La plataforma intenta convertir el DOCX oficial con LibreOffice o Microsoft Word. Cuando ningún conversor está disponible, usa un PDF textual de respaldo. Ese respaldo puede no conservar la composición institucional, tablas, saltos de página, tipografías e imágenes de la plantilla, por lo que la equivalencia visual no está garantizada en todos los entornos.")

    add_heading(doc, "4.4 Seguridad y control de acceso", 2)
    for item in [
        "La ruta de documentos acepta una URL enviada por el cliente; debe validarse que pertenezca al almacenamiento autorizado para evitar destinos externos no confiables.",
        "La autenticación actual es de usuario único y no tiene roles, permisos ni separación por municipalidad.",
        "El sistema depende de secretos de entorno; una configuración débil o ausente no debería permitirse en producción.",
        "No hay análisis antivirus, validación por firma real del archivo ni controles específicos de información personal sensible.",
        "Varias rutas registran errores técnicos y conviene sustituirlos por códigos controlados y trazables.",
    ]:
        add_bullet(doc, item)

    add_heading(doc, "4.5 Persistencia, auditoría y operaciones", 2)
    add_body(doc, "El modo local puede guardar archivos como Base64 dentro de SQLite, lo que incrementa rápidamente el tamaño de la base de datos. No existe todavía una bitácora completa que registre quién modificó campos, aceptó propuestas, completó expedientes o generó documentos. Las cargas masivas son secuenciales y no ofrecen una cola individual con pausa, cancelación y reanudación.")

    add_heading(doc, "4.6 Experiencia de usuario y accesibilidad", 2)
    add_body(doc, "La composición actual es funcional y responsive, pero el panel concentra muchas acciones y estados. El botón de notificaciones aún no representa un centro funcional, las preferencias de sonido no están expuestas al usuario y los avisos de procesamiento pueden mejorar con progreso por archivo. También conviene verificar sistemáticamente contraste, navegación con teclado, foco visible y lectura por tecnologías de asistencia.")

    add_heading(doc, "5. Recomendaciones priorizadas", 1)
    add_priority_table(doc, [
        ("Crítica", "Fortalecer la extracción visual de fecha e infracción con detección adaptable, recortes por campo y dos lecturas independientes.", "Son los datos que han presentado errores humanos y afectan directamente la validez del trámite."),
        ("Crítica", "Eliminar ejemplos sesgantes de los prompts y exigir revisión cuando las lecturas no coincidan.", "Reduce alucinaciones y evita aceptar automáticamente datos dudosos."),
        ("Crítica", "Validar en servidor URLs, MIME real, tamaño, origen y autorización de cada archivo.", "Protege documentos institucionales y reduce riesgos de acceso o almacenamiento no autorizado."),
        ("Crítica", "Hacer obligatoria la conversión con motor Office compatible o informar que la vista previa no está disponible.", "Evita presentar un PDF textual como representación oficial."),
        ("Alta", "Crear una cola de análisis con progreso por documento, cancelación, reintento y reanudación.", "Mejora el comportamiento en lotes y ante fallas de red o reinicios."),
        ("Alta", "Agregar bitácora inmutable de cambios, propuestas, estados y documentos emitidos.", "Aporta trazabilidad institucional y facilita auditorías."),
        ("Alta", "Cachear evidencia visual y reutilizarla en el chat en lugar de analizar imágenes en cada pregunta.", "Reduce tiempo de respuesta y consumo de IA."),
        ("Alta", "Aplicar validaciones cruzadas de fecha, DNI, placa, UBIGEO, infracción y catálogo ANEXO 1.", "Detecta inconsistencias antes de generar documentos."),
        ("Media", "Añadir filtros, paginación, historial ampliado y búsqueda por campos del expediente.", "Mantiene la usabilidad cuando el registro crezca."),
        ("Media", "Persistir preferencias de usuario, notificaciones, volumen y accesibilidad.", "Convierte las preferencias actuales en configuración operativa real."),
        ("Media", "Incorporar copias de seguridad, restauración y políticas de retención.", "Reduce el riesgo de pérdida de información local o institucional."),
    ])

    add_heading(doc, "6. Hoja de ruta sugerida", 1)
    for item in [
        "Fase 1 - Confiabilidad: corregir sesgos de prompts, robustecer fecha e infracción, reforzar validaciones y bloquear configuraciones inseguras.",
        "Fase 2 - Trazabilidad: implementar auditoría, control de versiones de plantillas y registro de decisiones humanas.",
        "Fase 3 - Escalabilidad: introducir cola de procesamiento, progreso por archivo, cache de evidencia y controles de almacenamiento.",
        "Fase 4 - Calidad documental: hacer determinista la conversión de DOCX oficial a PDF y validar el resultado antes de mostrarlo.",
        "Fase 5 - Administración: roles, permisos, búsqueda avanzada, respaldos, reportes y preparación para operación multiusuario.",
    ]:
        add_number(doc, item)

    add_heading(doc, "7. Verificación del estado actual", 1)
    add_body(doc, "Las pruebas unitarias disponibles cubren normalización de fechas, infracciones, placas, nombres, relaciones geográficas, PDF y streaming SSE. En la revisión actual se ejecutaron directamente con Node.js y finalizaron 10 de 10 pruebas correctamente. Se recomienda ampliar la cobertura con pruebas de rutas API, análisis real de imágenes, conversión DOCX a PDF con los motores instalados y pruebas de extremo a extremo en navegador.")

    add_heading(doc, "8. Conclusión", 1)
    add_body(doc, "PASE Documental cuenta con una base funcional sólida para el trámite asistido de papeletas de tránsito. La siguiente etapa no debería centrarse únicamente en agregar más controles visuales, sino en asegurar que cada dato extraído sea verificable, que cada documento conserve el formato oficial y que todas las decisiones queden auditadas. Con esas garantías, la plataforma puede evolucionar de un asistente local funcional a una herramienta institucional confiable y escalable.", after=4)

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUTPUT)
    print(OUTPUT)


if __name__ == "__main__":
    build_document()

"""PDF research report generator using ReportLab."""

import io
from typing import Any, Dict, List

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def build_pdf_report_bytes(task: Dict[str, Any], documents: List[Dict[str, Any]]) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=40, rightMargin=40, topMargin=40, bottomMargin=40)
    styles = getSampleStyleSheet()
    story = []

    story.append(Paragraph("Agentic Document Research Report", styles["Title"]))
    story.append(Paragraph(f"Task ID: {task.get('task_id', '')}", styles["Normal"]))
    story.append(Spacer(1, 14))

    story.append(Paragraph("1. Research Question", styles["Heading2"]))
    story.append(Paragraph(task.get("query", ""), styles["Normal"]))
    story.append(Spacer(1, 10))

    story.append(Paragraph("2. Uploaded Documents", styles["Heading2"]))
    if documents:
        rows = [["Document", "Format", "Pages", "Chunks"]] + [
            [d["document_name"], d["file_type"].upper(), str(d["total_pages"]), str(d["chunk_count"])]
            for d in documents
        ]
        t = Table(rows, repeatRows=1)
        t.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1E3A8A")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                ]
            )
        )
        story.append(t)
    story.append(Spacer(1, 12))

    report = task.get("report") or {}
    story.append(Paragraph("3. Executive Summary", styles["Heading2"]))
    story.append(Paragraph(report.get("executive_summary", "N/A"), styles["Normal"]))
    story.append(Spacer(1, 10))

    story.append(Paragraph("4. Detailed Analysis", styles["Heading2"]))
    story.append(Paragraph(report.get("answer_markdown", "").replace("\n", "<br/>"), styles["Normal"]))
    story.append(Spacer(1, 10))

    if report.get("missing_information"):
        story.append(Paragraph("5. Limitations & Missing Information", styles["Heading2"]))
        for gap in report["missing_information"]:
            story.append(Paragraph(f"- {gap}", styles["Normal"]))
        story.append(Spacer(1, 10))

    story.append(Paragraph("6. Final Conclusion", styles["Heading2"]))
    story.append(Paragraph(report.get("conclusion", ""), styles["Normal"]))

    doc.build(story)
    return buf.getvalue()

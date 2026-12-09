import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { AgentTaskState } from "../agent/state.ts";
import type { DocumentRecord } from "../rag/vectorStore.ts";

export function generateResearchPdfBuffer(
  task: AgentTaskState,
  documents: DocumentRecord[]
): Buffer {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 44;
  const maxTextWidth = pageWidth - margin * 2;
  let y = 50;

  const ensureSpace = (needed = 40) => {
    const pageHeight = doc.internal.pageSize.getHeight();
    if (y + needed > pageHeight - 50) {
      doc.addPage();
      y = 50;
    }
  };

  const addSectionHeading = (title: string) => {
    ensureSpace(44);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(title, margin, y);
    y += 6;
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, y, pageWidth - margin, y);
    y += 16;
  };

  const addParagraph = (text: string, fontSize = 10, color: [number, number, number] = [30, 41, 59]) => {
    if (!text) return;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(fontSize);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(text, maxTextWidth) as string[];
    for (const line of lines) {
      ensureSpace(18);
      doc.text(line, margin, y);
      y += fontSize * 1.42;
    }
    y += 6;
  };

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 86, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(255, 255, 255);
  doc.text("Agentic Document Research Report", margin, 38);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Task ID: ${task.taskId}  |  Generated: ${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC`,
    margin,
    58
  );
  if (task.taskAnalysis?.category) {
    doc.text(
      `Classification: ${task.taskAnalysis.category.toUpperCase()}  |  Iterations: ${task.iteration}  |  Duration: ${((task.totalDurationMs ?? 0) / 1000).toFixed(2)}s`,
      margin,
      72
    );
  }
  y = 112;

  // 1. Research Question
  addSectionHeading("1. Research Question");
  addParagraph(task.query, 11, [15, 23, 42]);

  // 2. Uploaded Document Corpus
  addSectionHeading("2. Analyzed Document Corpus");
  if (documents.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [["Document Name", "Format", "Pages", "Indexed Chunks"]],
      body: documents.map((d) => [
        d.documentName,
        d.fileType.toUpperCase(),
        String(d.totalPages),
        String(d.chunkCount),
      ]),
      styles: { fontSize: 9, cellPadding: 5, textColor: [30, 41, 59] },
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 18;
  } else {
    addParagraph("No documents recorded.");
  }

  // 3. Execution Summary
  addSectionHeading("3. Agent Execution Summary");
  addParagraph(
    task.report?.executiveSummary ||
      task.taskAnalysis?.reasoning ||
      "Execution completed through multi-stage retrieval, analysis, verification, and synthesis."
  );

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [["Workflow Stage", "Status", "Duration", "Operation Summary"]],
    body: task.stages.map((s) => [
      s.label,
      s.status.toUpperCase(),
      s.durationMs !== undefined ? `${s.durationMs} ms` : "-",
      s.description,
    ]),
    styles: { fontSize: 8.5, cellPadding: 4.5, textColor: [30, 41, 59] },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: 110 }, 1: { cellWidth: 65 }, 2: { cellWidth: 58 } },
  });
  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 18;

  // 4. Key Findings
  addSectionHeading("4. Key Findings");
  if (task.report?.keyFindings?.length) {
    for (const [idx, f] of task.report.keyFindings.entries()) {
      const cites = f.citations.map((c) => `${c.documentName}, p. ${c.pageNumber}`).join("; ");
      addParagraph(
        `${idx + 1}. [${f.evidenceType.replace("_", " ").toUpperCase()}] ${f.finding}${
          cites ? ` (Sources: ${cites})` : ""
        }`
      );
    }
  } else {
    addParagraph("No structured key findings returned.");
  }

  // 5. Detailed Analysis
  addSectionHeading("5. Detailed Analysis");
  const cleanMarkdown = (task.report?.answerMarkdown ?? "")
    .replace(/#{1,6}\s*/g, "")
    .replace(/\*\*/g, "");
  addParagraph(cleanMarkdown || "No detailed narrative available.");

  // 6. Document Comparison Matrix
  if (task.report?.comparisons?.length) {
    addSectionHeading("6. Document Comparison Matrix");
    const docNames = Array.from(
      new Set(
        task.report.comparisons.flatMap((c) =>
          c.valuesByDocument.map((v) => v.documentName)
        )
      )
    );
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [["Dimension", ...docNames]],
      body: task.report.comparisons.map((row) => [
        row.dimension,
        ...docNames.map((name) => {
          const entry = row.valuesByDocument.find((v) => v.documentName === name);
          if (!entry) return "N/A";
          return entry.pageNumber ? `${entry.value} (p. ${entry.pageNumber})` : entry.value;
        }),
      ]),
      styles: { fontSize: 8.5, cellPadding: 5, textColor: [30, 41, 59] },
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: "bold" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 18;
  }

  // 7. Calculations
  if (task.report?.calculations?.length) {
    addSectionHeading("7. Verified Calculations");
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [["Metric", "Formula", "Result", "Explanation"]],
      body: task.report.calculations.map((c) => [
        c.metric,
        c.formula,
        c.result,
        c.explanation,
      ]),
      styles: { fontSize: 8.5, cellPadding: 4.5, textColor: [30, 41, 59] },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: "bold" },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 18;
  }

  // 8. Contradictions
  if (task.report?.contradictions?.length) {
    addSectionHeading("8. Identified Contradictions");
    for (const [idx, con] of task.report.contradictions.entries()) {
      const cites = con.sources.map((s) => `${s.documentName}, p. ${s.pageNumber}`).join("; ");
      addParagraph(`${idx + 1}. ${con.topic}: ${con.details} (Sources: ${cites})`);
    }
  }

  // 9. Source Citations
  addSectionHeading("9. Source Citations");
  if (task.report?.citations?.length) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [["Document", "Page", "Relevance", "Excerpt"]],
      body: task.report.citations.map((c) => [
        c.documentName,
        `p. ${c.pageNumber}`,
        c.relevanceScore.toFixed(3),
        c.excerpt.replace(/\s+/g, " "),
      ]),
      styles: { fontSize: 8, cellPadding: 4, textColor: [30, 41, 59] },
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: "bold" },
      columnStyles: { 0: { cellWidth: 120 }, 1: { cellWidth: 40 }, 2: { cellWidth: 52 } },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 18;
  } else {
    addParagraph("No citations recorded.");
  }

  // 10. Limitations & Missing Information
  addSectionHeading("10. Limitations & Missing Information");
  if (task.report?.missingInformation?.length) {
    for (const gap of task.report.missingInformation) {
      addParagraph(`- ${gap}`);
    }
  }
  addParagraph(task.report?.limitations || "Findings are bounded strictly to uploaded document pages.");

  // 11. Final Conclusion
  addSectionHeading("11. Final Conclusion");
  addParagraph(task.report?.conclusion || "Research workflow completed.");

  // Page numbers footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Page ${p} of ${totalPages}  ·  Agentic Document Research Assistant`,
      margin,
      doc.internal.pageSize.getHeight() - 24
    );
  }

  const arrayBuffer = doc.output("arraybuffer");
  return Buffer.from(arrayBuffer);
}

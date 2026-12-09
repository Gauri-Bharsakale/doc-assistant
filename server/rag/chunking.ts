import crypto from "crypto";
import type { ParsedDocument } from "./ingestion.ts";

export interface DocumentChunk {
  chunkId: string;
  documentId: string;
  documentName: string;
  fileType: "pdf" | "txt" | "docx";
  pageNumber: number;
  chunkIndex: number;
  text: string;
  charCount: number;
  contentHash: string;
}

export function chunkDocument(
  doc: ParsedDocument,
  documentId: string,
  chunkSize = 900,
  chunkOverlap = 150
): DocumentChunk[] {
  const safeSize = Math.max(250, Math.min(3000, chunkSize));
  const safeOverlap = Math.max(0, Math.min(Math.floor(safeSize / 2), chunkOverlap));
  const chunks: DocumentChunk[] = [];
  let globalIndex = 0;

  for (const page of doc.pages) {
    const text = page.text.trim();
    if (!text) continue;

    if (text.length <= safeSize) {
      chunks.push({
        chunkId: crypto
          .createHash("sha1")
          .update(`${documentId}:${page.pageNumber}:${globalIndex}`)
          .digest("hex")
          .slice(0, 16),
        documentId,
        documentName: doc.documentName,
        fileType: doc.fileType,
        pageNumber: page.pageNumber,
        chunkIndex: globalIndex++,
        text,
        charCount: text.length,
        contentHash: doc.contentHash,
      });
      continue;
    }

    let start = 0;
    while (start < text.length) {
      let end = Math.min(text.length, start + safeSize);
      if (end < text.length) {
        // Snap to sentence or whitespace boundary if possible
        const windowText = text.slice(start, end);
        const lastSentenceEnd = Math.max(
          windowText.lastIndexOf(". "),
          windowText.lastIndexOf("\n"),
          windowText.lastIndexOf("; ")
        );
        if (lastSentenceEnd > safeSize * 0.55) {
          end = start + lastSentenceEnd + 1;
        } else {
          const lastSpace = windowText.lastIndexOf(" ");
          if (lastSpace > safeSize * 0.6) {
            end = start + lastSpace;
          }
        }
      }

      const slice = text.slice(start, end).trim();
      if (slice.length > 0) {
        chunks.push({
          chunkId: crypto
            .createHash("sha1")
            .update(`${documentId}:${page.pageNumber}:${globalIndex}`)
            .digest("hex")
            .slice(0, 16),
          documentId,
          documentName: doc.documentName,
          fileType: doc.fileType,
          pageNumber: page.pageNumber,
          chunkIndex: globalIndex++,
          text: slice,
          charCount: slice.length,
          contentHash: doc.contentHash,
        });
      }

      if (end >= text.length) break;
      const nextStart = Math.max(start + 1, end - safeOverlap);
      start = nextStart;
    }
  }

  return chunks;
}

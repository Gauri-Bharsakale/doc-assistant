import fs from "fs";
import path from "path";
import crypto from "crypto";
import mammoth from "mammoth";
import { ALLOWED_EXTENSIONS, MAX_FILE_SIZE_BYTES } from "../config.ts";

export interface ExtractedPage {
  pageNumber: number;
  text: string;
}

export interface ParsedDocument {
  documentName: string;
  fileType: "pdf" | "txt" | "docx";
  fileSizeBytes: number;
  contentHash: string;
  totalPages: number;
  pages: ExtractedPage[];
}

export function cleanText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function validateUploadedFile(
  originalName: string,
  sizeBytes: number
): { ext: ".pdf" | ".txt" | ".docx" } {
  const ext = path.extname(originalName).toLowerCase();
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(
      `Unsupported file type "${ext || "unknown"}". Allowed formats: PDF, TXT, DOCX.`
    );
  }
  if (sizeBytes <= 0) {
    throw new Error(`File "${originalName}" is empty.`);
  }
  if (sizeBytes > MAX_FILE_SIZE_BYTES) {
    throw new Error(
      `File "${originalName}" exceeds the ${Math.round(
        MAX_FILE_SIZE_BYTES / (1024 * 1024)
      )} MB upload limit.`
    );
  }
  return { ext: ext as ".pdf" | ".txt" | ".docx" };
}

async function extractPdfPages(buffer: Buffer): Promise<ExtractedPage[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const pdfDoc = await loadingTask.promise;
  const pages: ExtractedPage[] = [];

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const lines: string[] = [];
    let lastY: number | null = null;

    for (const item of textContent.items) {
      if ("str" in item && typeof item.str === "string") {
        const currentY =
          "transform" in item && Array.isArray(item.transform)
            ? Number(item.transform[5])
            : null;
        if (lastY !== null && currentY !== null && Math.abs(currentY - lastY) > 4) {
          lines.push("\n" + item.str);
        } else {
          lines.push(item.str);
        }
        if (currentY !== null) {
          lastY = currentY;
        }
      }
    }

    const cleaned = cleanText(lines.join(" "));
    if (cleaned.length > 0) {
      pages.push({ pageNumber: pageNum, text: cleaned });
    }
  }

  await pdfDoc.cleanup();
  if (pages.length === 0) {
    throw new Error("No extractable text found in PDF document.");
  }
  return pages;
}

function splitLogicalPages(text: string): ExtractedPage[] {
  // Respect explicit [Page N] markers or form-feed (\f) delimiters if present
  const explicitPageRegex = /(?:^|\n)\s*---\s*Page\s+(\d+)\s*---\s*(?:\n|$)/gi;
  if (explicitPageRegex.test(text)) {
    const sections = text.split(/(?:^|\n)\s*---\s*Page\s+\d+\s*---\s*(?:\n|$)/i);
    const matches = [...text.matchAll(/(?:^|\n)\s*---\s*Page\s+(\d+)\s*---\s*(?:\n|$)/gi)];
    const pages: ExtractedPage[] = [];
    // If there is leading text before first marker, attach to page 1 or skip if empty
    const offset = sections.length > matches.length ? 1 : 0;
    if (offset === 1 && cleanText(sections[0]).length > 0 && matches.length > 0) {
      pages.push({ pageNumber: 1, text: cleanText(sections[0]) });
    }
    matches.forEach((m, idx) => {
      const pageNum = parseInt(m[1], 10);
      const body = cleanText(sections[idx + offset] ?? "");
      if (body.length > 0) {
        pages.push({ pageNumber: pageNum, text: body });
      }
    });
    if (pages.length > 0) return pages;
  }

  if (text.includes("\f")) {
    const rawPages = text.split("\f");
    const pages: ExtractedPage[] = [];
    rawPages.forEach((p, idx) => {
      const cleaned = cleanText(p);
      if (cleaned.length > 0) {
        pages.push({ pageNumber: idx + 1, text: cleaned });
      }
    });
    if (pages.length > 0) return pages;
  }

  // Otherwise segment cleanly into logical ~2400-char pages on paragraph boundaries
  const cleaned = cleanText(text);
  if (!cleaned) return [];
  const paragraphs = cleaned.split(/\n\n+/);
  const pages: ExtractedPage[] = [];
  let current = "";
  let pageNum = 1;
  const TARGET_PAGE_CHARS = 2400;

  for (const para of paragraphs) {
    if (current.length > 0 && current.length + para.length + 2 > TARGET_PAGE_CHARS) {
      pages.push({ pageNumber: pageNum++, text: current.trim() });
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  if (current.trim().length > 0) {
    pages.push({ pageNumber: pageNum, text: current.trim() });
  }
  return pages;
}

export async function parseDocumentBuffer(
  buffer: Buffer,
  originalName: string
): Promise<ParsedDocument> {
  const { ext } = validateUploadedFile(originalName, buffer.length);
  const contentHash = crypto.createHash("sha256").update(buffer).digest("hex");
  const documentName = path.basename(originalName);

  let pages: ExtractedPage[] = [];
  if (ext === ".pdf") {
    pages = await extractPdfPages(buffer);
  } else if (ext === ".docx") {
    const result = await mammoth.extractRawText({ buffer });
    pages = splitLogicalPages(result.value || "");
    if (pages.length === 0) {
      throw new Error(`No extractable text found in DOCX "${documentName}".`);
    }
  } else {
    const text = buffer.toString("utf-8");
    pages = splitLogicalPages(text);
    if (pages.length === 0) {
      throw new Error(`No extractable text found in TXT "${documentName}".`);
    }
  }

  return {
    documentName,
    fileType: ext.slice(1) as "pdf" | "txt" | "docx",
    fileSizeBytes: buffer.length,
    contentHash,
    totalPages: pages.length,
    pages,
  };
}

export async function parseDocumentFile(filePath: string): Promise<ParsedDocument> {
  const buffer = await fs.promises.readFile(filePath);
  return parseDocumentBuffer(buffer, path.basename(filePath));
}

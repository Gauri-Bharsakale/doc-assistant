import fs from "fs";
import {
  VECTOR_STORE_PATH,
  GEMINI_EMBEDDING_MODEL,
  getGeminiClient,
  withRetry,
  ensureDirectories,
} from "../config.ts";
import type { DocumentChunk } from "./chunking.ts";

export interface DocumentRecord {
  documentId: string;
  documentName: string;
  fileType: "pdf" | "txt" | "docx";
  fileSizeBytes: number;
  contentHash: string;
  totalPages: number;
  chunkCount: number;
  chunkSize: number;
  chunkOverlap: number;
  status: "indexed" | "processing" | "failed";
  uploadedAt: string;
  isSample?: boolean;
}

export interface EmbeddedChunk extends DocumentChunk {
  embedding: number[];
}

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentName: string;
  pageNumber: number;
  chunkIndex: number;
  text: string;
  score: number;
  semanticScore: number;
  lexicalScore: number;
  matchedQuery: string;
}

interface VectorStoreData {
  documents: DocumentRecord[];
  chunks: EmbeddedChunk[];
}

function readStore(): VectorStoreData {
  ensureDirectories();
  if (!fs.existsSync(VECTOR_STORE_PATH)) {
    return { documents: [], chunks: [] };
  }
  try {
    const raw = fs.readFileSync(VECTOR_STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as VectorStoreData;
    return {
      documents: Array.isArray(parsed.documents) ? parsed.documents : [],
      chunks: Array.isArray(parsed.chunks) ? parsed.chunks : [],
    };
  } catch {
    return { documents: [], chunks: [] };
  }
}

function writeStore(data: VectorStoreData): void {
  ensureDirectories();
  fs.writeFileSync(VECTOR_STORE_PATH, JSON.stringify(data), "utf-8");
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "what", "which", "when", "where", "how", "who", "between", "about", "into",
  "their", "there", "have", "has", "had", "been", "being", "will", "would",
  "could", "should", "than", "then", "also", "only", "both", "each", "more",
  "most", "other", "such", "does", "did", "can", "all", "any", "not", "but",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9.%$-]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function computeLexicalScore(queryTokens: string[], chunkText: string, docName: string): number {
  if (queryTokens.length === 0) return 0;
  const target = `${docName} ${chunkText}`.toLowerCase();
  let matched = 0;
  for (const token of queryTokens) {
    if (target.includes(token)) {
      matched += 1;
    }
  }
  return matched / queryTokens.length;
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = getGeminiClient();
  const embeddings: number[][] = [];
  const CONCURRENCY = 5;

  for (let i = 0; i < texts.length; i += CONCURRENCY) {
    const batch = texts.slice(i, i + CONCURRENCY);
    const batchResult = await Promise.all(
      batch.map((text) =>
        withRetry(async () => {
          const response = await ai.models.embedContent({
            model: GEMINI_EMBEDDING_MODEL,
            contents: text,
          });
          const values = response.embeddings?.[0]?.values;
          if (!values || values.length === 0) {
            throw new Error("Embedding service returned an empty vector.");
          }
          return values;
        })
      )
    );
    embeddings.push(...batchResult);
  }
  return embeddings;
}

export const vectorStore = {
  listDocuments(): DocumentRecord[] {
    return readStore().documents;
  },

  findByHash(contentHash: string): DocumentRecord | undefined {
    return readStore().documents.find((d) => d.contentHash === contentHash);
  },

  findByName(documentName: string): DocumentRecord | undefined {
    return readStore().documents.find(
      (d) => d.documentName.toLowerCase() === documentName.toLowerCase()
    );
  },

  async addDocument(record: DocumentRecord, chunks: DocumentChunk[]): Promise<DocumentRecord> {
    const store = readStore();
    if (store.documents.some((d) => d.contentHash === record.contentHash)) {
      throw new Error(
        `Document "${record.documentName}" has identical content to an already indexed document.`
      );
    }

    const vectors = await embedTexts(chunks.map((c) => c.text));
    const embeddedChunks: EmbeddedChunk[] = chunks.map((c, idx) => ({
      ...c,
      embedding: vectors[idx],
    }));

    const indexedRecord: DocumentRecord = {
      ...record,
      chunkCount: embeddedChunks.length,
      status: "indexed",
    };

    store.documents.push(indexedRecord);
    store.chunks.push(...embeddedChunks);
    writeStore(store);
    return indexedRecord;
  },

  deleteDocument(documentId: string): boolean {
    const store = readStore();
    const initialLen = store.documents.length;
    store.documents = store.documents.filter((d) => d.documentId !== documentId);
    if (store.documents.length === initialLen) {
      return false;
    }
    store.chunks = store.chunks.filter((c) => c.documentId !== documentId);
    writeStore(store);
    return true;
  },

  getDocumentChunks(documentId: string): DocumentChunk[] {
    const store = readStore();
    return store.chunks
      .filter((c) => c.documentId === documentId)
      .map(({ embedding: _e, ...rest }) => rest);
  },

  async search(
    query: string,
    topK = 6,
    documentIds?: string[]
  ): Promise<RetrievedChunk[]> {
    const store = readStore();
    const candidateChunks =
      documentIds && documentIds.length > 0
        ? store.chunks.filter((c) => documentIds.includes(c.documentId))
        : store.chunks;

    if (candidateChunks.length === 0) {
      return [];
    }

    const [queryVector] = await embedTexts([query]);
    const queryTokens = tokenize(query);

    const scored: RetrievedChunk[] = candidateChunks.map((chunk) => {
      const semanticScore = Math.max(0, cosineSimilarity(queryVector, chunk.embedding));
      const lexicalScore = computeLexicalScore(queryTokens, chunk.text, chunk.documentName);
      // Hybrid score prioritizes semantic relevance while ensuring exact numbers/names rank cleanly
      const score = semanticScore * 0.72 + lexicalScore * 0.28;
      return {
        chunkId: chunk.chunkId,
        documentId: chunk.documentId,
        documentName: chunk.documentName,
        pageNumber: chunk.pageNumber,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        score: Number(score.toFixed(4)),
        semanticScore: Number(semanticScore.toFixed(4)),
        lexicalScore: Number(lexicalScore.toFixed(4)),
        matchedQuery: query,
      };
    });

    scored.sort((a, b) => b.score - a.score);
    // Filter out clearly irrelevant tail noise unless nothing meets threshold
    const filtered = scored.filter((c) => c.score >= 0.22);
    return (filtered.length > 0 ? filtered : scored).slice(0, topK);
  },

  getStats(): { documentCount: number; chunkCount: number } {
    const store = readStore();
    return {
      documentCount: store.documents.length,
      chunkCount: store.chunks.length,
    };
  },
};

import React, { useRef, useState } from "react";
import {
  CheckSquare,
  Database,
  FileUp,
  Loader2,
  Square,
  Trash2,
} from "lucide-react";
import type { DocumentRecord } from "../types";

interface DocumentManagerProps {
  documents: DocumentRecord[];
  selectedDocumentIds: string[];
  onToggleSelect: (id: string) => void;
  onSelectAll: () => void;
  onDocumentsChanged: () => Promise<void>;
  chunkSize: number;
  chunkOverlap: number;
  compact?: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DocumentManager({
  documents,
  selectedDocumentIds,
  onToggleSelect,
  onSelectAll,
  onDocumentsChanged,
  chunkSize,
  chunkOverlap,
  compact = false,
}: DocumentManagerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isLoadingSamples, setIsLoadingSamples] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "error" | "info"; text: string } | null>(
    null
  );

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setFeedback(null);
    setIsUploading(true);
    try {
      const formData = new FormData();
      Array.from(fileList).forEach((file) => formData.append("files", file));
      formData.append("chunkSize", String(chunkSize));
      formData.append("chunkOverlap", String(chunkOverlap));

      const res = await fetch("/api/documents/upload", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as {
        error?: string;
        uploaded?: DocumentRecord[];
        skipped?: Array<{ fileName: string; reason: string }>;
      };

      if (!res.ok) {
        throw new Error(data.error || "Document upload failed.");
      }

      const uploadedCount = data.uploaded?.length ?? 0;
      const skippedMsg =
        data.skipped && data.skipped.length > 0
          ? ` Skipped: ${data.skipped.map((s) => `${s.fileName} (${s.reason})`).join("; ")}`
          : "";

      setFeedback({
        type: "info",
        text: `Indexed ${uploadedCount} document(s).${skippedMsg}`,
      });
      await onDocumentsChanged();
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleLoadSamples = async () => {
    setFeedback(null);
    setIsLoadingSamples(true);
    try {
      const res = await fetch("/api/documents/load-samples", { method: "POST" });
      const data = (await res.json()) as { addedCount?: number; error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to load sample corpus.");
      setFeedback({
        type: "info",
        text:
          data.addedCount && data.addedCount > 0
            ? `Indexed ${data.addedCount} sample documents into the vector store.`
            : "All 5 sample documents are already indexed.",
      });
      await onDocumentsChanged();
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsLoadingSamples(false);
    }
  };

  const handleDelete = async (documentId: string) => {
    setDeletingId(documentId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to delete document.");
      await onDocumentsChanged();
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Document Knowledge Base
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Upload PDF, TXT, or DOCX files (max 15 MB each). Page numbers and document names are preserved on every chunk.
          </p>
        </div>

        <button
          type="button"
          onClick={handleLoadSamples}
          disabled={isLoadingSamples || isUploading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {isLoadingSamples ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Database className="w-3.5 h-3.5 text-blue-700" />
          )}
          Load Sample Corpus (5 Docs)
        </button>
      </div>

      {/* Drag & Drop Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          void handleFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
        }}
        className={`border border-dashed rounded-lg transition-colors cursor-pointer flex items-center justify-between gap-4 ${
          compact ? "px-4 py-3.5" : "px-6 py-6"
        } ${
          isDragging
            ? "border-blue-600 bg-blue-50/50"
            : "border-slate-300 hover:border-blue-500 bg-slate-50/60"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.txt,.docx"
          className="hidden"
          onChange={(e) => void handleFiles(e.target.files)}
        />
        <div className="flex items-center gap-3 min-w-0">
          {isUploading ? (
            <Loader2 className="w-5 h-5 text-blue-700 animate-spin shrink-0" />
          ) : (
            <FileUp className="w-5 h-5 text-blue-700 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="text-sm font-medium text-slate-900">
              {isUploading
                ? "Parsing pages, chunking, and generating embeddings..."
                : "Drop PDF, TXT, or DOCX files here or click to browse"}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              Chunking: {chunkSize} chars · Overlap: {chunkOverlap} chars · SHA-256 deduplication enabled
            </div>
          </div>
        </div>
        <span className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-white border border-slate-200 rounded-md whitespace-nowrap shrink-0">
          Select Files
        </span>
      </div>

      {feedback && (
        <div
          className={`text-xs px-3.5 py-2.5 rounded-lg border ${
            feedback.type === "error"
              ? "bg-red-50 border-red-200 text-red-800"
              : "bg-blue-50 border-blue-200 text-blue-900"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Document Table */}
      {documents.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 border border-slate-100 rounded-lg bg-slate-50/40">
          No documents indexed yet. Upload your own files above or click "Load Sample Corpus (5 Docs)" to evaluate immediately.
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="py-2.5 px-3 w-9">
                  <button
                    type="button"
                    onClick={onSelectAll}
                    title="Toggle all documents in research scope"
                    className="text-slate-600 hover:text-slate-900"
                  >
                    {selectedDocumentIds.length === documents.length && documents.length > 0 ? (
                      <CheckSquare className="w-4 h-4 text-blue-700" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>
                <th className="py-2.5 px-3 font-semibold">Document</th>
                <th className="py-2.5 px-3 font-semibold">Format</th>
                <th className="py-2.5 px-3 font-semibold text-right">Pages</th>
                <th className="py-2.5 px-3 font-semibold text-right">Chunks</th>
                <th className="py-2.5 px-3 font-semibold text-right">Size</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {documents.map((doc) => {
                const isSelected =
                  selectedDocumentIds.length === 0 ||
                  selectedDocumentIds.includes(doc.documentId);
                return (
                  <tr key={doc.documentId} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => onToggleSelect(doc.documentId)}
                        className="text-slate-600 hover:text-slate-900"
                        aria-label={`Select ${doc.documentName}`}
                      >
                        {selectedDocumentIds.includes(doc.documentId) ? (
                          <CheckSquare className="w-4 h-4 text-blue-700" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </button>
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">
                      <span className={isSelected ? "" : "text-slate-500"}>
                        {doc.documentName}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 uppercase">
                      {doc.fileType}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 text-right tabular-nums">
                      {doc.totalPages}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 text-right tabular-nums">
                      {doc.chunkCount}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 text-right tabular-nums">
                      {formatBytes(doc.fileSizeBytes)}
                    </td>
                    <td className="py-2.5 px-3 text-emerald-700 font-medium capitalize">
                      {doc.status}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDelete(doc.documentId)}
                        disabled={deletingId === doc.documentId}
                        className="inline-flex items-center gap-1 text-slate-500 hover:text-red-700 disabled:opacity-50 transition-colors"
                        aria-label={`Delete ${doc.documentName}`}
                      >
                        {deletingId === doc.documentId ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

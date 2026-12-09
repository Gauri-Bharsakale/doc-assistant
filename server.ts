import "dotenv/config";
import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { z } from "zod";
import { createServer as createViteServer } from "vite";
import {
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  MAX_FILE_SIZE_BYTES,
  ensureDirectories,
} from "./server/config.ts";
import { parseDocumentBuffer } from "./server/rag/ingestion.ts";
import { chunkDocument } from "./server/rag/chunking.ts";
import { vectorStore } from "./server/rag/vectorStore.ts";
import {
  createResearchTask,
  getTaskState,
  listAllSessions,
  runAgentGraph,
  subscribeTask,
} from "./server/agent/graph.ts";
import { generateResearchPdfBuffer } from "./server/services/pdfReport.ts";
import {
  EVALUATION_DATASET,
  ensureSampleCorpusIndexed,
  getLastEvaluationRun,
  runEvaluationSuite,
} from "./server/evaluation/runner.ts";

const PORT = 3000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 10,
  },
});

const ResearchRequestSchema = z.object({
  query: z.string().trim().min(3, "Research query must be at least 3 characters.").max(4000),
  documentIds: z.array(z.string()).optional().default([]),
  sessionId: z.string().optional(),
});

async function startServer() {
  ensureDirectories();

  const app = express();
  app.use(express.json({ limit: "2mb" }));

  // =========================================================================
  // HEALTH
  // =========================================================================
  const healthHandler = (_req: express.Request, res: express.Response) => {
    const stats = vectorStore.getStats();
    res.json({
      status: "ok",
      service: "Agentic Document Research Assistant API",
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY"
      ),
      indexedDocuments: stats.documentCount,
      indexedChunks: stats.chunkCount,
      timestamp: new Date().toISOString(),
    });
  };
  app.get("/api/health", healthHandler);
  app.get("/health", healthHandler);

  // =========================================================================
  // DOCUMENT MANAGEMENT ENDPOINTS
  // =========================================================================
  const listDocsHandler = (_req: express.Request, res: express.Response) => {
    res.json({ documents: vectorStore.listDocuments() });
  };
  app.get("/api/documents", listDocsHandler);
  app.get("/documents", listDocsHandler);

  const uploadDocsHandler = async (req: express.Request, res: express.Response) => {
    try {
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ error: "No files uploaded." });
        return;
      }

      const chunkSize = Math.min(
        2500,
        Math.max(300, Number(req.body?.chunkSize) || DEFAULT_CHUNK_SIZE)
      );
      const chunkOverlap = Math.min(
        Math.floor(chunkSize / 2),
        Math.max(0, Number(req.body?.chunkOverlap) || DEFAULT_CHUNK_OVERLAP)
      );

      const uploaded: unknown[] = [];
      const skipped: Array<{ fileName: string; reason: string }> = [];

      for (const file of files) {
        try {
          const parsed = await parseDocumentBuffer(file.buffer, file.originalname);
          const duplicate = vectorStore.findByHash(parsed.contentHash);
          if (duplicate) {
            skipped.push({
              fileName: file.originalname,
              reason: `Duplicate content already indexed as "${duplicate.documentName}".`,
            });
            continue;
          }

          const documentId = `doc_${crypto.randomBytes(5).toString("hex")}`;
          const chunks = chunkDocument(parsed, documentId, chunkSize, chunkOverlap);
          const record = await vectorStore.addDocument(
            {
              documentId,
              documentName: parsed.documentName,
              fileType: parsed.fileType,
              fileSizeBytes: parsed.fileSizeBytes,
              contentHash: parsed.contentHash,
              totalPages: parsed.totalPages,
              chunkCount: chunks.length,
              chunkSize,
              chunkOverlap,
              status: "indexed",
              uploadedAt: new Date().toISOString(),
              isSample: false,
            },
            chunks
          );
          uploaded.push(record);
        } catch (fileErr: unknown) {
          skipped.push({
            fileName: file.originalname,
            reason: fileErr instanceof Error ? fileErr.message : String(fileErr),
          });
        }
      }

      if (uploaded.length === 0 && skipped.length > 0) {
        res.status(400).json({
          error: skipped.map((s) => `${s.fileName}: ${s.reason}`).join(" | "),
          uploaded,
          skipped,
        });
        return;
      }

      res.status(201).json({ uploaded, skipped });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  };
  app.post("/api/documents/upload", upload.array("files", 10), uploadDocsHandler);
  app.post("/documents/upload", upload.array("files", 10), uploadDocsHandler);

  app.post("/api/documents/load-samples", async (_req, res) => {
    try {
      const added = await ensureSampleCorpusIndexed();
      res.json({
        addedCount: added,
        documents: vectorStore.listDocuments(),
      });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  const deleteDocHandler = (req: express.Request, res: express.Response) => {
    const documentId = String(req.params.documentId || "");
    const deleted = vectorStore.deleteDocument(documentId);
    if (!deleted) {
      res.status(404).json({ error: `Document "${documentId}" not found.` });
      return;
    }
    res.json({ deleted: true, documentId });
  };
  app.delete("/api/documents/:documentId", deleteDocHandler);
  app.delete("/documents/:documentId", deleteDocHandler);

  // =========================================================================
  // AGENT RESEARCH & LIVE EXECUTION TRACKING ENDPOINTS
  // =========================================================================
  const researchHandler = async (req: express.Request, res: express.Response) => {
    const parsed = ResearchRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues.map((i) => i.message).join("; "),
      });
      return;
    }

    const docs = vectorStore.listDocuments();
    if (docs.length === 0) {
      res.status(400).json({
        error: "No documents are indexed yet. Upload documents or load the sample corpus first.",
      });
      return;
    }

    const task = createResearchTask(
      parsed.data.query,
      parsed.data.documentIds,
      parsed.data.sessionId
    );

    if (req.query.sync === "true") {
      const finished = await runAgentGraph(task);
      res.status(finished.status === "failed" ? 500 : 200).json(finished);
      return;
    }

    // Run asynchronously in background so client gets live SSE/poll stage updates
    void runAgentGraph(task);
    res.status(202).json({ taskId: task.taskId, status: task.status, task });
  };
  app.post("/api/agent/research", researchHandler);
  app.post("/agent/research", researchHandler);

  const statusHandler = (req: express.Request, res: express.Response) => {
    const task = getTaskState(String(req.params.taskId || ""));
    if (!task) {
      res.status(404).json({ error: "Task not found." });
      return;
    }
    res.json(task);
  };
  app.get("/api/agent/status/:taskId", statusHandler);
  app.get("/agent/status/:taskId", statusHandler);

  app.get("/api/agent/stream/:taskId", (req, res) => {
    const taskId = String(req.params.taskId || "");
    const existing = getTaskState(taskId);
    if (!existing) {
      res.status(404).json({ error: "Task not found." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    const send = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    send(existing);
    if (existing.status === "completed" || existing.status === "failed") {
      res.end();
      return;
    }

    const unsubscribe = subscribeTask(taskId, (updated) => {
      send(updated);
      if (updated.status === "completed" || updated.status === "failed") {
        unsubscribe();
        res.end();
      }
    });

    req.on("close", () => {
      unsubscribe();
    });
  });

  // =========================================================================
  // SESSIONS & PDF REPORT DOWNLOAD
  // =========================================================================
  const sessionsHandler = (_req: express.Request, res: express.Response) => {
    res.json({ sessions: listAllSessions() });
  };
  app.get("/api/sessions", sessionsHandler);
  app.get("/sessions", sessionsHandler);

  app.get("/api/reports/:taskId/pdf", (req, res) => {
    const task = getTaskState(String(req.params.taskId || ""));
    if (!task) {
      res.status(404).json({ error: "Research task not found." });
      return;
    }
    if (task.status !== "completed" || !task.report) {
      res.status(400).json({ error: "Research report is not ready for export yet." });
      return;
    }

    const docs = vectorStore.listDocuments();
    const activeDocs =
      task.selectedDocumentIds.length > 0
        ? docs.filter((d) => task.selectedDocumentIds.includes(d.documentId))
        : docs;

    const pdfBuffer = generateResearchPdfBuffer(task, activeDocs);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="research-report-${task.taskId}.pdf"`
    );
    res.send(pdfBuffer);
  });

  // =========================================================================
  // EVALUATION MODULE ENDPOINTS
  // =========================================================================
  app.get("/api/evaluation/cases", (_req, res) => {
    res.json({
      cases: EVALUATION_DATASET,
      lastRun: getLastEvaluationRun(),
    });
  });

  const evalRunHandler = async (req: express.Request, res: express.Response) => {
    try {
      const limitParam = req.query.limit ? Number(req.query.limit) : undefined;
      const summary = await runEvaluationSuite(limitParam);
      res.json(summary);
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
  app.get("/api/evaluation/run", evalRunHandler);
  app.post("/api/evaluation/run", evalRunHandler);
  app.get("/evaluation/run", evalRunHandler);

  // Multer error handler
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err instanceof multer.MulterError) {
        res.status(400).json({ error: `Upload error: ${err.message}` });
        return;
      }
      next(err);
    }
  );

  // =========================================================================
  // VITE / STATIC SPA SERVING
  // =========================================================================
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Agentic Document Research Assistant running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

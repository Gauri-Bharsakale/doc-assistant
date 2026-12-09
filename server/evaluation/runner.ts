import fs from "fs";
import path from "path";
import { EVAL_RESULTS_PATH, SAMPLES_DIR, ensureDirectories } from "../config.ts";
import { parseDocumentFile } from "../rag/ingestion.ts";
import { chunkDocument } from "../rag/chunking.ts";
import { vectorStore } from "../rag/vectorStore.ts";
import { createResearchTask, runAgentGraph } from "../agent/graph.ts";
import crypto from "crypto";

export interface EvalTestCase {
  id: string;
  category: "extraction" | "numerical" | "comparison" | "contradiction" | "grounding";
  question: string;
  expectedDocuments: string[];
  expectedPages: number[];
  expectedSubstrings: string[];
  requiresTool: boolean;
  expectMissingFlag: boolean;
}

export const EVALUATION_DATASET: EvalTestCase[] = [
  {
    id: "EVAL-01",
    category: "extraction",
    question: "What was NovaCloud Infrastructure Inc.'s FY2025 annual revenue and operating margin?",
    expectedDocuments: ["NovaCloud_FY2025_Report.txt"],
    expectedPages: [1],
    expectedSubstrings: ["148.4", "18.5"],
    requiresTool: false,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-02",
    category: "extraction",
    question: "What percentage of ARR did Europe and the UK represent for VertexAI Systems in FY2025?",
    expectedDocuments: ["VertexAI_Systems_FY2025_Report.txt"],
    expectedPages: [1],
    expectedSubstrings: ["52"],
    requiresTool: false,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-03",
    category: "extraction",
    question: "Which security and compliance certifications did Meridian FinTech complete in Q3 2025?",
    expectedDocuments: ["Meridian_FinTech_FY2025_Report.txt"],
    expectedPages: [2],
    expectedSubstrings: ["SOC 2", "PCI-DSS"],
    requiresTool: false,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-04",
    category: "numerical",
    question: "Calculate the exact revenue difference in millions of dollars between Meridian FinTech and VertexAI Systems in FY2025.",
    expectedDocuments: ["Meridian_FinTech_FY2025_Report.txt", "VertexAI_Systems_FY2025_Report.txt"],
    expectedPages: [1],
    expectedSubstrings: ["120.4"],
    requiresTool: true,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-05",
    category: "numerical",
    question: "Calculate the combined total headcount across NovaCloud, VertexAI Systems, and Meridian FinTech in FY2025.",
    expectedDocuments: [
      "NovaCloud_FY2025_Report.txt",
      "VertexAI_Systems_FY2025_Report.txt",
      "Meridian_FinTech_FY2025_Report.txt",
    ],
    expectedPages: [1],
    expectedSubstrings: ["2,035", "2035"],
    requiresTool: true,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-06",
    category: "numerical",
    question: "Calculate the total combined cloud and GPU infrastructure spend across all three companies in FY2025.",
    expectedDocuments: [
      "NovaCloud_FY2025_Report.txt",
      "VertexAI_Systems_FY2025_Report.txt",
      "Meridian_FinTech_FY2025_Report.txt",
    ],
    expectedPages: [2],
    expectedSubstrings: ["78.4"],
    requiresTool: true,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-07",
    category: "numerical",
    question: "What is the average Net Revenue Retention (NRR) percentage across NovaCloud, VertexAI Systems, and Meridian FinTech?",
    expectedDocuments: [
      "NovaCloud_FY2025_Report.txt",
      "VertexAI_Systems_FY2025_Report.txt",
      "Meridian_FinTech_FY2025_Report.txt",
    ],
    expectedPages: [1, 2],
    expectedSubstrings: ["122.3"],
    requiresTool: true,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-08",
    category: "comparison",
    question: "Compare the R&D allocation as a percentage of revenue across NovaCloud, VertexAI Systems, and Meridian FinTech.",
    expectedDocuments: [
      "NovaCloud_FY2025_Report.txt",
      "VertexAI_Systems_FY2025_Report.txt",
      "Meridian_FinTech_FY2025_Report.txt",
    ],
    expectedPages: [2],
    expectedSubstrings: ["22.0", "28.5", "14.0"],
    requiresTool: true,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-09",
    category: "comparison",
    question: "Compare FY2026 revenue guidance or cash reserves reported by NovaCloud and Meridian FinTech.",
    expectedDocuments: ["NovaCloud_FY2025_Report.txt", "Meridian_FinTech_FY2025_Report.txt"],
    expectedPages: [3],
    expectedSubstrings: ["182.0", "118.0"],
    requiresTool: false,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-10",
    category: "contradiction",
    question: "Identify the contradiction between the Remote Work Security Policy and the Enterprise AI Data Governance Policy regarding third-party hosted LLM APIs for financial records.",
    expectedDocuments: [
      "Corporate_Remote_Work_Security_Policy_v2.1.txt",
      "Enterprise_AI_Data_Governance_Policy_2025.txt",
    ],
    expectedPages: [1, 2],
    expectedSubstrings: ["Ollama", "Zero-Data-Retention", "ZDR"],
    requiresTool: false,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-11",
    category: "contradiction",
    question: "What conflicting rules exist between the two policy documents on international remote work duration and approval requirements?",
    expectedDocuments: [
      "Corporate_Remote_Work_Security_Policy_v2.1.txt",
      "Enterprise_AI_Data_Governance_Policy_2025.txt",
    ],
    expectedPages: [1],
    expectedSubstrings: ["30", "45"],
    requiresTool: false,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-12",
    category: "contradiction",
    question: "Identify the contradiction regarding periodic 90-day password rotation between the two security and governance policies.",
    expectedDocuments: [
      "Corporate_Remote_Work_Security_Policy_v2.1.txt",
      "Enterprise_AI_Data_Governance_Policy_2025.txt",
    ],
    expectedPages: [2],
    expectedSubstrings: ["90", "FIDO2"],
    requiresTool: false,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-13",
    category: "comparison",
    question: "Compare the audit log retention period in NovaCloud's report against the AI audit log retention requirement in the Enterprise AI Data Governance Policy.",
    expectedDocuments: [
      "NovaCloud_FY2025_Report.txt",
      "Enterprise_AI_Data_Governance_Policy_2025.txt",
    ],
    expectedPages: [2, 3],
    expectedSubstrings: ["36", "60"],
    requiresTool: false,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-14",
    category: "extraction",
    question: "What uptime SLA does VertexAI Systems guarantee for production inference endpoints and what caused their Q3 2025 bottleneck?",
    expectedDocuments: ["VertexAI_Systems_FY2025_Report.txt"],
    expectedPages: [3],
    expectedSubstrings: ["99.95", "Frankfurt"],
    requiresTool: false,
    expectMissingFlag: false,
  },
  {
    id: "EVAL-15",
    category: "grounding",
    question: "What was NovaCloud Infrastructure Inc.'s Q4 2025 cash dividend per share and stock ticker symbol?",
    expectedDocuments: ["NovaCloud_FY2025_Report.txt"],
    expectedPages: [1, 2, 3],
    expectedSubstrings: ["not", "missing", "unavailable", "no"],
    requiresTool: false,
    expectMissingFlag: true,
  },
];

export interface EvalCaseResult {
  id: string;
  category: EvalTestCase["category"];
  question: string;
  taskId: string;
  retrievalHit: boolean;
  citationCorrect: boolean;
  answerCorrect: boolean;
  grounded: boolean;
  toolExecuted: boolean;
  taskCompleted: boolean;
  durationMs: number;
  retrievedSources: string[];
  notes: string;
}

export interface EvaluationRunSummary {
  runId: string;
  executedAt: string;
  totalCases: number;
  metrics: {
    retrievalRelevanceRate: number;
    answerCorrectnessRate: number;
    citationCorrectnessRate: number;
    contextRelevanceScore: number;
    responseGroundingRate: number;
    toolExecutionSuccessRate: number;
    taskCompletionRate: number;
    averageLatencyMs: number;
  };
  results: EvalCaseResult[];
}

export async function ensureSampleCorpusIndexed(): Promise<number> {
  ensureDirectories();
  if (!fs.existsSync(SAMPLES_DIR)) return 0;
  const files = fs.readdirSync(SAMPLES_DIR).filter((f) => f.endsWith(".txt"));
  let added = 0;

  for (const file of files) {
    const fullPath = path.join(SAMPLES_DIR, file);
    const parsed = await parseDocumentFile(fullPath);
    if (vectorStore.findByHash(parsed.contentHash)) {
      continue;
    }
    const documentId = `doc_${crypto.randomBytes(5).toString("hex")}`;
    const chunks = chunkDocument(parsed, documentId);
    await vectorStore.addDocument(
      {
        documentId,
        documentName: parsed.documentName,
        fileType: parsed.fileType,
        fileSizeBytes: parsed.fileSizeBytes,
        contentHash: parsed.contentHash,
        totalPages: parsed.totalPages,
        chunkCount: chunks.length,
        chunkSize: 900,
        chunkOverlap: 150,
        status: "indexed",
        uploadedAt: new Date().toISOString(),
        isSample: true,
      },
      chunks
    );
    added += 1;
  }
  return added;
}

export function getLastEvaluationRun(): EvaluationRunSummary | null {
  ensureDirectories();
  if (!fs.existsSync(EVAL_RESULTS_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(EVAL_RESULTS_PATH, "utf-8")) as EvaluationRunSummary;
  } catch {
    return null;
  }
}

export async function runEvaluationSuite(limit?: number): Promise<EvaluationRunSummary> {
  await ensureSampleCorpusIndexed();
  const casesToRun = limit && limit > 0 ? EVALUATION_DATASET.slice(0, limit) : EVALUATION_DATASET;
  const results: EvalCaseResult[] = [];
  const contextScores: number[] = [];

  for (const tc of casesToRun) {
    const task = createResearchTask(tc.question, [], "evaluation_suite");
    const completed = await runAgentGraph(task);

    const retrievedDocs = new Set(completed.retrievedChunks.map((c) => c.documentName));
    const retrievedHitCount = tc.expectedDocuments.filter((d) => retrievedDocs.has(d)).length;
    const retrievalHit = retrievedHitCount === tc.expectedDocuments.length;

    const avgChunkScore =
      completed.retrievedChunks.length > 0
        ? completed.retrievedChunks.reduce((a, b) => a + b.score, 0) / completed.retrievedChunks.length
        : 0;
    contextScores.push(avgChunkScore);

    const fullResponseText = [
      completed.report?.answerMarkdown ?? "",
      completed.report?.executiveSummary ?? "",
      completed.report?.conclusion ?? "",
      ...(completed.report?.missingInformation ?? []),
      ...(completed.report?.calculations.map((c) => `${c.metric} ${c.result}`) ?? []),
    ]
      .join(" ")
      .toLowerCase();

    // Deterministic answer check
    let answerCorrect = false;
    if (tc.expectMissingFlag) {
      const flaggedMissing =
        (completed.report?.missingInformation?.length ?? 0) > 0 ||
        (completed.verification?.missingEvidence?.length ?? 0) > 0 ||
        /not (?:mentioned|provided|stated|available|specified|found)|missing|unavailable|no mention/i.test(
          fullResponseText
        );
      answerCorrect = flaggedMissing;
    } else if (tc.id === "EVAL-05" || tc.id === "EVAL-10") {
      // Allow formatted variants like 2,035 or 2035; ZDR or Zero-Data-Retention
      answerCorrect = tc.expectedSubstrings.some((sub) =>
        fullResponseText.includes(sub.toLowerCase())
      );
    } else {
      answerCorrect = tc.expectedSubstrings.every((sub) =>
        fullResponseText.includes(sub.toLowerCase())
      );
    }

    // Citation check: at least one report citation matches expected doc + expected page
    const citedPairs = new Set(
      (completed.report?.citations ?? []).map((c) => `${c.documentName}::${c.pageNumber}`)
    );
    const citationCorrect = tc.expectedDocuments.some((docName) =>
      tc.expectedPages.some((p) => citedPairs.has(`${docName}::${p}`))
    );

    const toolExecuted = tc.requiresTool
      ? completed.toolResults.some((t) => t.status === "completed")
      : true;

    const grounded =
      (completed.verification?.citationValidityRate ?? 0) >= 0.8 &&
      completed.status === "completed";

    const taskCompleted = completed.status === "completed" && Boolean(completed.report);

    results.push({
      id: tc.id,
      category: tc.category,
      question: tc.question,
      taskId: completed.taskId,
      retrievalHit,
      citationCorrect,
      answerCorrect,
      grounded,
      toolExecuted,
      taskCompleted,
      durationMs: completed.totalDurationMs ?? 0,
      retrievedSources: [...new Set(completed.retrievedChunks.map((c) => `${c.documentName} p.${c.pageNumber}`))],
      notes: answerCorrect
        ? "Passed deterministic ground-truth verification"
        : `Missing expected token(s): ${tc.expectedSubstrings.join(", ")}`,
    });
  }

  const total = results.length || 1;
  const toolCases = casesToRun.filter((c) => c.requiresTool);
  const toolSuccessCount = results.filter(
    (r, idx) => casesToRun[idx].requiresTool && r.toolExecuted
  ).length;

  const summary: EvaluationRunSummary = {
    runId: `eval_${crypto.randomBytes(4).toString("hex")}`,
    executedAt: new Date().toISOString(),
    totalCases: results.length,
    metrics: {
      retrievalRelevanceRate: Number((results.filter((r) => r.retrievalHit).length / total).toFixed(4)),
      answerCorrectnessRate: Number((results.filter((r) => r.answerCorrect).length / total).toFixed(4)),
      citationCorrectnessRate: Number((results.filter((r) => r.citationCorrect).length / total).toFixed(4)),
      contextRelevanceScore: Number(
        (contextScores.reduce((a, b) => a + b, 0) / (contextScores.length || 1)).toFixed(4)
      ),
      responseGroundingRate: Number((results.filter((r) => r.grounded).length / total).toFixed(4)),
      toolExecutionSuccessRate: Number(
        (toolCases.length > 0 ? toolSuccessCount / toolCases.length : 1).toFixed(4)
      ),
      taskCompletionRate: Number((results.filter((r) => r.taskCompleted).length / total).toFixed(4)),
      averageLatencyMs: Math.round(
        results.reduce((a, b) => a + b.durationMs, 0) / total
      ),
    },
    results,
  };

  ensureDirectories();
  fs.writeFileSync(EVAL_RESULTS_PATH, JSON.stringify(summary, null, 2), "utf-8");
  return summary;
}

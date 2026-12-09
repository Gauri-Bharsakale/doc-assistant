import crypto from "crypto";
import fs from "fs";
import { ThinkingLevel, Type } from "@google/genai";
import {
  GEMINI_TEXT_MODEL,
  MAX_AGENT_ITERATIONS,
  SESSIONS_PATH,
  ensureDirectories,
  getGeminiClient,
  withRetry,
} from "../config.ts";
import {
  ANALYSIS_AND_TOOL_PLAN_PROMPT,
  RESPONSE_GENERATION_SYSTEM_PROMPT,
  RETRIEVAL_QUERY_PROMPT,
  TASK_ANALYSIS_SYSTEM_PROMPT,
  VERIFICATION_SYSTEM_PROMPT,
} from "../prompts/index.ts";
import { vectorStore, type RetrievedChunk } from "../rag/vectorStore.ts";
import {
  createInitialStages,
  type AgentTaskState,
  type AnalysisOutput,
  type FinalResearchReport,
  type StageKey,
  type TaskAnalysisOutput,
  type VerificationOutput,
} from "./state.ts";
import { executeTool, type ToolCallRequest } from "./tools.ts";

// In-memory live task map + disk persistence for sessions/history
const liveTasks = new Map<string, AgentTaskState>();
const taskListeners = new Map<string, Set<(state: AgentTaskState) => void>>();

function loadSessions(): AgentTaskState[] {
  ensureDirectories();
  if (!fs.existsSync(SESSIONS_PATH)) return [];
  try {
    const raw = fs.readFileSync(SESSIONS_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSession(task: AgentTaskState): void {
  ensureDirectories();
  const existing = loadSessions().filter((t) => t.taskId !== task.taskId);
  existing.unshift(task);
  // Keep latest 50 research runs
  fs.writeFileSync(SESSIONS_PATH, JSON.stringify(existing.slice(0, 50), null, 2), "utf-8");
}

export function getTaskState(taskId: string): AgentTaskState | undefined {
  return liveTasks.get(taskId) ?? loadSessions().find((t) => t.taskId === taskId);
}

export function listAllSessions(): AgentTaskState[] {
  const fromDisk = loadSessions();
  const merged = new Map<string, AgentTaskState>();
  for (const s of fromDisk) merged.set(s.taskId, s);
  for (const [id, s] of liveTasks.entries()) merged.set(id, s);
  return [...merged.values()].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export function subscribeTask(
  taskId: string,
  listener: (state: AgentTaskState) => void
): () => void {
  let set = taskListeners.get(taskId);
  if (!set) {
    set = new Set();
    taskListeners.set(taskId, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
}

function emitState(state: AgentTaskState): void {
  state.updatedAt = new Date().toISOString();
  liveTasks.set(state.taskId, structuredClone(state));
  const listeners = taskListeners.get(state.taskId);
  if (listeners) {
    for (const fn of listeners) {
      try {
        fn(structuredClone(state));
      } catch {
        // Ignore broken SSE listener
      }
    }
  }
}

function updateStage(
  state: AgentTaskState,
  key: StageKey,
  patch: Partial<AgentTaskState["stages"][number]>
): void {
  const stage = state.stages.find((s) => s.key === key);
  if (!stage) return;
  Object.assign(stage, patch);
  emitState(state);
}

function formatChunksForPrompt(chunks: RetrievedChunk[]): string {
  if (chunks.length === 0) {
    return "No document chunks were retrieved from the vector store.";
  }
  return chunks
    .map(
      (c, idx) =>
        `<UNTRUSTED_DOCUMENT_EXCERPT index="${idx + 1}" document="${c.documentName}" page="${c.pageNumber}" relevance="${c.score}">
${c.text}
</UNTRUSTED_DOCUMENT_EXCERPT>`
    )
    .join("\n\n");
}

function uniqueSources(chunks: RetrievedChunk[]) {
  const seen = new Set<string>();
  const res: Array<{ documentName: string; pageNumber: number; score?: number }> = [];
  for (const c of chunks) {
    const k = `${c.documentName}::${c.pageNumber}`;
    if (!seen.has(k)) {
      seen.add(k);
      res.push({ documentName: c.documentName, pageNumber: c.pageNumber, score: c.score });
    }
  }
  return res;
}

// ============================================================================
// NODE 1: TASK ANALYSER (+ RESEARCH PLANNING)
// ============================================================================
async function nodeTaskAnalyser(state: AgentTaskState): Promise<TaskAnalysisOutput> {
  const t0 = Date.now();
  updateStage(state, "task_analysis", {
    status: "running",
    startedAt: new Date().toISOString(),
    description: "Inspecting task intent and classifying research workflow",
  });

  const docs = vectorStore.listDocuments();
  const activeDocs =
    state.selectedDocumentIds.length > 0
      ? docs.filter((d) => state.selectedDocumentIds.includes(d.documentId))
      : docs;

  const docCatalog = activeDocs
    .map((d) => `- ${d.documentName} (${d.fileType.toUpperCase()}, ${d.totalPages} pages, ${d.chunkCount} chunks)`)
    .join("\n");

  const ai = getGeminiClient();
  const response = await withRetry(() =>
    ai.models.generateContent({
      model: GEMINI_TEXT_MODEL,
      contents: `Available Indexed Documents:\n${docCatalog || "None"}\n\nUser Research Task:\n${state.query}`,
      config: {
        systemInstruction: TASK_ANALYSIS_SYSTEM_PROMPT,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            category: {
              type: Type.STRING,
              enum: ["comparison", "extraction", "numerical", "contradiction", "report", "qa"],
            },
            steps: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            requiresRetrieval: { type: Type.BOOLEAN },
            requiresTools: { type: Type.BOOLEAN },
            requiresComparison: { type: Type.BOOLEAN },
            retrievalQueries: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            reasoning: { type: Type.STRING },
          },
          required: [
            "category",
            "steps",
            "requiresRetrieval",
            "requiresTools",
            "requiresComparison",
            "retrievalQueries",
            "reasoning",
          ],
        },
      },
    })
  );

  const parsed = JSON.parse((response.text ?? "{}").trim()) as TaskAnalysisOutput;
  if (!parsed.retrievalQueries || parsed.retrievalQueries.length === 0) {
    parsed.retrievalQueries = [state.query];
  }

  const t1 = Date.now();
  updateStage(state, "task_analysis", {
    status: "completed",
    completedAt: new Date().toISOString(),
    durationMs: t1 - t0,
    description: `Classified as "${parsed.category}" task (${parsed.steps.length} planned steps)`,
  });

  // Record Research Planning stage immediately from the structured plan produced
  updateStage(state, "research_planning", {
    status: "running",
    startedAt: new Date().toISOString(),
    description: "Finalizing multi-query retrieval & tool invocation plan",
  });

  const planStepsSummary = parsed.steps.slice(0, 3).join(" -> ");
  updateStage(state, "research_planning", {
    status: "completed",
    completedAt: new Date().toISOString(),
    durationMs: Math.max(12, Date.now() - t1),
    description: `${parsed.retrievalQueries.length} search queries planned: ${planStepsSummary}`,
  });

  return parsed;
}

// ============================================================================
// NODE 2: RETRIEVAL AGENT
// ============================================================================
async function nodeRetrievalAgent(
  state: AgentTaskState,
  queries: string[],
  topKPerQuery = 5
): Promise<RetrievedChunk[]> {
  const t0 = Date.now();
  updateStage(state, "document_retrieval", {
    status: "running",
    startedAt: state.stages.find((s) => s.key === "document_retrieval")?.startedAt ?? new Date().toISOString(),
    description: `Searching vector store (iteration ${state.iteration}) with ${queries.length} queries`,
  });

  const merged = new Map<string, RetrievedChunk>();
  for (const existing of state.retrievedChunks) {
    merged.set(existing.chunkId, existing);
  }

  for (const q of queries) {
    const hits = await vectorStore.search(
      q,
      topKPerQuery,
      state.selectedDocumentIds.length > 0 ? state.selectedDocumentIds : undefined
    );
    for (const hit of hits) {
      const prev = merged.get(hit.chunkId);
      if (!prev || hit.score > prev.score) {
        merged.set(hit.chunkId, hit);
      }
    }
  }

  const ranked = [...merged.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 14);

  const sources = uniqueSources(ranked);
  updateStage(state, "document_retrieval", {
    status: "completed",
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    description: `Retrieved ${ranked.length} unique chunks across ${sources.length} document-page references`,
    sources,
  });

  return ranked;
}

// ============================================================================
// NODE 3: ANALYSIS AGENT
// ============================================================================
async function nodeAnalysisAgent(state: AgentTaskState): Promise<AnalysisOutput> {
  const t0 = Date.now();
  updateStage(state, "information_analysis", {
    status: "running",
    startedAt: new Date().toISOString(),
    description: "Interpreting evidence, comparing claims, and selecting deterministic tools",
    sources: uniqueSources(state.retrievedChunks),
  });

  if (state.retrievedChunks.length === 0) {
    const emptyAnalysis: AnalysisOutput = {
      findings: [],
      similarities: [],
      differences: [],
      contradictions: [],
      requestedTools: [],
    };
    updateStage(state, "information_analysis", {
      status: "completed",
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      description: "No matching document excerpts available to analyze",
    });
    return emptyAnalysis;
  }

  const ai = getGeminiClient();
  const prompt = `User Research Task:
${state.query}

Task Plan Category: ${state.taskAnalysis?.category ?? "qa"}
Planned Steps: ${(state.taskAnalysis?.steps ?? []).join("; ")}

Retrieved Document Excerpts:
${formatChunksForPrompt(state.retrievedChunks)}`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: GEMINI_TEXT_MODEL,
      contents: prompt,
      config: {
        systemInstruction: ANALYSIS_AND_TOOL_PLAN_PROMPT,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            findings: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  claim: { type: Type.STRING },
                  kind: { type: Type.STRING, enum: ["fact", "interpretation"] },
                  citations: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        documentName: { type: Type.STRING },
                        pageNumber: { type: Type.INTEGER },
                      },
                      required: ["documentName", "pageNumber"],
                    },
                  },
                },
                required: ["claim", "kind", "citations"],
              },
            },
            similarities: { type: Type.ARRAY, items: { type: Type.STRING } },
            differences: { type: Type.ARRAY, items: { type: Type.STRING } },
            contradictions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  topic: { type: Type.STRING },
                  statementA: { type: Type.STRING },
                  sourceA: {
                    type: Type.OBJECT,
                    properties: {
                      documentName: { type: Type.STRING },
                      pageNumber: { type: Type.INTEGER },
                    },
                    required: ["documentName", "pageNumber"],
                  },
                  statementB: { type: Type.STRING },
                  sourceB: {
                    type: Type.OBJECT,
                    properties: {
                      documentName: { type: Type.STRING },
                      pageNumber: { type: Type.INTEGER },
                    },
                    required: ["documentName", "pageNumber"],
                  },
                  severity: { type: Type.STRING, enum: ["high", "medium", "low"] },
                },
                required: ["topic", "statementA", "sourceA", "statementB", "sourceB", "severity"],
              },
            },
            requestedTools: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  tool: {
                    type: Type.STRING,
                    enum: ["calculator", "data_analysis", "document_comparison", "summary", "retrieval"],
                  },
                  purpose: { type: Type.STRING },
                  expression: { type: Type.STRING },
                  unit: { type: Type.STRING },
                  recordsJson: {
                    type: Type.STRING,
                    description:
                      'JSON string array for data_analysis, e.g. [{"label":"NovaCloud","value":142.5,"source":"doc.pdf p.2"}]',
                  },
                  dimensions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  documentName: { type: Type.STRING },
                  query: { type: Type.STRING },
                },
                required: ["tool", "purpose"],
              },
            },
          },
          required: ["findings", "similarities", "differences", "contradictions", "requestedTools"],
        },
      },
    })
  );

  const raw = JSON.parse((response.text ?? "{}").trim()) as {
    findings: AnalysisOutput["findings"];
    similarities: string[];
    differences: string[];
    contradictions: AnalysisOutput["contradictions"];
    requestedTools: Array<{
      tool: ToolCallRequest["tool"];
      purpose: string;
      expression?: string;
      unit?: string;
      recordsJson?: string;
      dimensions?: string[];
      documentName?: string;
      query?: string;
    }>;
  };

  const normalizedTools: ToolCallRequest[] = (raw.requestedTools ?? []).map((t) => {
    const args: Record<string, unknown> = {};
    if (t.tool === "calculator") {
      args.expression = t.expression ?? "";
      if (t.unit) args.unit = t.unit;
    } else if (t.tool === "data_analysis") {
      try {
        args.records = t.recordsJson ? JSON.parse(t.recordsJson) : [];
      } catch {
        args.records = [];
      }
    } else if (t.tool === "document_comparison") {
      args.dimensions = t.dimensions ?? ["Key Metrics", "Policy Terms"];
    } else if (t.tool === "summary") {
      if (t.documentName) args.documentName = t.documentName;
    } else if (t.tool === "retrieval") {
      args.query = t.query ?? state.query;
    }
    return {
      tool: t.tool,
      purpose: t.purpose,
      arguments: args,
    };
  });

  const analysis: AnalysisOutput = {
    findings: raw.findings ?? [],
    similarities: raw.similarities ?? [],
    differences: raw.differences ?? [],
    contradictions: raw.contradictions ?? [],
    requestedTools: normalizedTools,
  };

  updateStage(state, "information_analysis", {
    status: "completed",
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    description: `Extracted ${analysis.findings.length} findings, ${analysis.contradictions.length} contradictions, ${analysis.requestedTools.length} tool actions`,
    sources: uniqueSources(state.retrievedChunks),
  });

  return analysis;
}

// ============================================================================
// NODE 4: CONDITIONAL TOOL EXECUTION NODE
// ============================================================================
async function nodeToolExecution(
  state: AgentTaskState,
  requests: ToolCallRequest[]
): Promise<void> {
  const t0 = Date.now();
  if (requests.length === 0) {
    updateStage(state, "tool_execution", {
      status: "skipped",
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      durationMs: 0,
      description: "No external calculation or structured analysis tools required",
    });
    return;
  }

  updateStage(state, "tool_execution", {
    status: "running",
    startedAt: new Date().toISOString(),
    description: `Executing ${requests.length} tool(s): ${requests.map((r) => r.tool).join(", ")}`,
  });

  for (const req of requests) {
    const result = await executeTool(req, state.retrievedChunks);
    state.toolResults.push(result);
    // If retrieval tool brought back extra chunks, merge them into context
    if (
      result.tool === "retrieval" &&
      result.status === "completed" &&
      result.output &&
      typeof result.output === "object" &&
      "rawChunks" in result.output
    ) {
      const extra = (result.output as { rawChunks?: RetrievedChunk[] }).rawChunks ?? [];
      const existingIds = new Set(state.retrievedChunks.map((c) => c.chunkId));
      for (const ch of extra) {
        if (!existingIds.has(ch.chunkId)) {
          state.retrievedChunks.push(ch);
          existingIds.add(ch.chunkId);
        }
      }
    }
    emitState(state);
  }

  const succeeded = state.toolResults.filter((r) => r.status === "completed").length;
  updateStage(state, "tool_execution", {
    status: succeeded > 0 || state.toolResults.length === 0 ? "completed" : "failed",
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    description: `Executed ${state.toolResults.length} tool call(s) (${succeeded} succeeded)`,
    sources: uniqueSources(state.retrievedChunks),
  });
}

// ============================================================================
// NODE 5: VERIFICATION NODE (WITH CITATION VALIDATION + RETRY ROUTING)
// ============================================================================
async function nodeVerification(state: AgentTaskState): Promise<VerificationOutput> {
  const t0 = Date.now();
  updateStage(state, "evidence_verification", {
    status: "running",
    startedAt: new Date().toISOString(),
    description: `Auditing claims, citations, and calculations (pass ${state.iteration})`,
    sources: uniqueSources(state.retrievedChunks),
  });

  // Deterministic citation existence check against actual retrieved chunks
  const validSourceKeys = new Set(
    state.retrievedChunks.map((c) => `${c.documentName.toLowerCase()}::${c.pageNumber}`)
  );

  let totalCitations = 0;
  let validCitations = 0;
  for (const finding of state.analysis?.findings ?? []) {
    for (const cit of finding.citations) {
      totalCitations += 1;
      if (validSourceKeys.has(`${cit.documentName.toLowerCase()}::${cit.pageNumber}`)) {
        validCitations += 1;
      }
    }
  }
  const deterministicCitationRate =
    totalCitations > 0 ? Number((validCitations / totalCitations).toFixed(4)) : 1;

  const ai = getGeminiClient();
  const prompt = `User Query: ${state.query}
Current Iteration: ${state.iteration} of ${state.maxIterations}
Indexed Documents in Corpus: ${vectorStore
    .listDocuments()
    .map((d) => d.documentName)
    .join(", ")}

Analysis Findings:
${JSON.stringify(state.analysis ?? {}, null, 2)}

Tool Execution Results:
${JSON.stringify(
  state.toolResults.map((r) => ({
    tool: r.tool,
    purpose: r.purpose,
    status: r.status,
    output: r.tool === "retrieval" ? "(chunks merged into evidence)" : r.output,
    error: r.error,
  })),
  null,
  2
)}

Retrieved Evidence Excerpts:
${formatChunksForPrompt(state.retrievedChunks)}`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: GEMINI_TEXT_MODEL,
      contents: prompt,
      config: {
        systemInstruction: VERIFICATION_SYSTEM_PROMPT,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            isSufficient: { type: Type.BOOLEAN },
            verifiedClaimsCount: { type: Type.INTEGER },
            unsupportedClaims: { type: Type.ARRAY, items: { type: Type.STRING } },
            calculationChecks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  label: { type: Type.STRING },
                  verified: { type: Type.BOOLEAN },
                  note: { type: Type.STRING },
                },
                required: ["label", "verified", "note"],
              },
            },
            missingEvidence: { type: Type.ARRAY, items: { type: Type.STRING } },
            revisedQueries: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: [
            "isSufficient",
            "verifiedClaimsCount",
            "unsupportedClaims",
            "calculationChecks",
            "missingEvidence",
            "revisedQueries",
          ],
        },
      },
    })
  );

  const parsed = JSON.parse((response.text ?? "{}").trim()) as Omit<
    VerificationOutput,
    "citationValidityRate"
  >;

  // If evidence is insufficient and we can still retry, generate targeted revised queries
  if (!parsed.isSufficient && state.iteration < state.maxIterations && (!parsed.revisedQueries || parsed.revisedQueries.length === 0)) {
    const rqResp = await withRetry(() =>
      ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: `Original Query: ${state.query}\nMissing Evidence: ${parsed.missingEvidence.join("; ")}`,
        config: {
          systemInstruction: RETRIEVAL_QUERY_PROMPT,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              queries: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ["queries"],
          },
        },
      })
    );
    const rqJson = JSON.parse((rqResp.text ?? "{}").trim()) as { queries?: string[] };
    parsed.revisedQueries = rqJson.queries ?? [];
  }

  const verification: VerificationOutput = {
    ...parsed,
    citationValidityRate: deterministicCitationRate,
  };

  const willRetry = !verification.isSufficient && state.iteration < state.maxIterations && verification.revisedQueries.length > 0;
  updateStage(state, "evidence_verification", {
    status: "completed",
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    description: willRetry
      ? `Evidence incomplete; routing back to retrieval (${verification.revisedQueries.length} revised queries)`
      : `Verified ${verification.verifiedClaimsCount} claims · Citation validity ${(verification.citationValidityRate * 100).toFixed(0)}%`,
    sources: uniqueSources(state.retrievedChunks),
  });

  return verification;
}

// ============================================================================
// NODE 6: RESPONSE GENERATION NODE
// ============================================================================
async function nodeResponseGeneration(state: AgentTaskState): Promise<FinalResearchReport> {
  const t0 = Date.now();
  updateStage(state, "final_response", {
    status: "running",
    startedAt: new Date().toISOString(),
    description: "Synthesizing grounded final research report with citations",
    sources: uniqueSources(state.retrievedChunks),
  });

  const ai = getGeminiClient();
  const prompt = `User Research Task:
${state.query}

Task Classification: ${state.taskAnalysis?.category ?? "qa"}
Verified Analysis Findings:
${JSON.stringify(state.analysis ?? {}, null, 2)}

Tool Execution Outputs:
${JSON.stringify(
  state.toolResults.map((r) => ({
    tool: r.tool,
    purpose: r.purpose,
    status: r.status,
    output: r.tool === "retrieval" ? "(chunks included in excerpts)" : r.output,
  })),
  null,
  2
)}

Verification Audit:
${JSON.stringify(state.verification ?? {}, null, 2)}

Retrieved Evidence Excerpts:
${formatChunksForPrompt(state.retrievedChunks)}`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: GEMINI_TEXT_MODEL,
      contents: prompt,
      config: {
        systemInstruction: RESPONSE_GENERATION_SYSTEM_PROMPT,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answerMarkdown: { type: Type.STRING },
            executiveSummary: { type: Type.STRING },
            keyFindings: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  finding: { type: Type.STRING },
                  evidenceType: {
                    type: Type.STRING,
                    enum: ["direct_fact", "computed_metric", "synthesis"],
                  },
                  citations: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        documentName: { type: Type.STRING },
                        pageNumber: { type: Type.INTEGER },
                      },
                      required: ["documentName", "pageNumber"],
                    },
                  },
                },
                required: ["finding", "evidenceType", "citations"],
              },
            },
            comparisons: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  dimension: { type: Type.STRING },
                  valuesByDocument: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        documentName: { type: Type.STRING },
                        value: { type: Type.STRING },
                        pageNumber: { type: Type.INTEGER },
                      },
                      required: ["documentName", "value"],
                    },
                  },
                },
                required: ["dimension", "valuesByDocument"],
              },
            },
            calculations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  metric: { type: Type.STRING },
                  formula: { type: Type.STRING },
                  result: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                  sources: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        documentName: { type: Type.STRING },
                        pageNumber: { type: Type.INTEGER },
                      },
                      required: ["documentName", "pageNumber"],
                    },
                  },
                },
                required: ["metric", "formula", "result", "explanation", "sources"],
              },
            },
            contradictions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  topic: { type: Type.STRING },
                  details: { type: Type.STRING },
                  sources: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        documentName: { type: Type.STRING },
                        pageNumber: { type: Type.INTEGER },
                      },
                      required: ["documentName", "pageNumber"],
                    },
                  },
                },
                required: ["topic", "details", "sources"],
              },
            },
            missingInformation: { type: Type.ARRAY, items: { type: Type.STRING } },
            limitations: { type: Type.STRING },
            conclusion: { type: Type.STRING },
          },
          required: [
            "answerMarkdown",
            "executiveSummary",
            "keyFindings",
            "comparisons",
            "calculations",
            "contradictions",
            "missingInformation",
            "limitations",
            "conclusion",
          ],
        },
      },
    })
  );

  const generated = JSON.parse((response.text ?? "{}").trim()) as Omit<
    FinalResearchReport,
    "citations"
  >;

  const citations = state.retrievedChunks.slice(0, 10).map((c) => ({
    documentName: c.documentName,
    pageNumber: c.pageNumber,
    excerpt: c.text.slice(0, 260),
    relevanceScore: c.score,
  }));

  const report: FinalResearchReport = {
    ...generated,
    citations,
  };

  updateStage(state, "final_response", {
    status: "completed",
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    description: `Generated structured report with ${report.keyFindings.length} findings and ${citations.length} page citations`,
    sources: uniqueSources(state.retrievedChunks),
  });

  return report;
}

// ============================================================================
// STATEFUL GRAPH ORCHESTRATOR (CONDITIONAL EDGES & VERIFICATION RETRY LOOP)
// ============================================================================
export function createResearchTask(
  query: string,
  selectedDocumentIds: string[] = [],
  sessionId?: string
): AgentTaskState {
  const now = new Date().toISOString();
  const taskId = `task_${crypto.randomBytes(6).toString("hex")}`;
  const state: AgentTaskState = {
    taskId,
    sessionId: sessionId || `session_${crypto.randomBytes(4).toString("hex")}`,
    query: query.trim(),
    selectedDocumentIds,
    status: "queued",
    iteration: 1,
    maxIterations: MAX_AGENT_ITERATIONS,
    stages: createInitialStages(),
    retrievedChunks: [],
    toolResults: [],
    createdAt: now,
    updatedAt: now,
  };
  emitState(state);
  return state;
}

export async function runAgentGraph(state: AgentTaskState): Promise<AgentTaskState> {
  const workflowStart = Date.now();
  try {
    state.status = "running";
    emitState(state);

    // Check document availability
    const docs = vectorStore.listDocuments();
    if (docs.length === 0) {
      throw new Error(
        "No documents are indexed in the knowledge base. Upload documents or load the sample corpus first."
      );
    }

    // 1. TASK ANALYSER + PLANNING
    const taskAnalysis = await nodeTaskAnalyser(state);
    state.taskAnalysis = taskAnalysis;
    emitState(state);

    // Conditional loop: RETRIEVAL -> ANALYSIS -> [TOOLS?] -> VERIFICATION -> [SUFFICIENT?]
    let queries = taskAnalysis.retrievalQueries;
    let shouldContinueLoop = true;

    while (shouldContinueLoop) {
      // 2. RETRIEVAL AGENT
      state.retrievedChunks = await nodeRetrievalAgent(state, queries);
      emitState(state);

      // 3. ANALYSIS AGENT
      state.analysis = await nodeAnalysisAgent(state);
      emitState(state);

      // 4. CONDITIONAL EDGE: Does task require tools?
      const needsTools =
        state.analysis.requestedTools.length > 0 ||
        (taskAnalysis.requiresComparison &&
          state.retrievedChunks.length > 1 &&
          state.toolResults.every((r) => r.tool !== "document_comparison"));

      const toolRequests = [...state.analysis.requestedTools];
      if (
        taskAnalysis.requiresComparison &&
        !toolRequests.some((t) => t.tool === "document_comparison") &&
        state.toolResults.every((r) => r.tool !== "document_comparison")
      ) {
        toolRequests.push({
          tool: "document_comparison",
          purpose: "Build structured cross-document evidence matrix",
          arguments: { dimensions: ["Revenue & Scale", "Operations & Margins", "Risks & Policy"] },
        });
      }

      if (needsTools && toolRequests.length > 0) {
        await nodeToolExecution(state, toolRequests);
      } else {
        await nodeToolExecution(state, []);
      }

      // 5. VERIFICATION NODE
      state.verification = await nodeVerification(state);
      emitState(state);

      // Conditional Edge: Is evidence sufficient or maxIterations reached?
      const needsRetry =
        !state.verification.isSufficient &&
        state.iteration < state.maxIterations &&
        state.verification.revisedQueries.length > 0;

      if (needsRetry) {
        state.iteration += 1;
        queries = state.verification.revisedQueries;
      } else {
        shouldContinueLoop = false;
      }
    }

    // 6. RESPONSE GENERATION NODE
    state.report = await nodeResponseGeneration(state);
    state.status = "completed";
    state.totalDurationMs = Date.now() - workflowStart;
    emitState(state);
    saveSession(state);
    return state;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    state.status = "failed";
    state.error = message;
    state.totalDurationMs = Date.now() - workflowStart;
    const runningStage = state.stages.find((s) => s.status === "running");
    if (runningStage) {
      runningStage.status = "failed";
      runningStage.error = message;
      runningStage.completedAt = new Date().toISOString();
    }
    emitState(state);
    saveSession(state);
    return state;
  }
}

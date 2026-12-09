export type StageKey =
  | "task_analysis"
  | "research_planning"
  | "document_retrieval"
  | "information_analysis"
  | "tool_execution"
  | "evidence_verification"
  | "final_response";

export type StageStatus = "pending" | "running" | "completed" | "failed" | "skipped";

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

export interface WorkflowStageState {
  key: StageKey;
  label: string;
  status: StageStatus;
  description: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  sources: Array<{ documentName: string; pageNumber: number; score?: number }>;
  error?: string;
}

export interface ToolCallResult {
  tool: "calculator" | "data_analysis" | "document_comparison" | "summary" | "retrieval";
  purpose: string;
  arguments: Record<string, unknown>;
  status: "completed" | "failed";
  output: unknown;
  durationMs: number;
  error?: string;
}

export interface FinalResearchReport {
  answerMarkdown: string;
  executiveSummary: string;
  keyFindings: Array<{
    finding: string;
    citations: Array<{ documentName: string; pageNumber: number }>;
    evidenceType: "direct_fact" | "computed_metric" | "synthesis";
  }>;
  comparisons: Array<{
    dimension: string;
    valuesByDocument: Array<{
      documentName: string;
      value: string;
      pageNumber: number | null;
    }>;
  }>;
  calculations: Array<{
    metric: string;
    formula: string;
    result: string;
    explanation: string;
    sources: Array<{ documentName: string; pageNumber: number }>;
  }>;
  contradictions: Array<{
    topic: string;
    details: string;
    sources: Array<{ documentName: string; pageNumber: number }>;
  }>;
  missingInformation: string[];
  citations: Array<{
    documentName: string;
    pageNumber: number;
    excerpt: string;
    relevanceScore: number;
  }>;
  limitations: string;
  conclusion: string;
}

export interface AgentTaskState {
  taskId: string;
  sessionId: string;
  query: string;
  selectedDocumentIds: string[];
  status: "queued" | "running" | "completed" | "failed";
  iteration: number;
  maxIterations: number;
  stages: WorkflowStageState[];
  taskAnalysis?: {
    category: string;
    steps: string[];
    requiresRetrieval: boolean;
    requiresTools: boolean;
    requiresComparison: boolean;
    retrievalQueries: string[];
    reasoning: string;
  };
  retrievedChunks: Array<{
    chunkId: string;
    documentId: string;
    documentName: string;
    pageNumber: number;
    text: string;
    score: number;
  }>;
  toolResults: ToolCallResult[];
  verification?: {
    isSufficient: boolean;
    verifiedClaimsCount: number;
    unsupportedClaims: string[];
    missingEvidence: string[];
    citationValidityRate: number;
  };
  report?: FinalResearchReport;
  totalDurationMs?: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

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

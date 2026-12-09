import type { RetrievedChunk } from "../rag/vectorStore.ts";
import type { ToolCallRequest, ToolCallResult } from "./tools.ts";

export type StageKey =
  | "task_analysis"
  | "research_planning"
  | "document_retrieval"
  | "information_analysis"
  | "tool_execution"
  | "evidence_verification"
  | "final_response";

export type StageStatus = "pending" | "running" | "completed" | "failed" | "skipped";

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

export interface TaskAnalysisOutput {
  category: "comparison" | "extraction" | "numerical" | "contradiction" | "report" | "qa";
  steps: string[];
  requiresRetrieval: boolean;
  requiresTools: boolean;
  requiresComparison: boolean;
  retrievalQueries: string[];
  reasoning: string;
}

export interface AnalysisOutput {
  findings: Array<{
    claim: string;
    citations: Array<{ documentName: string; pageNumber: number }>;
    kind: "fact" | "interpretation";
  }>;
  similarities: string[];
  differences: string[];
  contradictions: Array<{
    topic: string;
    statementA: string;
    sourceA: { documentName: string; pageNumber: number };
    statementB: string;
    sourceB: { documentName: string; pageNumber: number };
    severity: "high" | "medium" | "low";
  }>;
  requestedTools: ToolCallRequest[];
}

export interface VerificationOutput {
  isSufficient: boolean;
  verifiedClaimsCount: number;
  unsupportedClaims: string[];
  calculationChecks: Array<{
    label: string;
    verified: boolean;
    note: string;
  }>;
  missingEvidence: string[];
  revisedQueries: string[];
  citationValidityRate: number;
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
  taskAnalysis?: TaskAnalysisOutput;
  retrievedChunks: RetrievedChunk[];
  analysis?: AnalysisOutput;
  toolResults: ToolCallResult[];
  verification?: VerificationOutput;
  report?: FinalResearchReport;
  totalDurationMs?: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export function createInitialStages(): WorkflowStageState[] {
  return [
    {
      key: "task_analysis",
      label: "Task Analysis",
      status: "pending",
      description: "Classify request intent and decompose research objective",
      sources: [],
    },
    {
      key: "research_planning",
      label: "Research Planning",
      status: "pending",
      description: "Formulate execution steps, tool strategy, and search queries",
      sources: [],
    },
    {
      key: "document_retrieval",
      label: "Document Retrieval",
      status: "pending",
      description: "Query vector database and rank page-referenced excerpts",
      sources: [],
    },
    {
      key: "information_analysis",
      label: "Information Analysis",
      status: "pending",
      description: "Extract facts, cross-document comparisons, and contradictions",
      sources: [],
    },
    {
      key: "tool_execution",
      label: "Tool Execution",
      status: "pending",
      description: "Run deterministic calculator, data analysis, and comparison tools",
      sources: [],
    },
    {
      key: "evidence_verification",
      label: "Evidence Verification",
      status: "pending",
      description: "Verify claims, arithmetic, and citations against retrieved pages",
      sources: [],
    },
    {
      key: "final_response",
      label: "Final Response",
      status: "pending",
      description: "Synthesize structured research report with inline citations",
      sources: [],
    },
  ];
}

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BarChart3,
  BookOpen,
  Clock,
  Eraser,
  FileSearch,
  FolderOpen,
  Loader2,
  Play,
  Plus,
  Settings,
} from "lucide-react";
import type { AgentTaskState, DocumentRecord } from "./types";
import { DocumentManager } from "./components/DocumentManager";
import { AgentVisualizer } from "./components/AgentVisualizer";
import { ResultsPanel } from "./components/ResultsPanel";
import { EvaluationView } from "./components/EvaluationView";

type NavTab = "workspace" | "library" | "history" | "evaluation" | "settings";

const EXAMPLE_PROMPTS = [
  {
    label: "Compare 3 Company Reports",
    prompt:
      "Compare the FY2025 revenue, operating margin, R&D spend percentage, and Net Revenue Retention (NRR) across NovaCloud, VertexAI Systems, and Meridian FinTech. Calculate the combined infrastructure spend and average NRR.",
  },
  {
    label: "Find Policy Contradictions",
    prompt:
      "Identify all contradictions between Corporate_Remote_Work_Security_Policy_v2.1.txt and Enterprise_AI_Data_Governance_Policy_2025.txt regarding third-party LLM usage, international remote work duration, and password rotation.",
  },
  {
    label: "Numerical Revenue Delta",
    prompt:
      "Calculate the exact FY2025 revenue difference and percentage spread between Meridian FinTech and VertexAI Systems, and determine total combined headcount across all three companies.",
  },
  {
    label: "Missing Evidence Test",
    prompt:
      "What was NovaCloud Infrastructure Inc.'s Q4 2025 cash dividend per share and stock ticker symbol?",
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>("workspace");
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([]);
  const [sessions, setSessions] = useState<AgentTaskState[]>([]);
  const [currentTask, setCurrentTask] = useState<AgentTaskState | null>(null);
  const [query, setQuery] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Settings
  const [chunkSize, setChunkSize] = useState(900);
  const [chunkOverlap, setChunkOverlap] = useState(150);

  const eventSourceRef = useRef<EventSource | null>(null);

  const fetchDocuments = useCallback(async () => {
    const res = await fetch("/api/documents");
    if (res.ok) {
      const data = (await res.json()) as { documents: DocumentRecord[] };
      setDocuments(data.documents || []);
    }
  }, []);

  const fetchSessions = useCallback(async () => {
    const res = await fetch("/api/sessions");
    if (res.ok) {
      const data = (await res.json()) as { sessions: AgentTaskState[] };
      setSessions(data.sessions || []);
    }
  }, []);

  useEffect(() => {
    void fetchDocuments();
    void fetchSessions();
    return () => {
      eventSourceRef.current?.close();
    };
  }, [fetchDocuments, fetchSessions]);

  const handleToggleSelect = (id: string) => {
    setSelectedDocumentIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectAll = () => {
    if (selectedDocumentIds.length === documents.length) {
      setSelectedDocumentIds([]);
    } else {
      setSelectedDocumentIds(documents.map((d) => d.documentId));
    }
  };

  const handleNewSession = () => {
    eventSourceRef.current?.close();
    setCurrentTask(null);
    setQuery("");
    setError(null);
    setActiveTab("workspace");
  };

  const handleExecuteResearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!query.trim()) {
      setError("Please enter a research question or instruction.");
      return;
    }
    if (documents.length === 0) {
      setError("Upload at least one document or load the sample corpus before running research.");
      return;
    }

    setError(null);
    setIsSubmitting(true);
    eventSourceRef.current?.close();

    try {
      const res = await fetch("/api/agent/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: query.trim(),
          documentIds: selectedDocumentIds,
        }),
      });
      const data = (await res.json()) as {
        taskId?: string;
        task?: AgentTaskState;
        error?: string;
      };
      if (!res.ok || !data.taskId) {
        throw new Error(data.error || "Failed to start agent execution.");
      }

      if (data.task) setCurrentTask(data.task);

      // Subscribe to live backend SSE stream
      const es = new EventSource(`/api/agent/stream/${encodeURIComponent(data.taskId)}`);
      eventSourceRef.current = es;

      es.onmessage = (event) => {
        try {
          const updated = JSON.parse(event.data) as AgentTaskState;
          setCurrentTask(updated);
          if (updated.status === "completed" || updated.status === "failed") {
            es.close();
            setIsSubmitting(false);
            void fetchSessions();
          }
        } catch {
          // Ignore malformed chunk
        }
      };

      es.onerror = () => {
        es.close();
        // Fallback single poll to capture terminal state
        void (async () => {
          const poll = await fetch(`/api/agent/status/${encodeURIComponent(data.taskId!)}`);
          if (poll.ok) {
            const latest = (await poll.json()) as AgentTaskState;
            setCurrentTask(latest);
          }
          setIsSubmitting(false);
          void fetchSessions();
        })();
      };
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setIsSubmitting(false);
    }
  };

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: "workspace", label: "Research Workspace", icon: <FileSearch className="w-4 h-4" /> },
    { id: "library", label: "Document Library", icon: <FolderOpen className="w-4 h-4" /> },
    { id: "history", label: "Execution History", icon: <Clock className="w-4 h-4" /> },
    { id: "evaluation", label: "Evaluation Suite", icon: <BarChart3 className="w-4 h-4" /> },
    { id: "settings", label: "Settings", icon: <Settings className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Left Sidebar Navigation */}
      <aside className="w-64 bg-white border-r border-slate-200 hidden lg:flex flex-col shrink-0">
        <div className="px-5 py-5 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <svg
              className="w-6 h-6 text-blue-700 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <rect x="3" y="3" width="18" height="18" rx="3" />
              <path d="M7 8h10M7 12h6M7 16h8" />
            </svg>
            <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
              ResearchGraph
            </span>
          </div>
        </div>

        <div className="p-4">
          <button
            type="button"
            onClick={handleNewSession}
            className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Research Session
          </button>
        </div>

        <nav className="px-3 space-y-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? "bg-blue-50 text-blue-800"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Compact Sidebar History */}
        <div className="mt-6 px-4 pt-4 border-t border-slate-100 flex-1 overflow-y-auto">
          <div className="text-xs font-semibold text-slate-500 mb-2">
            Recent Executions ({sessions.length})
          </div>
          {sessions.length === 0 ? (
            <p className="text-xs text-slate-400">No saved runs yet.</p>
          ) : (
            <div className="space-y-1.5">
              {sessions.slice(0, 8).map((s) => (
                <button
                  key={s.taskId}
                  type="button"
                  onClick={() => {
                    setCurrentTask(s);
                    setQuery(s.query);
                    setActiveTab("workspace");
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-100 transition-colors"
                >
                  <div className="text-xs font-medium text-slate-800 truncate">
                    {s.query}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5 font-mono">
                    <span className="capitalize">{s.status}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {s.totalDurationMs !== undefined
                        ? `${(s.totalDurationMs / 1000).toFixed(1)}s`
                        : "—"}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Mobile/Tablet Nav */}
        <div className="lg:hidden bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-4 overflow-x-auto">
          <span className="text-sm font-bold text-slate-900 whitespace-nowrap shrink-0">
            ResearchGraph
          </span>
          <div className="flex items-center gap-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                  activeTab === item.id
                    ? "bg-blue-50 text-blue-800"
                    : "text-slate-600"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8 space-y-6">
          {/* Page Header */}
          <header className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                Agentic Document Research Assistant
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                Upload documents. Assign research tasks. Get evidence-backed insights.
              </p>
            </div>
            <div className="text-xs text-slate-500 flex items-center gap-2 font-mono tabular-nums">
              <span>{documents.length} docs indexed</span>
              <span aria-hidden="true">·</span>
              <span>
                {selectedDocumentIds.length === 0
                  ? "Scope: All documents"
                  : `Scope: ${selectedDocumentIds.length} selected`}
              </span>
            </div>
          </header>

          {/* WORKSPACE VIEW */}
          {activeTab === "workspace" && (
            <div className="space-y-6">
              <DocumentManager
                documents={documents}
                selectedDocumentIds={selectedDocumentIds}
                onToggleSelect={handleToggleSelect}
                onSelectAll={handleSelectAll}
                onDocumentsChanged={fetchDocuments}
                chunkSize={chunkSize}
                chunkOverlap={chunkOverlap}
                compact
              />

              {/* Research Task Input Panel */}
              <form
                onSubmit={handleExecuteResearch}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="research-task-input"
                    className="text-base font-semibold text-slate-900"
                  >
                    Research Task
                  </label>
                  <span className="text-xs text-slate-500">
                    Multi-step planning, vector retrieval, tool execution & verification
                  </span>
                </div>

                <textarea
                  id="research-task-input"
                  rows={4}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Assign a multi-document research task, comparison, contradiction check, or numerical calculation..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />

                {/* Example Prompts */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-500">
                    Example Research Prompts
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {EXAMPLE_PROMPTS.map((ex) => (
                      <button
                        key={ex.label}
                        type="button"
                        onClick={() => setQuery(ex.prompt)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        {ex.label}
                      </button>
                    ))}
                  </div>
                </div>

                {error && (
                  <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                    {error}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={handleNewSession}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    Clear Conversation
                  </button>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    {isSubmitting ? "Running Agent Graph..." : "Execute Research"}
                  </button>
                </div>
              </form>

              {/* Real-Time Agent Execution Visualization */}
              <AgentVisualizer task={currentTask} />

              {/* Structured Results & PDF Export */}
              {currentTask && <ResultsPanel task={currentTask} />}
            </div>
          )}

          {/* DOCUMENT LIBRARY VIEW */}
          {activeTab === "library" && (
            <DocumentManager
              documents={documents}
              selectedDocumentIds={selectedDocumentIds}
              onToggleSelect={handleToggleSelect}
              onSelectAll={handleSelectAll}
              onDocumentsChanged={fetchDocuments}
              chunkSize={chunkSize}
              chunkOverlap={chunkOverlap}
            />
          )}

          {/* EXECUTION HISTORY VIEW */}
          {activeTab === "history" && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="border-b border-slate-100 pb-4">
                <h2 className="text-base font-semibold text-slate-900">
                  Agent Execution History
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Inspect previous research tasks, stage timings, citations, and downloadable PDF reports.
                </p>
              </div>

              {sessions.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No agent executions recorded yet. Run a task in the Research Workspace to see history here.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Task ID</th>
                        <th className="py-2.5 px-3 font-semibold">Research Question</th>
                        <th className="py-2.5 px-3 font-semibold">Category</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Iterations</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Duration</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Open</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sessions.map((s) => (
                        <tr key={s.taskId} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                            {s.taskId}
                          </td>
                          <td className="py-2.5 px-3 text-slate-900 font-medium max-w-md truncate">
                            {s.query}
                          </td>
                          <td className="py-2.5 px-3 capitalize text-slate-600">
                            {s.taskAnalysis?.category ?? "—"}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-right tabular-nums text-slate-700">
                            {s.iteration}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-right tabular-nums text-slate-700">
                            {s.totalDurationMs !== undefined
                              ? `${(s.totalDurationMs / 1000).toFixed(2)}s`
                              : "—"}
                          </td>
                          <td className="py-2.5 px-3 capitalize font-medium text-slate-700">
                            {s.status}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setCurrentTask(s);
                                setQuery(s.query);
                                setActiveTab("workspace");
                              }}
                              className="text-blue-700 hover:underline font-medium whitespace-nowrap"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* EVALUATION SUITE VIEW */}
          {activeTab === "evaluation" && (
            <EvaluationView onDocumentsUpdated={fetchDocuments} />
          )}

          {/* SETTINGS & ARCHITECTURE VIEW */}
          {activeTab === "settings" && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="border-b border-slate-100 pb-4">
                <h2 className="text-base font-semibold text-slate-900">
                  Ingestion & Architecture Settings
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure chunking parameters for new uploads and inspect runtime architecture.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 max-w-2xl">
                <div>
                  <label
                    htmlFor="chunk-size"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Chunk Size (characters)
                  </label>
                  <input
                    id="chunk-size"
                    type="number"
                    min={300}
                    max={2500}
                    step={50}
                    value={chunkSize}
                    onChange={(e) => setChunkSize(Number(e.target.value) || 900)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Recommended: 700–1200 characters per chunk.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="chunk-overlap"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Chunk Overlap (characters)
                  </label>
                  <input
                    id="chunk-overlap"
                    type="number"
                    min={0}
                    max={500}
                    step={25}
                    value={chunkOverlap}
                    onChange={(e) => setChunkOverlap(Number(e.target.value) || 150)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Preserves cross-boundary sentence context.
                  </p>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <BookOpen className="w-4 h-4 text-blue-700" />
                  <span>Full-Stack Architecture & Companion Python Suite</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
                  This live preview runs on Express + Vite + TypeScript with Gemini 4 Hydrogen, Gemini Embedding 2, persistent vector retrieval, deterministic tools, and a 7-stage stateful orchestrator. The repository also includes the complete modular Python implementation (FastAPI, LangChain, LangGraph, Ollama/API configurable LLM, Sentence-Transformers, ChromaDB, PyMuPDF, python-docx, Pandas, Streamlit, Dockerfile, and pytest suite) ready for local or container deployment.
                </p>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

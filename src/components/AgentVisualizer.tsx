import React from "react";
import {
  CheckCircle2,
  Circle,
  Loader2,
  XCircle,
  SkipForward,
  Wrench,
} from "lucide-react";
import type { AgentTaskState, StageStatus } from "../types";

function StatusIndicator({ status }: { status: StageStatus }) {
  switch (status) {
    case "completed":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap shrink-0">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          Completed
        </span>
      );
    case "running":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 whitespace-nowrap shrink-0">
          <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin" />
          Running
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap shrink-0">
          <XCircle className="w-3.5 h-3.5 text-red-600" />
          Failed
        </span>
      );
    case "skipped":
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
          <SkipForward className="w-3.5 h-3.5 text-slate-400" />
          Skipped
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap shrink-0">
          <Circle className="w-3.5 h-3.5 text-slate-300" />
          Pending
        </span>
      );
  }
}

export function AgentVisualizer({ task }: { task: AgentTaskState | null }) {
  if (!task) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Agent Execution Workflow
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live stage progression, conditional tool routing, and evidence verification trace
            </p>
          </div>
        </div>
        <div className="py-8 text-center text-sm text-slate-500">
          Submit a research task to observe real-time backend state transitions across the 7 orchestration stages.
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Agent Execution Workflow
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
            <span className="font-mono">{task.taskId}</span>
            <span aria-hidden="true">·</span>
            <span>
              Iteration <span className="font-mono tabular-nums">{task.iteration}</span> of{" "}
              <span className="font-mono tabular-nums">{task.maxIterations}</span>
            </span>
            {task.taskAnalysis?.category && (
              <>
                <span aria-hidden="true">·</span>
                <span className="capitalize">Category: {task.taskAnalysis.category}</span>
              </>
            )}
            {task.totalDurationMs !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {(task.totalDurationMs / 1000).toFixed(2)}s total
                </span>
              </>
            )}
          </div>
        </div>

        <div className="text-xs font-medium text-slate-700 font-mono uppercase tracking-wide">
          {task.status}
        </div>
      </div>

      {/* Stage Timeline Table */}
      <div className="divide-y divide-slate-100">
        {task.stages.map((stage, idx) => (
          <div key={stage.key} className="py-3.5 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3 min-w-0">
                <span className="font-mono text-xs text-slate-400 tabular-nums pt-0.5 w-5 shrink-0">
                  0{idx + 1}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-medium text-slate-900">
                      {stage.label}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    {stage.error ? stage.error : stage.description}
                  </p>
                  {stage.sources.length > 0 && (
                    <div className="text-xs text-slate-500 mt-1.5 font-mono">
                      Sources:{" "}
                      {stage.sources
                        .slice(0, 5)
                        .map((s) => `${s.documentName} (p. ${s.pageNumber})`)
                        .join(" · ")}
                      {stage.sources.length > 5 && ` · +${stage.sources.length - 5} more`}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-4 shrink-0">
                <span className="font-mono text-xs text-slate-500 tabular-nums w-16 text-right">
                  {stage.durationMs !== undefined ? `${stage.durationMs} ms` : "—"}
                </span>
                <StatusIndicator status={stage.status} />
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Deterministic Tool Executions */}
      {task.toolResults.length > 0 && (
        <div className="pt-4 border-t border-slate-200 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <Wrench className="w-3.5 h-3.5 text-blue-700" />
            <span>Executed Tools ({task.toolResults.length})</span>
          </div>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-slate-50/50">
            {task.toolResults.map((tool, i) => (
              <div key={i} className="px-3.5 py-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-medium text-slate-900">
                    <span className="font-mono text-blue-700">{tool.tool}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-slate-600 font-normal">{tool.purpose}</span>
                  </div>
                  <span className="font-mono text-slate-500 tabular-nums shrink-0">
                    {tool.status} · {tool.durationMs} ms
                  </span>
                </div>
                {tool.error ? (
                  <p className="text-red-700 font-mono mt-1">{tool.error}</p>
                ) : (
                  <p className="text-slate-600 font-mono mt-1 truncate">
                    {tool.tool === "calculator" && tool.output && typeof tool.output === "object"
                      ? `${(tool.output as { expression?: string }).expression} = ${(tool.output as { result?: number }).result}`
                      : JSON.stringify(tool.output).slice(0, 160)}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

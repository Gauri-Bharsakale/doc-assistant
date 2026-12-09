import React from "react";
import {
  AlertTriangle,
  Calculator,
  Download,
  FileText,
  Scale,
  ShieldAlert,
} from "lucide-react";
import type { AgentTaskState } from "../types";
import { MarkdownText } from "./MarkdownText";

export function ResultsPanel({ task }: { task: AgentTaskState }) {
  if (task.status === "failed") {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Research Execution Failed
            </h3>
            <p className="text-sm text-red-700 mt-1">
              {task.error || "An unexpected error occurred while running the research graph."}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!task.report) {
    return null;
  }

  const report = task.report;

  return (
    <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
      {/* Header & PDF Export */}
      <div className="p-6 flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="text-lg font-semibold text-slate-900">
            Research Report
          </h2>
          <p className="text-sm text-slate-600 mt-1 leading-relaxed">
            {report.executiveSummary}
          </p>
        </div>

        <a
          href={`/api/reports/${encodeURIComponent(task.taskId)}/pdf`}
          download={`research-report-${task.taskId}.pdf`}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Download PDF Report
        </a>
      </div>

      {/* Missing Evidence Warnings */}
      {report.missingInformation.length > 0 && (
        <div className="px-6 py-4 bg-amber-50/70">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-amber-900">
                Missing Evidence & Corpus Gaps
              </h3>
              <ul className="mt-1.5 space-y-1 text-xs text-amber-900 list-disc pl-4">
                {report.missingInformation.map((gap, i) => (
                  <li key={i}>{gap}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Main Generated Answer */}
      <div className="p-6 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">
          Synthesized Analysis
        </h3>
        <MarkdownText content={report.answerMarkdown} />
      </div>

      {/* Key Findings */}
      {report.keyFindings.length > 0 && (
        <div className="p-6 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Evidence-Backed Key Findings
          </h3>
          <div className="divide-y divide-slate-100">
            {report.keyFindings.map((item, idx) => (
              <div key={idx} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm text-slate-800 leading-relaxed">{item.finding}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="capitalize font-medium text-slate-600">
                      {item.evidenceType.replace("_", " ")}
                    </span>
                    {item.citations.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-blue-700">
                          {item.citations
                            .map((c) => `${c.documentName}, p. ${c.pageNumber}`)
                            .join(" · ")}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Document Comparison Table */}
      {report.comparisons.length > 0 && (
        <div className="p-6 space-y-3">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Cross-Document Comparison
            </h3>
          </div>
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Dimension</th>
                  {Array.from(
                    new Set(
                      report.comparisons.flatMap((c) =>
                        c.valuesByDocument.map((v) => v.documentName)
                      )
                    )
                  ).map((docName) => (
                    <th key={docName} className="py-2.5 px-3 font-semibold font-mono">
                      {docName}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.comparisons.map((row, idx) => {
                  const docCols = Array.from(
                    new Set(
                      report.comparisons.flatMap((c) =>
                        c.valuesByDocument.map((v) => v.documentName)
                      )
                    )
                  );
                  return (
                    <tr key={idx} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-medium text-slate-900">
                        {row.dimension}
                      </td>
                      {docCols.map((docName) => {
                        const cell = row.valuesByDocument.find(
                          (v) => v.documentName === docName
                        );
                        return (
                          <td key={docName} className="py-2.5 px-3 text-slate-700">
                            {cell ? (
                              <span>
                                {cell.value}
                                {cell.pageNumber ? (
                                  <span className="font-mono text-blue-700 ml-1">
                                    (p. {cell.pageNumber})
                                  </span>
                                ) : null}
                              </span>
                            ) : (
                              <span className="text-slate-400">N/A</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Verified Calculations */}
      {report.calculations.length > 0 && (
        <div className="p-6 space-y-3">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Verified Calculations
            </h3>
          </div>
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Metric</th>
                  <th className="py-2.5 px-3 font-semibold">Formula</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Result</th>
                  <th className="py-2.5 px-3 font-semibold">Explanation & Sources</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.calculations.map((calc, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-medium text-slate-900">
                      {calc.metric}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700">
                      {calc.formula}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-blue-700 text-right tabular-nums">
                      {calc.result}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      <span>{calc.explanation}</span>
                      {calc.sources.length > 0 && (
                        <span className="block font-mono text-slate-500 mt-0.5">
                          {calc.sources
                            .map((s) => `${s.documentName}, p. ${s.pageNumber}`)
                            .join(" · ")}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Identified Contradictions */}
      {report.contradictions.length > 0 && (
        <div className="p-6 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Identified Contradictions
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {report.contradictions.map((c, idx) => (
              <div key={idx} className="py-3 first:pt-0 last:pb-0">
                <div className="text-sm font-medium text-slate-900">{c.topic}</div>
                <p className="text-xs text-slate-700 mt-1 leading-relaxed">{c.details}</p>
                <div className="text-xs font-mono text-blue-700 mt-1">
                  {c.sources.map((s) => `${s.documentName}, p. ${s.pageNumber}`).join(" · ")}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Source Citations */}
      <div className="p-6 space-y-3">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-blue-700" />
          <h3 className="text-sm font-semibold text-slate-900">
            Retrieved Source Citations ({report.citations.length})
          </h3>
        </div>
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Document</th>
                <th className="py-2.5 px-3 font-semibold">Page</th>
                <th className="py-2.5 px-3 font-semibold text-right">Score</th>
                <th className="py-2.5 px-3 font-semibold">Retrieved Excerpt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.citations.map((cit, idx) => (
                <tr key={idx} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                    {cit.documentName}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-blue-700 tabular-nums whitespace-nowrap">
                    p. {cit.pageNumber}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-600 text-right tabular-nums whitespace-nowrap">
                    {cit.relevanceScore.toFixed(3)}
                  </td>
                  <td className="py-2.5 px-3 text-slate-600 leading-relaxed">
                    {cit.excerpt}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Limitations & Conclusion */}
      <div className="p-6 bg-slate-50/50 space-y-2 rounded-b-xl">
        <h3 className="text-sm font-semibold text-slate-900">Conclusion & Limitations</h3>
        <p className="text-sm text-slate-800 leading-relaxed">{report.conclusion}</p>
        <p className="text-xs text-slate-500 leading-relaxed">
          Scope Note: {report.limitations}
        </p>
      </div>
    </div>
  );
}

"""Deterministic evaluation metrics for retrieval, citations, grounding, and tools."""

from typing import Any, Dict, List


def score_case(case: Dict[str, Any], final_state: Dict[str, Any]) -> Dict[str, Any]:
    chunks = final_state.get("retrieved_chunks", [])
    report = final_state.get("report") or {}
    tools = final_state.get("tool_results", [])

    retrieved_docs = {c["document_name"] for c in chunks}
    retrieval_hit = all(d in retrieved_docs for d in case["expected_docs"])

    cited_pairs = {(c["document_name"], int(c["page_number"])) for c in report.get("citations", [])}
    citation_correct = any(
        (d, p) in cited_pairs for d in case["expected_docs"] for p in case["expected_pages"]
    )

    body_text = " ".join(
        [
            report.get("answer_markdown", ""),
            report.get("executive_summary", ""),
            report.get("conclusion", ""),
            " ".join(report.get("missing_information", [])),
        ]
    ).lower()

    if case["expect_missing"]:
        answer_correct = bool(report.get("missing_information")) or any(
            tok in body_text for tok in case["expected_tokens"]
        )
    else:
        answer_correct = all(tok.lower() in body_text for tok in case["expected_tokens"])

    tool_ok = (
        any(t.get("status") == "completed" for t in tools)
        if case["requires_tool"]
        else True
    )
    completed = final_state.get("status") == "completed" and bool(report)
    context_score = (
        sum(float(c.get("score", 0.0)) for c in chunks) / len(chunks) if chunks else 0.0
    )

    return {
        "id": case["id"],
        "category": case["category"],
        "question": case["question"],
        "retrieval_hit": retrieval_hit,
        "citation_correct": citation_correct,
        "answer_correct": answer_correct,
        "tool_executed": tool_ok,
        "task_completed": completed,
        "context_relevance": round(context_score, 4),
    }


def aggregate_metrics(results: List[Dict[str, Any]]) -> Dict[str, float]:
    n = max(1, len(results))
    return {
        "retrieval_relevance_rate": round(sum(r["retrieval_hit"] for r in results) / n, 4),
        "answer_correctness_rate": round(sum(r["answer_correct"] for r in results) / n, 4),
        "citation_correctness_rate": round(sum(r["citation_correct"] for r in results) / n, 4),
        "context_relevance_score": round(sum(r["context_relevance"] for r in results) / n, 4),
        "tool_execution_success_rate": round(sum(r["tool_executed"] for r in results) / n, 4),
        "task_completion_rate": round(sum(r["task_completed"] for r in results) / n, 4),
    }

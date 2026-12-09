"""Evaluation runner indexing sample corpus and executing the LangGraph agent."""

import uuid
from typing import Any, Dict

from agent.graph import build_research_graph
from evaluation.dataset import EVALUATION_DATASET
from evaluation.metrics import aggregate_metrics, score_case
from rag.chunking import chunk_document
from rag.ingestion import parse_document_bytes
from rag.vector_store import ChromaVectorStore
from utils.config import get_settings


def ensure_samples_indexed(store: ChromaVectorStore) -> None:
    settings = get_settings()
    for path in sorted(settings.samples_dir.glob("*.txt")):
        raw = path.read_bytes()
        parsed = parse_document_bytes(path.name, raw)
        if store.find_by_hash(parsed.content_hash):
            continue
        doc_id = f"doc_{uuid.uuid4().hex[:10]}"
        chunks = chunk_document(parsed, doc_id)
        store.add_document(
            {
                "document_id": doc_id,
                "document_name": parsed.document_name,
                "file_type": parsed.file_type,
                "file_size_bytes": parsed.file_size_bytes,
                "content_hash": parsed.content_hash,
                "total_pages": parsed.total_pages,
                "chunk_count": len(chunks),
                "status": "indexed",
                "uploaded_at": "sample",
            },
            chunks,
        )


def run_evaluation(store: ChromaVectorStore) -> Dict[str, Any]:
    ensure_samples_indexed(store)
    settings = get_settings()
    graph = build_research_graph(store)
    results = []

    for case in EVALUATION_DATASET:
        initial_state = {
            "task_id": f"eval_{case['id']}",
            "session_id": "evaluation",
            "query": case["question"],
            "selected_document_ids": [],
            "status": "running",
            "iteration": 1,
            "max_iterations": settings.max_agent_iterations,
            "stages": [
                {"key": "task_analysis", "label": "Task Analysis", "status": "pending", "description": "", "sources": []},
                {"key": "research_planning", "label": "Research Planning", "status": "pending", "description": "", "sources": []},
                {"key": "document_retrieval", "label": "Document Retrieval", "status": "pending", "description": "", "sources": []},
                {"key": "information_analysis", "label": "Information Analysis", "status": "pending", "description": "", "sources": []},
                {"key": "tool_execution", "label": "Tool Execution", "status": "pending", "description": "", "sources": []},
                {"key": "evidence_verification", "label": "Evidence Verification", "status": "pending", "description": "", "sources": []},
                {"key": "final_response", "label": "Final Response", "status": "pending", "description": "", "sources": []},
            ],
            "task_analysis": {},
            "retrieval_queries": [],
            "retrieved_chunks": [],
            "analysis": {},
            "tool_results": [],
            "verification": {},
            "report": None,
            "error": None,
        }
        final_state = graph.invoke(initial_state)
        results.append(score_case(case, final_state))

    return {
        "total_cases": len(results),
        "metrics": aggregate_metrics(results),
        "results": results,
    }

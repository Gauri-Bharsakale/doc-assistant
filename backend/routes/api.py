"""FastAPI routes for document management, agent research, sessions, and evaluation."""

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import APIRouter, BackgroundTasks, File, Form, HTTPException, Response, UploadFile

from agent.graph import build_research_graph
from agent.llm import check_ollama_tool_support
from backend.schemas.models import ResearchRequest
from backend.services.pdf_service import build_pdf_report_bytes
from evaluation.evaluate import run_evaluation
from rag.chunking import chunk_document
from rag.ingestion import parse_document_bytes
from rag.vector_store import ChromaVectorStore
from utils.config import get_settings

router = APIRouter()
store = ChromaVectorStore()
TASK_STORE: Dict[str, Dict[str, Any]] = {}


def _initial_stages() -> List[Dict[str, Any]]:
    return [
        {"key": "task_analysis", "label": "Task Analysis", "status": "pending", "description": "Pending", "sources": []},
        {"key": "research_planning", "label": "Research Planning", "status": "pending", "description": "Pending", "sources": []},
        {"key": "document_retrieval", "label": "Document Retrieval", "status": "pending", "description": "Pending", "sources": []},
        {"key": "information_analysis", "label": "Information Analysis", "status": "pending", "description": "Pending", "sources": []},
        {"key": "tool_execution", "label": "Tool Execution", "status": "pending", "description": "Pending", "sources": []},
        {"key": "evidence_verification", "label": "Evidence Verification", "status": "pending", "description": "Pending", "sources": []},
        {"key": "final_response", "label": "Final Response", "status": "pending", "description": "Pending", "sources": []},
    ]


def _execute_task(task_id: str) -> None:
    state = TASK_STORE[task_id]
    state["status"] = "running"

    def on_update(updated):
        TASK_STORE[task_id] = dict(updated)

    try:
        graph = build_research_graph(store, on_update=on_update)
        final_state = graph.invoke(state)
        TASK_STORE[task_id] = dict(final_state)
    except Exception as exc:
        TASK_STORE[task_id]["status"] = "failed"
        TASK_STORE[task_id]["error"] = str(exc)


@router.get("/health")
def health() -> Dict[str, Any]:
    settings = get_settings()
    llm_check: Dict[str, Any] = {
        "provider": settings.llm_provider,
        "model": settings.ollama_model if settings.llm_provider == "ollama" else (settings.openai_model or settings.gemini_model),
    }
    if settings.llm_provider == "ollama":
        llm_check["base_url"] = settings.ollama_base_url
        try:
            llm_check["ollama"] = check_ollama_tool_support(
                settings.ollama_base_url, settings.ollama_model, timeout=2.0
            )
        except Exception as exc:
            llm_check["ollama_error"] = str(exc)

    return {
        "status": "ok",
        "llm": llm_check,
        "embeddings": settings.embedding_model_name,
        "vector_store": "chromadb",
        "indexed_documents": len(store.list_documents()),
    }


@router.post("/documents/upload", status_code=201)
async def upload_documents(
    files: List[UploadFile] = File(...),
    chunk_size: int = Form(900),
    chunk_overlap: int = Form(150),
) -> Dict[str, Any]:
    uploaded = []
    skipped = []
    for f in files:
        raw = await f.read()
        try:
            parsed = parse_document_bytes(f.filename or "document.txt", raw)
            if store.find_by_hash(parsed.content_hash):
                skipped.append({"file_name": f.filename, "reason": "Duplicate content"})
                continue
            doc_id = f"doc_{uuid.uuid4().hex[:10]}"
            chunks = chunk_document(parsed, doc_id, chunk_size, chunk_overlap)
            rec = store.add_document(
                {
                    "document_id": doc_id,
                    "document_name": parsed.document_name,
                    "file_type": parsed.file_type,
                    "file_size_bytes": parsed.file_size_bytes,
                    "content_hash": parsed.content_hash,
                    "total_pages": parsed.total_pages,
                    "chunk_count": len(chunks),
                    "status": "indexed",
                    "uploaded_at": datetime.now(timezone.utc).isoformat(),
                },
                chunks,
            )
            uploaded.append(rec)
        except Exception as exc:
            skipped.append({"file_name": f.filename, "reason": str(exc)})

    if not uploaded and skipped:
        raise HTTPException(status_code=400, detail=str(skipped))
    return {"uploaded": uploaded, "skipped": skipped}


@router.get("/documents")
def list_documents() -> Dict[str, Any]:
    return {"documents": store.list_documents()}


@router.delete("/documents/{document_id}")
def delete_document(document_id: str) -> Dict[str, Any]:
    if not store.delete_document(document_id):
        raise HTTPException(status_code=404, detail="Document not found.")
    return {"deleted": True, "document_id": document_id}


@router.post("/agent/research", status_code=202)
def start_research(payload: ResearchRequest, background_tasks: BackgroundTasks) -> Dict[str, Any]:
    if not store.list_documents():
        raise HTTPException(status_code=400, detail="No documents indexed.")
    settings = get_settings()
    task_id = f"task_{uuid.uuid4().hex[:10]}"
    TASK_STORE[task_id] = {
        "task_id": task_id,
        "session_id": payload.session_id or f"session_{uuid.uuid4().hex[:8]}",
        "query": payload.query,
        "selected_document_ids": payload.document_ids,
        "status": "queued",
        "iteration": 1,
        "max_iterations": settings.max_agent_iterations,
        "stages": _initial_stages(),
        "task_analysis": {},
        "retrieval_queries": [],
        "retrieved_chunks": [],
        "analysis": {},
        "tool_results": [],
        "verification": {},
        "report": None,
        "error": None,
    }
    background_tasks.add_task(_execute_task, task_id)
    return {"task_id": task_id, "status": "queued"}


@router.get("/agent/status/{task_id}")
def get_status(task_id: str) -> Dict[str, Any]:
    if task_id not in TASK_STORE:
        raise HTTPException(status_code=404, detail="Task not found.")
    return TASK_STORE[task_id]


@router.get("/sessions")
def get_sessions() -> Dict[str, Any]:
    return {"sessions": list(reversed(list(TASK_STORE.values())))}


@router.get("/reports/{task_id}/pdf")
def download_pdf(task_id: str) -> Response:
    task = TASK_STORE.get(task_id)
    if not task or not task.get("report"):
        raise HTTPException(status_code=404, detail="Completed report not found.")
    pdf_bytes = build_pdf_report_bytes(task, store.list_documents())
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="research-{task_id}.pdf"'},
    )


@router.get("/evaluation/run")
def run_eval() -> Dict[str, Any]:
    return run_evaluation(store)

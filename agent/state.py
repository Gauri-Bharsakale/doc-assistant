"""Typed LangGraph agent state definition."""

from typing import Any, Dict, List, Optional, TypedDict


class AgentState(TypedDict):
    task_id: str
    session_id: str
    query: str
    selected_document_ids: List[str]
    status: str
    iteration: int
    max_iterations: int
    stages: List[Dict[str, Any]]
    task_analysis: Dict[str, Any]
    retrieval_queries: List[str]
    retrieved_chunks: List[Dict[str, Any]]
    analysis: Dict[str, Any]
    tool_results: List[Dict[str, Any]]
    verification: Dict[str, Any]
    report: Optional[Dict[str, Any]]
    error: Optional[str]

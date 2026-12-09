"""Pydantic schemas for FastAPI request and response validation."""

from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class DocumentOut(BaseModel):
    document_id: str
    document_name: str
    file_type: str
    file_size_bytes: int
    content_hash: str
    total_pages: int
    chunk_count: int
    status: str
    uploaded_at: str


class ResearchRequest(BaseModel):
    query: str = Field(..., min_length=3, max_length=4000)
    document_ids: List[str] = Field(default_factory=list)
    session_id: Optional[str] = None


class StageStatusOut(BaseModel):
    key: str
    label: str
    status: str
    description: str
    duration_ms: Optional[int] = None
    sources: List[Dict[str, Any]] = Field(default_factory=list)


class ResearchStatusOut(BaseModel):
    task_id: str
    session_id: str
    query: str
    status: str
    iteration: int
    max_iterations: int
    stages: List[StageStatusOut]
    tool_results: List[Dict[str, Any]] = Field(default_factory=list)
    verification: Dict[str, Any] = Field(default_factory=dict)
    report: Optional[Dict[str, Any]] = None
    error: Optional[str] = None

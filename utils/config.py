"""Application configuration loaded from environment variables.

Ollama is the default and primary LLM provider (no OpenAI key required).
"""

import os
from functools import lru_cache
from pathlib import Path
from typing import Optional
from pydantic import BaseModel

RECOMMENDED_OLLAMA_TOOL_MODELS = (
    "llama3.1:8b",
    "llama3.2:3b",
    "qwen2.5:7b",
    "mistral-nemo:12b",
)


class Settings(BaseModel):
    app_name: str = "Agentic Document Research Assistant"
    base_dir: Path = Path(__file__).resolve().parent.parent
    data_dir: Path = base_dir / "data"
    uploads_dir: Path = data_dir / "uploads"
    samples_dir: Path = data_dir / "samples"
    chroma_dir: Path = data_dir / "chroma_db"
    reports_dir: Path = base_dir / "reports"

    # Primary LLM configuration: Local Ollama by default
    llm_provider: str = os.getenv("LLM_PROVIDER", "ollama").strip().lower()
    ollama_base_url: str = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")
    ollama_model: str = os.getenv("OLLAMA_MODEL", "llama3.1:8b")

    # Optional external API providers (unused when llm_provider == "ollama")
    openai_api_key: Optional[str] = os.getenv("OPENAI_API_KEY") or None
    openai_model: Optional[str] = os.getenv("OPENAI_MODEL") or None
    gemini_api_key: Optional[str] = os.getenv("GEMINI_API_KEY") or None
    gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")

    # Embeddings & ChromaDB (local Sentence-Transformers; never requires OpenAI)
    embedding_model_name: str = os.getenv(
        "EMBEDDING_MODEL_NAME", "sentence-transformers/all-MiniLM-L6-v2"
    )
    chroma_collection_name: str = os.getenv("CHROMA_COLLECTION", "research_documents")

    # Document ingestion defaults
    max_file_size_bytes: int = int(os.getenv("MAX_FILE_SIZE_BYTES", str(15 * 1024 * 1024)))
    allowed_extensions: tuple[str, ...] = (".pdf", ".txt", ".docx")
    default_chunk_size: int = int(os.getenv("DEFAULT_CHUNK_SIZE", "900"))
    default_chunk_overlap: int = int(os.getenv("DEFAULT_CHUNK_OVERLAP", "150"))

    # Agent controls
    max_agent_iterations: int = int(os.getenv("MAX_AGENT_ITERATIONS", "3"))
    retrieval_top_k: int = int(os.getenv("RETRIEVAL_TOP_K", "6"))
    backend_host: str = os.getenv("BACKEND_HOST", "0.0.0.0")
    backend_port: int = int(os.getenv("BACKEND_PORT", "8000"))

    def ensure_directories(self) -> None:
        for d in (self.data_dir, self.uploads_dir, self.samples_dir, self.chroma_dir, self.reports_dir):
            d.mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    settings = Settings()
    settings.ensure_directories()
    return settings

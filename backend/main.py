"""FastAPI entry point."""

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.routes.api import router
from utils.config import get_settings

app = FastAPI(
    title="Agentic Document Research Assistant API",
    version="1.0.0",
    description="LangGraph + ChromaDB + FastAPI backend for multi-document agentic research.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:8501", "http://127.0.0.1:8501"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)


if __name__ == "__main__":
    settings = get_settings()
    uvicorn.run("backend.main:app", host=settings.backend_host, port=settings.backend_port, reload=False)

"""Persistent ChromaDB vector store with metadata tracking and deduplication."""

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

import chromadb

from rag.chunking import DocumentChunk
from rag.embeddings import embed_texts
from utils.config import get_settings


class ChromaVectorStore:
    def __init__(self) -> None:
        settings = get_settings()
        self.registry_path: Path = settings.data_dir / "documents_registry.json"
        self.client = chromadb.PersistentClient(path=str(settings.chroma_dir))
        self.collection = self.client.get_or_create_collection(
            name=settings.chroma_collection_name,
            metadata={"hnsw:space": "cosine"},
        )

    def _load_registry(self) -> List[Dict[str, Any]]:
        if not self.registry_path.exists():
            return []
        try:
            return json.loads(self.registry_path.read_text(encoding="utf-8"))
        except Exception:
            return []

    def _save_registry(self, records: List[Dict[str, Any]]) -> None:
        self.registry_path.write_text(json.dumps(records, indent=2), encoding="utf-8")

    def list_documents(self) -> List[Dict[str, Any]]:
        return self._load_registry()

    def find_by_hash(self, content_hash: str) -> Optional[Dict[str, Any]]:
        return next((d for d in self._load_registry() if d["content_hash"] == content_hash), None)

    def add_document(self, record: Dict[str, Any], chunks: List[DocumentChunk]) -> Dict[str, Any]:
        if self.find_by_hash(record["content_hash"]):
            raise ValueError(f"Duplicate document '{record['document_name']}' already indexed.")

        embeddings = embed_texts([c.text for c in chunks])
        self.collection.add(
            ids=[c.chunk_id for c in chunks],
            embeddings=embeddings,
            documents=[c.text for c in chunks],
            metadatas=[
                {
                    "document_id": c.document_id,
                    "document_name": c.document_name,
                    "file_type": c.file_type,
                    "page_number": c.page_number,
                    "chunk_index": c.chunk_index,
                    "content_hash": c.content_hash,
                }
                for c in chunks
            ],
        )

        registry = self._load_registry()
        registry.append(record)
        self._save_registry(registry)
        return record

    def delete_document(self, document_id: str) -> bool:
        registry = self._load_registry()
        updated = [d for d in registry if d["document_id"] != document_id]
        if len(updated) == len(registry):
            return False
        self.collection.delete(where={"document_id": document_id})
        self._save_registry(updated)
        return True

    def query(
        self,
        query_text: str,
        top_k: int = 6,
        document_ids: Optional[List[str]] = None,
    ) -> List[Dict[str, Any]]:
        if self.collection.count() == 0:
            return []
        query_vec = embed_texts([query_text])[0]
        where_filter = {"document_id": {"$in": document_ids}} if document_ids else None

        res = self.collection.query(
            query_embeddings=[query_vec],
            n_results=min(top_k, self.collection.count()),
            where=where_filter,
            include=["documents", "metadatas", "distances"],
        )

        hits: List[Dict[str, Any]] = []
        ids = res.get("ids", [[]])[0]
        docs = res.get("documents", [[]])[0]
        metas = res.get("metadatas", [[]])[0]
        dists = res.get("distances", [[]])[0]

        for chunk_id, text, meta, dist in zip(ids, docs, metas, dists):
            similarity = max(0.0, 1.0 - float(dist))
            hits.append(
                {
                    "chunk_id": chunk_id,
                    "document_id": meta["document_id"],
                    "document_name": meta["document_name"],
                    "page_number": int(meta["page_number"]),
                    "chunk_index": int(meta["chunk_index"]),
                    "text": text,
                    "score": round(similarity, 4),
                    "matched_query": query_text,
                }
            )
        return hits

"""Multi-query retrieval wrapper deduplicating chunks while preserving page citations."""

from typing import Any, Dict, List, Optional

from rag.vector_store import ChromaVectorStore


def retrieve_multi_query(
    store: ChromaVectorStore,
    queries: List[str],
    top_k_per_query: int = 5,
    document_ids: Optional[List[str]] = None,
    max_total: int = 14,
) -> List[Dict[str, Any]]:
    merged: Dict[str, Dict[str, Any]] = {}
    for q in queries:
        if not q.strip():
            continue
        hits = store.query(q, top_k=top_k_per_query, document_ids=document_ids)
        for hit in hits:
            cid = hit["chunk_id"]
            if cid not in merged or hit["score"] > merged[cid]["score"]:
                merged[cid] = hit

    ranked = sorted(merged.values(), key=lambda x: x["score"], reverse=True)
    filtered = [r for r in ranked if r["score"] >= 0.2]
    return (filtered if filtered else ranked)[:max_total]

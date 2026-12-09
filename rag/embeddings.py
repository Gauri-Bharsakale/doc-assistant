"""Sentence-Transformers embedding service."""

from functools import lru_cache
from typing import List

from sentence_transformers import SentenceTransformer

from utils.config import get_settings
from utils.logging_config import logger


@lru_cache(maxsize=1)
def get_embedding_model() -> SentenceTransformer:
    settings = get_settings()
    logger.info("Loading SentenceTransformer model: %s", settings.embedding_model_name)
    return SentenceTransformer(settings.embedding_model_name)


def embed_texts(texts: List[str]) -> List[List[float]]:
    if not texts:
        return []
    model = get_embedding_model()
    vectors = model.encode(texts, normalize_embeddings=True, show_progress_bar=False)
    return vectors.tolist()

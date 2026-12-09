"""Page-preserving text chunker using LangChain RecursiveCharacterTextSplitter."""

import hashlib
from dataclasses import dataclass
from typing import List

from langchain_text_splitters import RecursiveCharacterTextSplitter

from rag.ingestion import ParsedDocument


@dataclass
class DocumentChunk:
    chunk_id: str
    document_id: str
    document_name: str
    file_type: str
    page_number: int
    chunk_index: int
    text: str
    content_hash: str


def chunk_document(
    parsed_doc: ParsedDocument,
    document_id: str,
    chunk_size: int = 900,
    chunk_overlap: int = 150,
) -> List[DocumentChunk]:
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=max(250, min(3000, chunk_size)),
        chunk_overlap=max(0, min(chunk_size // 2, chunk_overlap)),
        separators=["\n\n", "\n", ". ", "; ", " ", ""],
    )

    chunks: List[DocumentChunk] = []
    global_idx = 0
    for page in parsed_doc.pages:
        splits = splitter.split_text(page.text)
        for text_slice in splits:
            cleaned = text_slice.strip()
            if not cleaned:
                continue
            chunk_id = hashlib.sha1(
                f"{document_id}:{page.page_number}:{global_idx}".encode("utf-8")
            ).hexdigest()[:16]
            chunks.append(
                DocumentChunk(
                    chunk_id=chunk_id,
                    document_id=document_id,
                    document_name=parsed_doc.document_name,
                    file_type=parsed_doc.file_type,
                    page_number=page.page_number,
                    chunk_index=global_idx,
                    text=cleaned,
                    content_hash=parsed_doc.content_hash,
                )
            )
            global_idx += 1
    return chunks

"""Document ingestion pipeline supporting PDF (PyMuPDF), TXT, and DOCX."""

import hashlib
import re
from dataclasses import dataclass
from pathlib import Path
from typing import List

import docx
import fitz  # PyMuPDF

from utils.config import get_settings


@dataclass
class ExtractedPage:
    page_number: int
    text: str


@dataclass
class ParsedDocument:
    document_name: str
    file_type: str
    file_size_bytes: int
    content_hash: str
    total_pages: int
    pages: List[ExtractedPage]


def clean_whitespace(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\x00", "")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def validate_file(file_name: str, file_bytes: bytes) -> str:
    settings = get_settings()
    ext = Path(file_name).suffix.lower()
    if ext not in settings.allowed_extensions:
        raise ValueError(f"Unsupported file type '{ext}'. Allowed: PDF, TXT, DOCX.")
    if not file_bytes:
        raise ValueError(f"Uploaded file '{file_name}' is empty.")
    if len(file_bytes) > settings.max_file_size_bytes:
        limit_mb = settings.max_file_size_bytes // (1024 * 1024)
        raise ValueError(f"File '{file_name}' exceeds {limit_mb} MB limit.")
    return ext.lstrip(".")


def _split_logical_pages(raw_text: str, target_chars: int = 2400) -> List[ExtractedPage]:
    marker_pattern = re.compile(r"(?:^|\n)\s*---\s*Page\s+(\d+)\s*---\s*(?:\n|$)", re.IGNORECASE)
    matches = list(marker_pattern.finditer(raw_text))
    if matches:
        pages: List[ExtractedPage] = []
        for idx, match in enumerate(matches):
            page_num = int(match.group(1))
            start = match.end()
            end = matches[idx + 1].start() if idx + 1 < len(matches) else len(raw_text)
            body = clean_whitespace(raw_text[start:end])
            if body:
                pages.append(ExtractedPage(page_number=page_num, text=body))
        if pages:
            return pages

    if "\f" in raw_text:
        pages = []
        for idx, segment in enumerate(raw_text.split("\f"), start=1):
            cleaned = clean_whitespace(segment)
            if cleaned:
                pages.append(ExtractedPage(page_number=idx, text=cleaned))
        if pages:
            return pages

    cleaned_full = clean_whitespace(raw_text)
    if not cleaned_full:
        return []

    paragraphs = re.split(r"\n\n+", cleaned_full)
    pages = []
    current = ""
    page_num = 1
    for para in paragraphs:
        if current and len(current) + len(para) + 2 > target_chars:
            pages.append(ExtractedPage(page_number=page_num, text=current.strip()))
            page_num += 1
            current = para
        else:
            current = f"{current}\n\n{para}" if current else para
    if current.strip():
        pages.append(ExtractedPage(page_number=page_num, text=current.strip()))
    return pages


def parse_document_bytes(file_name: str, file_bytes: bytes) -> ParsedDocument:
    file_type = validate_file(file_name, file_bytes)
    content_hash = hashlib.sha256(file_bytes).hexdigest()
    safe_name = Path(file_name).name

    pages: List[ExtractedPage] = []
    if file_type == "pdf":
        with fitz.open(stream=file_bytes, filetype="pdf") as pdf_doc:
            for page_idx in range(len(pdf_doc)):
                page_text = clean_whitespace(pdf_doc[page_idx].get_text("text"))
                if page_text:
                    pages.append(ExtractedPage(page_number=page_idx + 1, text=page_text))
    elif file_type == "docx":
        import io
        document = docx.Document(io.BytesIO(file_bytes))
        joined = "\n\n".join(p.text for p in document.paragraphs if p.text.strip())
        pages = _split_logical_pages(joined)
    else:
        decoded = file_bytes.decode("utf-8", errors="replace")
        pages = _split_logical_pages(decoded)

    if not pages:
        raise ValueError(f"No extractable text found in '{safe_name}'.")

    return ParsedDocument(
        document_name=safe_name,
        file_type=file_type,
        file_size_bytes=len(file_bytes),
        content_hash=content_hash,
        total_pages=len(pages),
        pages=pages,
    )

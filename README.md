# Agentic Document Research Assistant

A full-stack **Agentic Retrieval-Augmented Generation (RAG)** research assistant that analyzes user tasks, plans multi-step research workflows, retrieves page-cited evidence across PDF, TXT, and DOCX documents, invokes deterministic calculation and comparison tools, verifies claims against retrieved evidence, retries retrieval when gaps exist, and exports structured PDF research reports.

---

## Problem Statement

Standard single-shot PDF chatbots struggle with complex analytical tasks such as comparing three corporate reports, detecting policy contradictions, computing numerical deltas accurately, and admitting when evidence is absent. This application replaces single-call RAG with a **stateful multi-node agent graph** featuring conditional tool routing, independent evidence verification, and iterative retrieval.

---

## Key Features

- **Multi-Format Document Ingestion**: Upload multiple `.pdf`, `.txt`, and `.docx` files with file-type/size validation, whitespace cleanup, SHA-256 duplicate prevention, configurable chunk size/overlap, and strict page-number preservation.
- **Stateful Multi-Node Orchestration**:
  1. **Task Analyser & Planner**: Classifies intent (`comparison`, `extraction`, `numerical`, `contradiction`, `report`, `qa`), decomposes sub-steps, and generates targeted queries.
  2. **Retrieval Agent**: Executes multi-query hybrid vector search and ranks unique `(documentName, pageNumber)` chunks.
  3. **Analysis Agent**: Extracts grounded facts vs. interpretations, identifies contradictions, and determines required tool invocations.
  4. **Tool Execution Node**: Conditionally runs deterministic tools (`calculator`, `data_analysis`, `document_comparison`, `summary`, `retrieval`).
  5. **Verification Node**: Audits claims, verifies calculations, checks citation validity, and conditionally routes back to retrieval (up to `max_iterations`) when evidence is insufficient.
  6. **Response Generation Node**: Synthesizes a cited executive report with explicit missing-evidence warnings.
- **Live Execution Visualization**: Streams real backend node states (`pending`, `running`, `completed`, `skipped`, `failed`), execution latencies, and retrieved sources in real time.
- **PDF Research Report Export**: Generates downloadable multi-section PDF reports with comparison tables, calculations, contradictions, and source citations.
- **15-Case Evaluation Module**: Runs deterministic checks against a 15-question verifiable dataset covering extraction, arithmetic, comparisons, contradictions, and unanswerable grounding checks.

---

## System Architecture

```mermaid
flowchart TD
    UI[Frontend Dashboard<br/>React / Streamlit] --> API[REST API Layer<br/>Express / FastAPI]
    API --> ING[Document Ingestion & Chunking<br/>PDF · DOCX · TXT + Page Metadata]
    ING --> VDB[(Vector Store<br/>Persistent Embeddings / ChromaDB)]

    API --> TA[1. Task Analyser & Planner]
    TA --> RET[2. Retrieval Agent]
    RET <--> VDB
    RET --> ANA[3. Analysis Agent]

    ANA -->|Tools Required| TOOLS[4. Tool Execution Node<br/>Calculator · Data Analysis · Compare · Summary]
    ANA -->|No Tools Needed| VER[5. Verification Node]
    TOOLS --> VER

    VER -->|Insufficient Evidence & Iter < Max| RET
    VER -->|Verified or Max Iter Reached| RESP[6. Response Generation Node]
    RESP --> PDF[PDF Report Exporter]
    RESP --> UI
```

---

## Technology Stack

### Live Runtime (AI Studio Preview — Port 3000)
- **Backend**: Node.js, Express, TypeScript (`server.ts`), Zod, Multer, `pdfjs-dist`, `mammoth`, `jsPDF`
- **LLM & Embeddings**: `@google/genai` (`gemini-4-hydrogen` for reasoning/JSON orchestration, `gemini-embedding-2` for vector embeddings)
- **Vector Retrieval**: Persistent JSON vector store with cosine similarity + lexical hybrid scoring
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Server-Sent Events (SSE)

### Companion Python Implementation (Local / Docker)
- **Backend**: Python 3.11, FastAPI, Pydantic, Uvicorn
- **Orchestration**: LangChain + LangGraph (`StateGraph` with conditional edges)
- **LLM**: Ollama (`ChatOllama`, configurable local models) + optional OpenAI / Gemini API providers
- **RAG & Vector DB**: Sentence-Transformers (`all-MiniLM-L6-v2`), ChromaDB, PyMuPDF, `python-docx`
- **Tools & Reporting**: Safe AST math evaluator, Pandas, NumPy, ReportLab
- **Frontend**: Streamlit

---

## Environment Configuration

The application defaults to **local Ollama** and **does not require an OpenAI API key** to build, run, or test:

- `LLM_PROVIDER`: `"ollama"` (default). Optional `"openai"` or `"gemini"` can be enabled later without making them mandatory dependencies.
- `OLLAMA_BASE_URL`: `"http://localhost:11434"` (default local Ollama endpoint).
- `OLLAMA_MODEL`: `"llama3.1:8b"` (default; must support native tool calling—compatible models include `llama3.1:8b`, `llama3.2:3b`, `qwen2.5:7b`, `mistral-nemo:12b`).
- `EMBEDDING_MODEL_NAME`: `"sentence-transformers/all-MiniLM-L6-v2"` (stored locally in ChromaDB; no OpenAI embeddings required).
- `OPENAI_API_KEY` / `OPENAI_MODEL`: Completely optional and unused when `LLM_PROVIDER=ollama`.

---

## Running the Application

### 1. Companion Python Stack (Ollama + LangGraph + FastAPI + ChromaDB + Streamlit)
```bash
# Start Ollama and pull a tool-calling compatible model
ollama serve
ollama pull llama3.1:8b

python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Start FastAPI backend (runs with LLM_PROVIDER=ollama by default)
uvicorn backend.main:app --host 0.0.0.0 --port 8000

# In a second terminal, start Streamlit UI
streamlit run frontend/app.py --server.port 8501
```
Or via Docker Compose (automatically bridges to local host Ollama):
```bash
docker compose up --build
```

### 2. Live Web Preview (Node.js + React)
```bash
npm install
npm run dev
```
Open `http://localhost:3000`. Click **Load Sample Corpus (5 Docs)** or upload your own PDF/TXT/DOCX files.

---

## REST API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/documents/upload` (`/api/documents/upload`) | Upload and index PDF, TXT, or DOCX files |
| `GET` | `/documents` (`/api/documents`) | List indexed documents and metadata |
| `DELETE` | `/documents/{document_id}` (`/api/documents/{document_id}`) | Remove document and its chunks |
| `POST` | `/agent/research` (`/api/agent/research`) | Launch stateful agent research task |
| `GET` | `/agent/status/{task_id}` (`/api/agent/status/{task_id}`) | Poll live stage statuses and results |
| `GET` | `/api/agent/stream/{task_id}` | SSE stream of live node transitions |
| `GET` | `/api/reports/{task_id}/pdf` | Download formatted PDF research report |
| `GET` | `/sessions` (`/api/sessions`) | List executed research sessions |
| `GET` | `/health` (`/api/health`) | Service health and index statistics |
| `GET` | `/evaluation/run` (`/api/evaluation/run`) | Run the 15-case evaluation suite |

---

## Evaluation Methodology

The `evaluation/` suite defines 15 manually verifiable test cases (`EVAL-01` to `EVAL-15`) grounded in the 5 sample documents in `data/samples/` (`NovaCloud_FY2025_Report.txt`, `VertexAI_Systems_FY2025_Report.txt`, `Meridian_FinTech_FY2025_Report.txt`, `Corporate_Remote_Work_Security_Policy_v2.1.txt`, `Enterprise_AI_Data_Governance_Policy_2025.txt`). Metrics are computed deterministically:
- **Retrieval Relevance**: Expected source documents appear in retrieved chunks.
- **Citation Correctness**: Generated citations match expected `(documentName, pageNumber)` pairs.
- **Answer Correctness**: Verifiable ground-truth values/tokens appear in the grounded output (or missing-evidence flags trigger on unanswerable queries like `EVAL-15`).
- **Tool Execution Success**: Required calculation/comparison tools execute cleanly.
- **Task Completion Rate**: Graph reaches terminal `completed` state with a structured report.

---

## Limitations & Future Improvements

- **Environment Note**: In the AI Studio container runtime where `pip` and local Ollama daemons are unavailable, the live preview executes the full architecture via Node.js/Express + `@google/genai`, while the complete Python/FastAPI/LangGraph/ChromaDB/Streamlit codebase is provided and syntax-verified for local or Docker execution.
- **Scanned PDFs**: Pure image-only PDFs require OCR preprocessing (e.g., Tesseract) prior to text extraction.
- **Future Work**: Add multi-user persistent database storage, asynchronous job queues (Celery/Redis), and cross-encoder reranking.

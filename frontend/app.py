"""Streamlit research dashboard communicating with the FastAPI backend."""

import os
import time
import pandas as pd
import requests
import streamlit as st

API_BASE = os.getenv("BACKEND_API_URL", "http://localhost:8000")

st.set_page_config(
    page_title="Agentic Document Research Assistant",
    layout="wide",
    initial_sidebar_state="expanded",
)

st.markdown(
    """
    <style>
      .stApp { background-color: #F8FAFC; color: #0F172A; }
      h1, h2, h3 { color: #0F172A; }
    </style>
    """,
    unsafe_allow_html=True,
)

if "task_id" not in st.session_state:
    st.session_state.task_id = None
if "query_text" not in st.session_state:
    st.session_state.query_text = ""

with st.sidebar:
    st.title("ResearchGraph")
    if st.button("New Research Session", use_container_width=True):
        st.session_state.task_id = None
        st.session_state.query_text = ""
        st.rerun()

    st.subheader("Navigation")
    page = st.radio(
        "View",
        ["Research Workspace", "Evaluation Suite", "Settings"],
        label_visibility="collapsed",
    )

    st.subheader("Document Library")
    try:
        docs_resp = requests.get(f"{API_BASE}/documents", timeout=5)
        docs = docs_resp.json().get("documents", []) if docs_resp.ok else []
    except Exception:
        docs = []
    st.caption(f"{len(docs)} document(s) indexed")
    for d in docs:
        st.text(f"{d['document_name']} ({d['total_pages']}p)")

    st.subheader("Execution History")
    try:
        sess_resp = requests.get(f"{API_BASE}/sessions", timeout=5)
        sessions = sess_resp.json().get("sessions", []) if sess_resp.ok else []
    except Exception:
        sessions = []
    for s in sessions[:6]:
        if st.button(s["query"][:38] + "...", key=f"hist_{s['task_id']}", use_container_width=True):
            st.session_state.task_id = s["task_id"]
            st.session_state.query_text = s["query"]

st.title("Agentic Document Research Assistant")
st.caption("Upload documents. Assign research tasks. Get evidence-backed insights.")

if page == "Research Workspace":
    with st.expander("Upload Documents (PDF, TXT, DOCX)", expanded=True):
        uploaded_files = st.file_uploader(
            "Drag and drop files",
            type=["pdf", "txt", "docx"],
            accept_multiple_files=True,
        )
        if uploaded_files and st.button("Index Uploaded Documents"):
            files_payload = [("files", (f.name, f.getvalue(), f.type or "application/octet-stream")) for f in uploaded_files]
            resp = requests.post(f"{API_BASE}/documents/upload", files=files_payload, timeout=60)
            if resp.ok:
                st.success("Documents indexed successfully.")
                st.rerun()
            else:
                st.error(resp.text)

        for d in docs:
            c1, c2, c3 = st.columns([5, 2, 1])
            c1.write(d["document_name"])
            c2.write(f"{d['total_pages']} pages · {d['chunk_count']} chunks")
            if c3.button("Delete", key=f"del_{d['document_id']}"):
                requests.delete(f"{API_BASE}/documents/{d['document_id']}", timeout=10)
                st.rerun()

    query_input = st.text_area(
        "Research Task",
        value=st.session_state.query_text,
        height=120,
        placeholder="Compare uploaded reports, compute differences, or identify policy contradictions...",
    )
    col_exec, col_clear = st.columns([2, 1])
    if col_exec.button("Execute Research", type="primary"):
        resp = requests.post(f"{API_BASE}/agent/research", json={"query": query_input}, timeout=15)
        if resp.ok:
            st.session_state.task_id = resp.json()["task_id"]
        else:
            st.error(resp.text)
    if col_clear.button("Clear Conversation"):
        st.session_state.task_id = None
        st.session_state.query_text = ""
        st.rerun()

    if st.session_state.task_id:
        status_resp = requests.get(f"{API_BASE}/agent/status/{st.session_state.task_id}", timeout=10)
        if status_resp.ok:
            task_data = status_resp.json()
            st.subheader("Agent Execution Workflow")
            stages_df = pd.DataFrame(
                [
                    {
                        "Stage": s["label"],
                        "Status": s["status"].upper(),
                        "Duration (ms)": s.get("duration_ms") or 0,
                        "Operation": s["description"],
                    }
                    for s in task_data.get("stages", [])
                ]
            )
            st.dataframe(stages_df, use_container_width=True, hide_index=True)

            if task_data["status"] in ("queued", "running"):
                time.sleep(1.5)
                st.rerun()
            elif task_data.get("report"):
                report = task_data["report"]
                st.subheader("Research Findings")
                st.markdown(report.get("answer_markdown", ""))
                pdf_resp = requests.get(f"{API_BASE}/reports/{st.session_state.task_id}/pdf", timeout=15)
                if pdf_resp.ok:
                    st.download_button(
                        "Download PDF Report",
                        data=pdf_resp.content,
                        file_name=f"research-{st.session_state.task_id}.pdf",
                        mime="application/pdf",
                    )

elif page == "Evaluation Suite":
    st.subheader("Agent Evaluation Suite (15 Verifiable Cases)")
    if st.button("Run Evaluation Suite", type="primary"):
        eval_resp = requests.get(f"{API_BASE}/evaluation/run", timeout=300)
        if eval_resp.ok:
            data = eval_resp.json()
            st.bar_chart(pd.Series(data["metrics"]))
            st.dataframe(pd.DataFrame(data["results"]), use_container_width=True, hide_index=True)
        else:
            st.error(eval_resp.text)

else:
    st.subheader("Configuration & Runtime Health")
    try:
        h = requests.get(f"{API_BASE}/health", timeout=5).json()
        st.json(h)
    except Exception as exc:
        st.warning(f"Backend health check unavailable: {exc}")
    st.info(
        "Default provider is LLM_PROVIDER=ollama (OLLAMA_BASE_URL=http://localhost:11434, "
        "OLLAMA_MODEL=llama3.1:8b) with Sentence-Transformers embeddings and ChromaDB. "
        "Ensure your selected Ollama model supports tool calling (e.g. llama3.1:8b, qwen2.5:7b, mistral-nemo:12b)."
    )

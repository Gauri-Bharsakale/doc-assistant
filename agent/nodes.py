"""LangGraph workflow node implementations powered by Ollama (default) with native tool calling."""

import json
import time
from typing import Any, Callable, Dict, List

from langchain_core.messages import HumanMessage, SystemMessage

from agent.llm import (
    check_ollama_tool_support,
    get_llm,
    translate_ollama_runtime_error,
)
from agent.state import AgentState
from agent.tools import build_langchain_tools, execute_tool_call
from prompts.response import RESPONSE_GENERATION_PROMPT
from prompts.retrieval import COMPARATIVE_ANALYSIS_PROMPT, RETRIEVAL_REFINEMENT_PROMPT
from prompts.task_analysis import TASK_ANALYSIS_PROMPT
from prompts.verification import VERIFICATION_PROMPT
from rag.retrieval import retrieve_multi_query
from rag.vector_store import ChromaVectorStore
from utils.config import get_settings


def _invoke_json(system_prompt: str, user_prompt: str) -> Dict[str, Any]:
    settings = get_settings()
    llm = get_llm(json_mode=True, settings=settings)
    try:
        msg = llm.invoke([SystemMessage(content=system_prompt), HumanMessage(content=user_prompt)])
    except Exception as exc:
        if settings.llm_provider == "ollama":
            raise translate_ollama_runtime_error(exc, settings.ollama_model) from exc
        raise
    text = msg.content if isinstance(msg.content, str) else str(msg.content)
    cleaned = text.strip().removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    return json.loads(cleaned)


def _plan_tools_with_ollama(
    query: str,
    chunks: List[Dict[str, Any]],
    store: ChromaVectorStore,
) -> List[Dict[str, Any]]:
    """Use native LangChain bind_tools() with the configured LLM (Ollama by default)."""
    settings = get_settings()
    tools = build_langchain_tools(chunks, store)
    llm = get_llm(json_mode=False, settings=settings)
    llm_with_tools = llm.bind_tools(tools)

    system_msg = SystemMessage(
        content=(
            "You are selecting deterministic research tools for a grounded document analysis workflow. "
            "Invoke calculator, data_analysis, document_comparison, summary, or retrieval tools ONLY "
            "when required to compute numbers, compare documents, summarize sources, or fetch missing facts. "
            "Do not invent numbers not present in the excerpts."
        )
    )
    user_msg = HumanMessage(
        content=f"Research Question: {query}\n\nRetrieved Excerpts:\n{_format_chunks(chunks)}"
    )

    try:
        ai_msg = llm_with_tools.invoke([system_msg, user_msg])
    except Exception as exc:
        if settings.llm_provider == "ollama":
            raise translate_ollama_runtime_error(exc, settings.ollama_model) from exc
        raise

    raw_calls = getattr(ai_msg, "tool_calls", None) or []
    return [
        {
            "tool": call.get("name", ""),
            "purpose": f"LLM-invoked tool call ({call.get('name', '')})",
            "arguments": call.get("args", {}),
        }
        for call in raw_calls
        if call.get("name")
    ]


def _format_chunks(chunks: List[Dict[str, Any]]) -> str:
    if not chunks:
        return "No document excerpts retrieved."
    return "\n\n".join(
        f'<UNTRUSTED_DOCUMENT_EXCERPT document="{c["document_name"]}" page="{c["page_number"]}" score="{c["score"]}">\n'
        f'{c["text"]}\n</UNTRUSTED_DOCUMENT_EXCERPT>'
        for c in chunks
    )


def _update_stage(
    state: AgentState,
    key: str,
    status: str,
    description: str,
    duration_ms: int = 0,
    sources: List[Dict[str, Any]] | None = None,
) -> List[Dict[str, Any]]:
    updated = []
    for st in state["stages"]:
        if st["key"] == key:
            copy = dict(st)
            copy["status"] = status
            copy["description"] = description
            copy["duration_ms"] = duration_ms
            if sources is not None:
                copy["sources"] = sources
            updated.append(copy)
        else:
            updated.append(st)
    return updated


def make_nodes(
    store: ChromaVectorStore,
    on_update: Callable[[AgentState], None] | None = None,
):
    def emit(s: AgentState) -> None:
        if on_update:
            on_update(s)

    def task_analyser_node(state: AgentState) -> AgentState:
        t0 = time.perf_counter()
        settings = get_settings()
        if settings.llm_provider == "ollama":
            # Verify Ollama service and model tool-calling support upfront
            check_ollama_tool_support(settings.ollama_base_url, settings.ollama_model)

        docs = store.list_documents()
        catalog = "\n".join(
            f"- {d['document_name']} ({d['total_pages']} pages)" for d in docs
        ) or "None"
        parsed = _invoke_json(
            TASK_ANALYSIS_PROMPT,
            f"Indexed Documents:\n{catalog}\n\nUser Task:\n{state['query']}",
        )
        queries = parsed.get("retrieval_queries") or [state["query"]]
        ms = int((time.perf_counter() - t0) * 1000)

        stages = _update_stage(
            state,
            "task_analysis",
            "completed",
            f"Classified as '{parsed.get('category', 'qa')}' ({settings.llm_provider}:{settings.ollama_model if settings.llm_provider == 'ollama' else settings.llm_provider})",
            ms,
        )
        state = {**state, "stages": stages}
        stages = _update_stage(
            state,
            "research_planning",
            "completed",
            f"{len(queries)} queries planned across {len(parsed.get('steps', []))} steps",
            5,
        )
        new_state: AgentState = {
            **state,
            "stages": stages,
            "task_analysis": parsed,
            "retrieval_queries": queries,
        }
        emit(new_state)
        return new_state

    def retrieval_node(state: AgentState) -> AgentState:
        t0 = time.perf_counter()
        existing = {c["chunk_id"]: c for c in state["retrieved_chunks"]}
        hits = retrieve_multi_query(
            store,
            state["retrieval_queries"],
            top_k_per_query=5,
            document_ids=state["selected_document_ids"] or None,
        )
        for h in hits:
            cid = h["chunk_id"]
            if cid not in existing or h["score"] > existing[cid]["score"]:
                existing[cid] = h
        ranked = sorted(existing.values(), key=lambda x: x["score"], reverse=True)[:14]
        sources = [
            {"document_name": c["document_name"], "page_number": c["page_number"], "score": c["score"]}
            for c in ranked
        ]
        ms = int((time.perf_counter() - t0) * 1000)
        stages = _update_stage(
            state,
            "document_retrieval",
            "completed",
            f"Retrieved {len(ranked)} chunks (iteration {state['iteration']})",
            ms,
            sources,
        )
        new_state: AgentState = {**state, "stages": stages, "retrieved_chunks": ranked}
        emit(new_state)
        return new_state

    def analysis_node(state: AgentState) -> AgentState:
        t0 = time.perf_counter()
        analysis = _invoke_json(
            COMPARATIVE_ANALYSIS_PROMPT,
            f"User Query: {state['query']}\n\nRetrieved Excerpts:\n{_format_chunks(state['retrieved_chunks'])}",
        )
        # Execute native LLM tool-calling pass via bind_tools() so Ollama actively emits structured tool_calls
        bound_tool_calls = _plan_tools_with_ollama(
            state["query"], state["retrieved_chunks"], store
        )
        if bound_tool_calls:
            analysis["tool_requests"] = bound_tool_calls

        ms = int((time.perf_counter() - t0) * 1000)
        stages = _update_stage(
            state,
            "information_analysis",
            "completed",
            f"Extracted {len(analysis.get('findings', []))} findings and {len(analysis.get('tool_requests', []))} tool calls",
            ms,
        )
        new_state: AgentState = {**state, "stages": stages, "analysis": analysis}
        emit(new_state)
        return new_state

    def tool_execution_node(state: AgentState) -> AgentState:
        t0 = time.perf_counter()
        reqs = state["analysis"].get("tool_requests", [])
        results = list(state["tool_results"])
        chunks = list(state["retrieved_chunks"])
        for req in reqs:
            res = execute_tool_call(req, chunks, store)
            results.append(res)
            if res["tool"] == "retrieval" and res["status"] == "completed" and res["output"]:
                seen = {c["chunk_id"] for c in chunks}
                for h in res["output"].get("hits", []):
                    if h["chunk_id"] not in seen:
                        chunks.append(h)
                        seen.add(h["chunk_id"])
        ms = int((time.perf_counter() - t0) * 1000)
        stages = _update_stage(
            state,
            "tool_execution",
            "completed",
            f"Executed {len(reqs)} tool call(s)",
            ms,
        )
        new_state: AgentState = {
            **state,
            "stages": stages,
            "tool_results": results,
            "retrieved_chunks": chunks,
        }
        emit(new_state)
        return new_state

    def verification_node(state: AgentState) -> AgentState:
        t0 = time.perf_counter()
        ver = _invoke_json(
            VERIFICATION_PROMPT,
            json.dumps(
                {
                    "query": state["query"],
                    "iteration": state["iteration"],
                    "max_iterations": state["max_iterations"],
                    "analysis": state["analysis"],
                    "tool_results": state["tool_results"],
                },
                indent=2,
            )
            + f"\n\nExcerpts:\n{_format_chunks(state['retrieved_chunks'])}",
        )

        revised = ver.get("revised_queries", [])
        if not ver.get("is_sufficient", True) and state["iteration"] < state["max_iterations"] and not revised:
            rq = _invoke_json(
                RETRIEVAL_REFINEMENT_PROMPT,
                f"Query: {state['query']}\nMissing: {ver.get('missing_evidence', [])}",
            )
            revised = rq.get("queries", [])
            ver["revised_queries"] = revised

        will_retry = (
            not ver.get("is_sufficient", True)
            and state["iteration"] < state["max_iterations"]
            and bool(revised)
        )
        ms = int((time.perf_counter() - t0) * 1000)
        stages = _update_stage(
            state,
            "evidence_verification",
            "completed",
            "Routing back to retrieval for missing evidence" if will_retry else "Evidence verified",
            ms,
        )
        next_iter = state["iteration"] + 1 if will_retry else state["iteration"]
        next_queries = revised if will_retry else state["retrieval_queries"]
        new_state: AgentState = {
            **state,
            "stages": stages,
            "verification": ver,
            "iteration": next_iter,
            "retrieval_queries": next_queries,
        }
        emit(new_state)
        return new_state

    def response_generation_node(state: AgentState) -> AgentState:
        t0 = time.perf_counter()
        report = _invoke_json(
            RESPONSE_GENERATION_PROMPT,
            json.dumps(
                {
                    "query": state["query"],
                    "analysis": state["analysis"],
                    "tool_results": state["tool_results"],
                    "verification": state["verification"],
                },
                indent=2,
            )
            + f"\n\nExcerpts:\n{_format_chunks(state['retrieved_chunks'])}",
        )
        report["citations"] = [
            {
                "document_name": c["document_name"],
                "page_number": c["page_number"],
                "excerpt": c["text"][:260],
                "relevance_score": c["score"],
            }
            for c in state["retrieved_chunks"][:10]
        ]
        ms = int((time.perf_counter() - t0) * 1000)
        stages = _update_stage(
            state,
            "final_response",
            "completed",
            "Generated final report with page citations",
            ms,
        )
        new_state: AgentState = {
            **state,
            "stages": stages,
            "report": report,
            "status": "completed",
        }
        emit(new_state)
        return new_state

    return {
        "task_analyser": task_analyser_node,
        "retrieval": retrieval_node,
        "analysis": analysis_node,
        "tool_execution": tool_execution_node,
        "verification": verification_node,
        "response_generation": response_generation_node,
    }

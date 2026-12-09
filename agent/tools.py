"""Callable Python tools and LangChain tool bindings for Ollama tool calling."""

import ast
import operator
import time
from typing import Any, Dict, List

import numpy as np
import pandas as pd
from langchain_core.tools import StructuredTool

from rag.vector_store import ChromaVectorStore

_BIN_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
_UNARY_OPS = {ast.UAdd: operator.pos, ast.USub: operator.neg}
_SAFE_FUNCS = {
    "abs": abs,
    "round": round,
    "min": min,
    "max": max,
    "sum": sum,
    "pct_change": lambda old, new: ((new - old) / abs(old)) * 100.0 if old != 0 else 0.0,
    "diff": lambda a, b: a - b,
}


def _eval_ast(node: ast.AST) -> float:
    if isinstance(node, ast.Expression):
        return _eval_ast(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return float(node.value)
    if isinstance(node, ast.BinOp) and type(node.op) in _BIN_OPS:
        left = _eval_ast(node.left)
        right = _eval_ast(node.right)
        return float(_BIN_OPS[type(node.op)](left, right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY_OPS:
        return float(_UNARY_OPS[type(node.op)](_eval_ast(node.operand)))
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _SAFE_FUNCS:
        args = [_eval_ast(arg) for arg in node.args]
        return float(_SAFE_FUNCS[node.func.id](*args))
    raise ValueError("Unsupported or unsafe mathematical expression.")


def calculator_tool(expression: str) -> Dict[str, Any]:
    """Safely evaluate arithmetic expressions using AST inspection (no eval)."""
    tree = ast.parse(expression.strip(), mode="eval")
    value = round(_eval_ast(tree), 6)
    return {"expression": expression, "result": value}


def data_analysis_tool(records: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Analyze structured numerical metrics using Pandas and NumPy."""
    if not records:
        raise ValueError("records list cannot be empty.")
    df = pd.DataFrame(records)
    if "value" not in df.columns:
        raise ValueError("Each record must include a numeric 'value' field.")
    df["value"] = pd.to_numeric(df["value"], errors="coerce")
    df = df.dropna(subset=["value"])
    if df.empty:
        raise ValueError("No valid numeric values in records.")

    values = df["value"].to_numpy(dtype=float)
    ranked = df.sort_values(by="value", ascending=False).to_dict(orient="records")
    min_row = df.loc[df["value"].idxmin()].to_dict()
    max_row = df.loc[df["value"].idxmax()].to_dict()

    return {
        "count": int(len(values)),
        "sum": round(float(np.sum(values)), 4),
        "mean": round(float(np.mean(values)), 4),
        "median": round(float(np.median(values)), 4),
        "std": round(float(np.std(values)), 4),
        "min": min_row,
        "max": max_row,
        "spread": round(float(np.max(values) - np.min(values)), 4),
        "ranked_descending": ranked,
    }


def document_comparison_tool(dimensions: List[str], chunks: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Organize retrieved chunks across documents by comparison dimension."""
    by_doc: Dict[str, List[Dict[str, Any]]] = {}
    for ch in chunks:
        by_doc.setdefault(ch["document_name"], []).append(ch)

    matrix = []
    for dim in dimensions:
        terms = [t.lower() for t in dim.split() if len(t) > 2]
        entries = {}
        for doc_name, doc_chunks in by_doc.items():
            matched = [c for c in doc_chunks if any(t in c["text"].lower() for t in terms)]
            chosen = (matched or doc_chunks)[:2]
            entries[doc_name] = {
                "excerpts": [c["text"][:300] for c in chosen],
                "pages": sorted({int(c["page_number"]) for c in chosen}),
            }
        matrix.append({"dimension": dim, "documents": entries})
    return {"documents_compared": list(by_doc.keys()), "matrix": matrix}


def summary_tool(chunks: List[Dict[str, Any]], document_name: str = "") -> Dict[str, Any]:
    """Produce structured per-document snippet summaries preserving page references."""
    filtered = (
        [c for c in chunks if document_name.lower() in c["document_name"].lower()]
        if document_name
        else chunks
    )
    grouped: Dict[str, List[Dict[str, Any]]] = {}
    for ch in filtered:
        grouped.setdefault(ch["document_name"], []).append(
            {"page": ch["page_number"], "excerpt": ch["text"][:320]}
        )
    return {
        "document_count": len(grouped),
        "summaries": [
            {
                "document_name": name,
                "pages_referenced": sorted({s["page"] for s in items}),
                "key_snippets": items[:4],
            }
            for name, items in grouped.items()
        ],
    }


def retrieval_tool(store: ChromaVectorStore, query: str, top_k: int = 5) -> Dict[str, Any]:
    """Search the ChromaDB vector store directly."""
    hits = store.query(query, top_k=top_k)
    return {"query": query, "hit_count": len(hits), "hits": hits}


def build_langchain_tools(chunks: List[Dict[str, Any]], store: ChromaVectorStore) -> List[StructuredTool]:
    """Build LangChain StructuredTool instances for native Ollama bind_tools() calling."""

    def _calc(expression: str) -> Dict[str, Any]:
        return calculator_tool(expression)

    def _data_analysis(records: List[Dict[str, Any]]) -> Dict[str, Any]:
        return data_analysis_tool(records)

    def _compare(dimensions: List[str]) -> Dict[str, Any]:
        return document_comparison_tool(dimensions, chunks)

    def _summarize(document_name: str = "") -> Dict[str, Any]:
        return summary_tool(chunks, document_name)

    def _retrieve(query: str, top_k: int = 5) -> Dict[str, Any]:
        return retrieval_tool(store, query, top_k)

    return [
        StructuredTool.from_function(
            func=_calc,
            name="calculator",
            description="Perform mathematical calculations, differences, sums, or pct_change(old, new). Argument: expression (str).",
        ),
        StructuredTool.from_function(
            func=_data_analysis,
            name="data_analysis",
            description="Analyze structured numerical records using Pandas/NumPy (mean, median, min, max, spread). Argument: records (list of {label, value}).",
        ),
        StructuredTool.from_function(
            func=_compare,
            name="document_comparison",
            description="Compare retrieved excerpts across uploaded documents by dimension. Argument: dimensions (list of str).",
        ),
        StructuredTool.from_function(
            func=_summarize,
            name="summary",
            description="Generate structured per-document evidence summary. Optional argument: document_name (str).",
        ),
        StructuredTool.from_function(
            func=_retrieve,
            name="retrieval",
            description="Search ChromaDB vector database for additional evidence. Arguments: query (str), top_k (int).",
        ),
    ]


def execute_tool_call(
    req: Dict[str, Any],
    chunks: List[Dict[str, Any]],
    store: ChromaVectorStore,
) -> Dict[str, Any]:
    started = time.perf_counter()
    tool_name = req.get("tool", "")
    args = req.get("arguments", {})
    try:
        if tool_name == "calculator":
            output = calculator_tool(str(args.get("expression", "")))
        elif tool_name == "data_analysis":
            output = data_analysis_tool(args.get("records", []))
        elif tool_name == "document_comparison":
            output = document_comparison_tool(args.get("dimensions", ["Key Facts"]), chunks)
        elif tool_name == "summary":
            output = summary_tool(chunks, str(args.get("document_name", "")))
        elif tool_name == "retrieval":
            output = retrieval_tool(store, str(args.get("query", "")), int(args.get("top_k", 5)))
        else:
            raise ValueError(f"Unknown tool '{tool_name}'.")
        status = "completed"
        error = None
    except Exception as exc:
        output = None
        status = "failed"
        error = str(exc)

    return {
        "tool": tool_name,
        "purpose": req.get("purpose", ""),
        "arguments": args,
        "status": status,
        "output": output,
        "error": error,
        "duration_ms": int((time.perf_counter() - started) * 1000),
    }

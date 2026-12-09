"""Compiled LangGraph StateGraph orchestrator."""

from typing import Callable, Optional

from langgraph.graph import END, START, StateGraph

from agent.nodes import make_nodes
from agent.routing import route_after_analysis, route_after_verification
from agent.state import AgentState
from rag.vector_store import ChromaVectorStore


def build_research_graph(
    store: ChromaVectorStore,
    on_update: Optional[Callable[[AgentState], None]] = None,
):
    nodes = make_nodes(store, on_update=on_update)
    builder = StateGraph(AgentState)

    builder.add_node("task_analyser", nodes["task_analyser"])
    builder.add_node("retrieval", nodes["retrieval"])
    builder.add_node("analysis", nodes["analysis"])
    builder.add_node("tool_execution", nodes["tool_execution"])
    builder.add_node("verification", nodes["verification"])
    builder.add_node("response_generation", nodes["response_generation"])

    builder.add_edge(START, "task_analyser")
    builder.add_edge("task_analyser", "retrieval")
    builder.add_edge("retrieval", "analysis")
    builder.add_conditional_edges(
        "analysis",
        route_after_analysis,
        {"tool_execution": "tool_execution", "verification": "verification"},
    )
    builder.add_edge("tool_execution", "verification")
    builder.add_conditional_edges(
        "verification",
        route_after_verification,
        {"retrieval": "retrieval", "response_generation": "response_generation"},
    )
    builder.add_edge("response_generation", END)

    return builder.compile()

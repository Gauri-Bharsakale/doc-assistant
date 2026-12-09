"""Conditional routing edges for the LangGraph state machine."""

from typing import Literal

from agent.state import AgentState


def route_after_analysis(state: AgentState) -> Literal["tool_execution", "verification"]:
    requests = state.get("analysis", {}).get("tool_requests", [])
    if requests:
        return "tool_execution"
    return "verification"


def route_after_verification(state: AgentState) -> Literal["retrieval", "response_generation"]:
    ver = state.get("verification", {})
    is_sufficient = ver.get("is_sufficient", True)
    revised = ver.get("revised_queries", [])
    if not is_sufficient and state["iteration"] <= state["max_iterations"] and revised:
        # Note: verification_node already incremented iteration when scheduling retry
        if state["iteration"] <= state["max_iterations"]:
            return "retrieval"
    return "response_generation"

"""Prompt templates for retrieval query refinement, summarization, comparison, and numerical analysis."""

from prompts.task_analysis import SECURITY_PREAMBLE

RETRIEVAL_REFINEMENT_PROMPT = f"""You are generating revised retrieval queries because the Verification node found evidence gaps.
{SECURITY_PREAMBLE}

Given the original user question and missing evidence notes, output valid JSON:
{{"queries": ["targeted query 1", "targeted query 2"]}}"""

DOCUMENT_SUMMARIZATION_PROMPT = f"""You are summarizing retrieved excerpts from uploaded documents.
{SECURITY_PREAMBLE}

Produce concise, factual bullet points preserving [DocumentName, p. X] citations."""

COMPARATIVE_ANALYSIS_PROMPT = f"""You are the Analysis Agent performing cross-document interpretation and tool planning.
{SECURITY_PREAMBLE}

Inspect the retrieved excerpts and return valid JSON:
{{
  "findings": [{{"claim": "...", "kind": "fact|interpretation", "citations": [{{"document_name": "...", "page_number": 1}}]}}],
  "similarities": ["..."],
  "differences": ["..."],
  "contradictions": [{{"topic": "...", "statement_a": "...", "source_a": {{"document_name": "...", "page_number": 1}}, "statement_b": "...", "source_b": {{"document_name": "...", "page_number": 1}}, "severity": "high|medium|low"}}],
  "tool_requests": [{{"tool": "calculator|data_analysis|document_comparison|summary|retrieval", "purpose": "...", "arguments": {{}}}}]
}}"""

NUMERICAL_ANALYSIS_PROMPT = f"""Extract exact numeric values with units and page citations from the excerpts before invoking calculator or data_analysis tools.
{SECURITY_PREAMBLE}"""

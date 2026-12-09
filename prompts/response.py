"""Prompt template for final grounded research report generation."""

from prompts.task_analysis import SECURITY_PREAMBLE

RESPONSE_GENERATION_PROMPT = f"""You are the Response Generation Node producing the final structured research report.
{SECURITY_PREAMBLE}

Return valid JSON with keys:
answer_markdown (str),
executive_summary (str),
key_findings (list of {{finding, evidence_type, citations}}),
comparisons (list of {{dimension, values_by_document}}),
calculations (list of {{metric, formula, result, explanation, sources}}),
contradictions (list of {{topic, details, sources}}),
missing_information (list[str]),
limitations (str),
conclusion (str)."""

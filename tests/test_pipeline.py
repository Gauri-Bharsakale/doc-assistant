"""Unit tests for Ollama-first config, tool-calling compatibility checks, safe tools, and dataset."""

import os
import unittest
from unittest.mock import MagicMock, patch

from agent.llm import (
    OllamaToolCallingUnsupportedError,
    check_ollama_tool_support,
    translate_ollama_runtime_error,
)
from utils.config import Settings


class TestOllamaConfigurationAndChecks(unittest.TestCase):
    def test_default_provider_is_ollama_without_openai_key(self):
        env_without_openai = {k: v for k, v in os.environ.items() if not k.startswith("OPENAI_")}
        with patch.dict(os.environ, env_without_openai, clear=True):
            cfg = Settings()
            self.assertEqual(cfg.llm_provider, "ollama")
            self.assertEqual(cfg.ollama_base_url, "http://localhost:11434")
            self.assertEqual(cfg.ollama_model, "llama3.1:8b")
            self.assertIsNone(cfg.openai_api_key)
            self.assertIsNone(cfg.openai_model)

    @patch("agent.llm.requests.post")
    @patch("agent.llm.requests.get")
    def test_ollama_tool_support_passes_for_capable_model(self, mock_get, mock_post):
        tags_resp = MagicMock()
        tags_resp.json.return_value = {"models": [{"name": "llama3.1:8b"}]}
        mock_get.return_value = tags_resp

        show_resp = MagicMock()
        show_resp.json.return_value = {"capabilities": ["completion", "tools"], "template": ""}
        mock_post.return_value = show_resp

        info = check_ollama_tool_support("http://localhost:11434", "llama3.1:8b")
        self.assertTrue(info["tool_calling_supported"])
        self.assertEqual(info["model"], "llama3.1:8b")

    @patch("agent.llm.requests.post")
    @patch("agent.llm.requests.get")
    def test_ollama_tool_support_rejects_incompatible_model_with_suggestion(self, mock_get, mock_post):
        tags_resp = MagicMock()
        tags_resp.json.return_value = {"models": [{"name": "tinyllama:latest"}]}
        mock_get.return_value = tags_resp

        show_resp = MagicMock()
        show_resp.json.return_value = {"capabilities": ["completion"], "template": "{{ .Prompt }}"}
        mock_post.return_value = show_resp

        with self.assertRaises(OllamaToolCallingUnsupportedError) as ctx:
            check_ollama_tool_support("http://localhost:11434", "tinyllama:latest")
        self.assertIn("llama3.1:8b", str(ctx.exception))
        self.assertIn("does not support tool calling", str(ctx.exception))

    def test_runtime_tool_error_translation(self):
        err = translate_ollama_runtime_error(
            RuntimeError("registry.ollama.ai/library/gemma:2b does not support tools"),
            "gemma:2b",
        )
        self.assertIsInstance(err, OllamaToolCallingUnsupportedError)
        self.assertIn("llama3.1:8b", str(err))


if __name__ == "__main__":
    unittest.main()

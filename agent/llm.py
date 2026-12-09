"""LLM provider factory with Ollama primary integration and tool-calling validation."""

from typing import Any, Dict

import requests
from langchain_ollama import ChatOllama

from utils.config import RECOMMENDED_OLLAMA_TOOL_MODELS, Settings, get_settings
from utils.logging_config import logger


class OllamaUnavailableError(RuntimeError):
    """Raised when the local Ollama service or configured model is unreachable."""


class OllamaToolCallingUnsupportedError(RuntimeError):
    """Raised when the configured Ollama model does not support tool calling."""


def _tool_error_message(model: str) -> str:
    suggestions = ", ".join(RECOMMENDED_OLLAMA_TOOL_MODELS)
    return (
        f"Configured Ollama model '{model}' does not support tool calling required by the "
        f"research agent. Please configure OLLAMA_MODEL to a compatible tool-calling model "
        f"such as: {suggestions} (for example: `ollama pull llama3.1:8b`)."
    )


def check_ollama_tool_support(
    base_url: str | None = None,
    model: str | None = None,
    timeout: float = 5.0,
) -> Dict[str, Any]:
    """Verify Ollama daemon reachability, model presence, and tool-calling capability."""
    settings = get_settings()
    url = (base_url or settings.ollama_base_url).rstrip("/")
    target_model = model or settings.ollama_model

    try:
        tags_resp = requests.get(f"{url}/api/tags", timeout=timeout)
        tags_resp.raise_for_status()
    except requests.RequestException as exc:
        raise OllamaUnavailableError(
            f"Cannot connect to Ollama at {url}. Start the local Ollama service "
            f"(`ollama serve`) and ensure '{target_model}' is pulled "
            f"(`ollama pull {target_model}`). Details: {exc}"
        ) from exc

    available_models = [m.get("name", "") for m in tags_resp.json().get("models", [])]
    model_found = any(
        name == target_model or name.split(":")[0] == target_model.split(":")[0]
        for name in available_models
    )
    if not model_found:
        raise OllamaUnavailableError(
            f"Ollama model '{target_model}' is not pulled locally at {url}. "
            f"Run `ollama pull {target_model}` (recommended tool-calling models: "
            f"{', '.join(RECOMMENDED_OLLAMA_TOOL_MODELS)})."
        )

    try:
        show_resp = requests.post(
            f"{url}/api/show",
            json={"name": target_model},
            timeout=timeout,
        )
        show_resp.raise_for_status()
        info = show_resp.json()
    except requests.RequestException as exc:
        raise OllamaUnavailableError(
            f"Failed to inspect Ollama model metadata for '{target_model}': {exc}"
        ) from exc

    capabilities = [c.lower() for c in info.get("capabilities", []) if isinstance(c, str)]
    template = str(info.get("template", ""))

    # Ollama reports "tools" in `capabilities` on modern releases, or `.Tools` in Jinja/Go template
    has_capability_flag = "tools" in capabilities
    has_template_tools = ".Tools" in template or "tool_calls" in template

    if capabilities and not has_capability_flag and not has_template_tools:
        raise OllamaToolCallingUnsupportedError(_tool_error_message(target_model))

    if not capabilities and not has_template_tools:
        # Fallback check: block well-known non-tool-calling base families when metadata lacks capabilities
        lower_name = target_model.lower()
        known_incompatible = ("tinyllama", "phi3:mini", "llama2", "orca-mini", "codellama", "gemma:2b")
        if any(lower_name.startswith(prefix) for prefix in known_incompatible):
            raise OllamaToolCallingUnsupportedError(_tool_error_message(target_model))

    return {
        "provider": "ollama",
        "base_url": url,
        "model": target_model,
        "capabilities": capabilities or ["inferred_from_template"],
        "tool_calling_supported": True,
    }


def get_llm(json_mode: bool = False, settings: Settings | None = None):
    """Instantiate configured LLM provider. Defaults strictly to Ollama with zero OpenAI dependency."""
    cfg = settings or get_settings()
    provider = cfg.llm_provider.lower()

    if provider == "ollama":
        kwargs: Dict[str, Any] = {
            "model": cfg.ollama_model,
            "base_url": cfg.ollama_base_url,
            "temperature": 0,
        }
        if json_mode:
            kwargs["format"] = "json"
        return ChatOllama(**kwargs)

    if provider == "openai":
        if not cfg.openai_api_key:
            raise RuntimeError(
                "LLM_PROVIDER is set to 'openai', but OPENAI_API_KEY is not configured. "
                "Set LLM_PROVIDER=ollama to run locally without an OpenAI key."
            )
        try:
            from langchain_openai import ChatOpenAI  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                "Optional package 'langchain-openai' is not installed. "
                "Install it only if you explicitly enable LLM_PROVIDER=openai."
            ) from exc

        model_name = cfg.openai_model or "gpt-4o-mini"
        logger.info("Using optional OpenAI provider with model %s", model_name)
        return ChatOpenAI(model=model_name, api_key=cfg.openai_api_key, temperature=0)

    if provider == "gemini":
        if not cfg.gemini_api_key:
            raise RuntimeError(
                "LLM_PROVIDER is set to 'gemini', but GEMINI_API_KEY is not configured."
            )
        try:
            from langchain_google_genai import ChatGoogleGenerativeAI  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                "Optional package 'langchain-google-genai' is not installed."
            ) from exc

        return ChatGoogleGenerativeAI(
            model=cfg.gemini_model,
            google_api_key=cfg.gemini_api_key,
            temperature=0,
        )

    raise ValueError(
        f"Unsupported LLM_PROVIDER '{cfg.llm_provider}'. Expected 'ollama' (default), 'openai', or 'gemini'."
    )


def translate_ollama_runtime_error(exc: Exception, model: str) -> Exception:
    """Provide clear diagnostic errors when Ollama rejects tool calls or is unreachable."""
    msg = str(exc)
    lower = msg.lower()
    if "does not support tools" in lower or "tool calling is not supported" in lower:
        return OllamaToolCallingUnsupportedError(_tool_error_message(model))
    if "connection" in lower or "refused" in lower or "failed to establish" in lower:
        return OllamaUnavailableError(
            f"Unable to reach Ollama service for model '{model}'. Ensure `ollama serve` is running."
        )
    return exc

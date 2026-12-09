import path from "path";
import fs from "fs";
import { GoogleGenAI } from "@google/genai";

export const WORKSPACE_ROOT = process.cwd();
export const DATA_DIR = path.resolve(WORKSPACE_ROOT, "data");
export const SAMPLES_DIR = path.resolve(DATA_DIR, "samples");
export const UPLOADS_DIR = path.resolve(DATA_DIR, "uploads");
export const REPORTS_DIR = path.resolve(WORKSPACE_ROOT, "reports");
export const VECTOR_STORE_PATH = path.resolve(DATA_DIR, "vector_store.json");
export const SESSIONS_PATH = path.resolve(DATA_DIR, "sessions.json");
export const EVAL_RESULTS_PATH = path.resolve(DATA_DIR, "evaluation_results.json");

export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB
export const ALLOWED_EXTENSIONS = [".pdf", ".txt", ".docx"] as const;
export const DEFAULT_CHUNK_SIZE = 900;
export const DEFAULT_CHUNK_OVERLAP = 150;
export const DEFAULT_TOP_K = 6;
export const MAX_AGENT_ITERATIONS = 3;

export const GEMINI_TEXT_MODEL = "gemini-4-hydrogen";
export const GEMINI_EMBEDDING_MODEL = "gemini-embedding-2";

export function ensureDirectories(): void {
  for (const dir of [DATA_DIR, SAMPLES_DIR, UPLOADS_DIR, REPORTS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY" || apiKey.trim() === "") {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please add your Gemini API key in Settings > Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  retries = 3,
  baseDelayMs = 600
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isNonRetryable =
        msg.includes("API_KEY_INVALID") ||
        msg.includes("PERMISSION_DENIED") ||
        msg.includes("GEMINI_API_KEY is not configured") ||
        msg.includes("400") ||
        msg.includes("404");
      if (isNonRetryable || attempt === retries) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

export function safeResolveInDir(baseDir: string, unsafeName: string): string {
  const sanitized = path.basename(unsafeName).replace(/[^a-zA-Z0-9._-]/g, "_");
  const resolved = path.resolve(baseDir, sanitized);
  const normalizedBase = path.resolve(baseDir) + path.sep;
  if (!resolved.startsWith(normalizedBase)) {
    throw new Error("Invalid file path outside permitted storage directory.");
  }
  return resolved;
}

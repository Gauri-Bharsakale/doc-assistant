import { vectorStore, type RetrievedChunk } from "../rag/vectorStore.ts";

export type ToolName =
  | "calculator"
  | "data_analysis"
  | "document_comparison"
  | "summary"
  | "retrieval";

export interface ToolCallRequest {
  tool: ToolName;
  purpose: string;
  arguments: Record<string, unknown>;
}

export interface ToolCallResult {
  tool: ToolName;
  purpose: string;
  arguments: Record<string, unknown>;
  status: "completed" | "failed";
  output: unknown;
  durationMs: number;
  error?: string;
}

/**
 * Safe recursive-descent mathematical expression evaluator (zero eval/Function).
 * Supports +, -, *, /, ^, %, parentheses, and helper functions:
 * abs, sqrt, round, min, max, sum, avg, diff, pct_change
 */
export function evaluateMathExpression(rawExpr: string): number {
  const expr = rawExpr.trim();
  if (!expr) throw new Error("Empty mathematical expression.");
  if (expr.length > 240) throw new Error("Expression exceeds maximum length.");

  let pos = 0;

  function skipWhitespace() {
    while (pos < expr.length && /\s/.test(expr[pos])) pos++;
  }

  function peek(): string {
    skipWhitespace();
    return expr[pos] ?? "";
  }

  function parseExpression(): number {
    let left = parseTerm();
    while (true) {
      const ch = peek();
      if (ch === "+") {
        pos++;
        left += parseTerm();
      } else if (ch === "-") {
        pos++;
        left -= parseTerm();
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (true) {
      const ch = peek();
      if (ch === "*") {
        pos++;
        left *= parsePower();
      } else if (ch === "/") {
        pos++;
        const right = parsePower();
        if (right === 0) throw new Error("Division by zero.");
        left /= right;
      } else if (ch === "%") {
        pos++;
        const right = parsePower();
        if (right === 0) throw new Error("Modulo by zero.");
        left %= right;
      } else {
        break;
      }
    }
    return left;
  }

  function parsePower(): number {
    const base = parseUnary();
    if (peek() === "^") {
      pos++;
      const exponent = parsePower();
      return Math.pow(base, exponent);
    }
    return base;
  }

  function parseUnary(): number {
    const ch = peek();
    if (ch === "-") {
      pos++;
      return -parseUnary();
    }
    if (ch === "+") {
      pos++;
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    skipWhitespace();
    const ch = expr[pos];
    if (ch === "(") {
      pos++;
      const val = parseExpression();
      if (peek() !== ")") {
        throw new Error("Mismatched parentheses in expression.");
      }
      pos++;
      return val;
    }

    // Number literal
    if (/[0-9.]/.test(ch ?? "")) {
      const start = pos;
      while (pos < expr.length && /[0-9._]/.test(expr[pos])) pos++;
      const numStr = expr.slice(start, pos).replace(/_/g, "");
      const num = Number(numStr);
      if (!Number.isFinite(num)) throw new Error(`Invalid number "${numStr}".`);
      return num;
    }

    // Function identifier
    if (/[a-zA-Z_]/.test(ch ?? "")) {
      const start = pos;
      while (pos < expr.length && /[a-zA-Z0-9_]/.test(expr[pos])) pos++;
      const fnName = expr.slice(start, pos).toLowerCase();
      if (peek() !== "(") {
        throw new Error(`Unexpected identifier "${fnName}" (expected function call).`);
      }
      pos++; // consume '('
      const args: number[] = [];
      if (peek() !== ")") {
        args.push(parseExpression());
        while (peek() === ",") {
          pos++;
          args.push(parseExpression());
        }
      }
      if (peek() !== ")") {
        throw new Error(`Missing closing ')' for function "${fnName}".`);
      }
      pos++;

      switch (fnName) {
        case "abs":
          if (args.length !== 1) throw new Error("abs expects 1 argument.");
          return Math.abs(args[0]);
        case "sqrt":
          if (args.length !== 1 || args[0] < 0) throw new Error("sqrt expects 1 non-negative argument.");
          return Math.sqrt(args[0]);
        case "round":
          if (args.length === 1) return Math.round(args[0]);
          if (args.length === 2) {
            const factor = Math.pow(10, args[1]);
            return Math.round(args[0] * factor) / factor;
          }
          throw new Error("round expects 1 or 2 arguments.");
        case "min":
          if (args.length === 0) throw new Error("min expects at least 1 argument.");
          return Math.min(...args);
        case "max":
          if (args.length === 0) throw new Error("max expects at least 1 argument.");
          return Math.max(...args);
        case "sum":
          return args.reduce((acc, v) => acc + v, 0);
        case "avg":
          if (args.length === 0) throw new Error("avg expects at least 1 argument.");
          return args.reduce((acc, v) => acc + v, 0) / args.length;
        case "diff":
          if (args.length !== 2) throw new Error("diff expects 2 arguments (a, b).");
          return args[0] - args[1];
        case "pct_change":
          if (args.length !== 2) throw new Error("pct_change expects 2 arguments (oldVal, newVal).");
          if (args[0] === 0) throw new Error("pct_change baseline cannot be 0.");
          return ((args[1] - args[0]) / Math.abs(args[0])) * 100;
        default:
          throw new Error(`Unsupported math function "${fnName}".`);
      }
    }

    throw new Error(`Unexpected character "${ch ?? "EOF"}" at position ${pos}.`);
  }

  const result = parseExpression();
  skipWhitespace();
  if (pos < expr.length) {
    throw new Error(`Unexpected trailing token "${expr.slice(pos)}".`);
  }
  if (!Number.isFinite(result)) {
    throw new Error("Calculation resulted in non-finite number.");
  }
  return Number(result.toFixed(6));
}

export interface DataSeriesItem {
  label: string;
  value: number;
  unit?: string;
  source?: string;
}

export function runDataAnalysis(items: DataSeriesItem[]) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("data_analysis requires a non-empty array of numeric records.");
  }
  const valid = items.filter((i) => typeof i.value === "number" && Number.isFinite(i.value));
  if (valid.length === 0) {
    throw new Error("No finite numeric values provided to data_analysis.");
  }

  const values = valid.map((v) => v.value);
  const sorted = [...valid].sort((a, b) => a.value - b.value);
  const sum = values.reduce((a, b) => a + b, 0);
  const mean = sum / values.length;
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[mid - 1].value + sorted[mid].value) / 2
      : sorted[mid].value;
  const minItem = sorted[0];
  const maxItem = sorted[sorted.length - 1];
  const spread = maxItem.value - minItem.value;
  const spreadPct = minItem.value !== 0 ? (spread / Math.abs(minItem.value)) * 100 : null;

  const pairwiseDeltas: Array<{
    from: string;
    to: string;
    difference: number;
    pctDifference: number | null;
  }> = [];

  for (let i = 0; i < valid.length - 1; i++) {
    const a = valid[i];
    const b = valid[i + 1];
    const diff = Number((b.value - a.value).toFixed(4));
    const pct =
      a.value !== 0 ? Number((((b.value - a.value) / Math.abs(a.value)) * 100).toFixed(2)) : null;
    pairwiseDeltas.push({
      from: a.label,
      to: b.label,
      difference: diff,
      pctDifference: pct,
    });
  }

  return {
    count: valid.length,
    sum: Number(sum.toFixed(4)),
    mean: Number(mean.toFixed(4)),
    median: Number(median.toFixed(4)),
    min: { label: minItem.label, value: minItem.value, source: minItem.source },
    max: { label: maxItem.label, value: maxItem.value, source: maxItem.source },
    spread: Number(spread.toFixed(4)),
    spreadPct: spreadPct !== null ? Number(spreadPct.toFixed(2)) : null,
    rankedDescending: [...valid].sort((a, b) => b.value - a.value),
    pairwiseDeltas,
  };
}

export async function executeTool(
  req: ToolCallRequest,
  contextChunks: RetrievedChunk[]
): Promise<ToolCallResult> {
  const started = Date.now();
  try {
    let output: unknown;

    switch (req.tool) {
      case "calculator": {
        const expression = String(req.arguments.expression ?? "");
        const unit = req.arguments.unit ? String(req.arguments.unit) : undefined;
        const value = evaluateMathExpression(expression);
        output = { expression, result: value, unit };
        break;
      }

      case "data_analysis": {
        const rawRecords = Array.isArray(req.arguments.records)
          ? (req.arguments.records as DataSeriesItem[])
          : [];
        output = runDataAnalysis(rawRecords);
        break;
      }

      case "document_comparison": {
        const dimensions = Array.isArray(req.arguments.dimensions)
          ? req.arguments.dimensions.map(String)
          : ["Key Facts"];
        const byDoc = new Map<string, RetrievedChunk[]>();
        for (const chunk of contextChunks) {
          const list = byDoc.get(chunk.documentName) ?? [];
          list.push(chunk);
          byDoc.set(chunk.documentName, list);
        }
        const matrix = dimensions.map((dim) => {
          const dimTerms = dim.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
          const entries: Record<string, { excerpts: string[]; pages: number[] }> = {};
          for (const [docName, chunks] of byDoc.entries()) {
            const matching = chunks.filter((c) =>
              dimTerms.some((t) => c.text.toLowerCase().includes(t))
            );
            const selected = (matching.length > 0 ? matching : chunks).slice(0, 2);
            entries[docName] = {
              excerpts: selected.map((s) => s.text.slice(0, 320)),
              pages: [...new Set(selected.map((s) => s.pageNumber))].sort((a, b) => a - b),
            };
          }
          return { dimension: dim, documents: entries };
        });
        output = {
          documentsCompared: [...byDoc.keys()],
          matrix,
        };
        break;
      }

      case "summary": {
        const targetDoc = req.arguments.documentName
          ? String(req.arguments.documentName)
          : undefined;
        const filtered = targetDoc
          ? contextChunks.filter((c) =>
              c.documentName.toLowerCase().includes(targetDoc.toLowerCase())
            )
          : contextChunks;
        const grouped = new Map<string, Array<{ page: number; excerpt: string }>>();
        for (const chunk of filtered) {
          const arr = grouped.get(chunk.documentName) ?? [];
          arr.push({ page: chunk.pageNumber, excerpt: chunk.text.slice(0, 360) });
          grouped.set(chunk.documentName, arr);
        }
        output = {
          documentCount: grouped.size,
          summaries: [...grouped.entries()].map(([documentName, snippets]) => ({
            documentName,
            pagesReferenced: [...new Set(snippets.map((s) => s.page))].sort((a, b) => a - b),
            keySnippets: snippets.slice(0, 4),
          })),
        };
        break;
      }

      case "retrieval": {
        const query = String(req.arguments.query ?? "");
        const topK = Number(req.arguments.topK ?? 5);
        if (!query.trim()) throw new Error("retrieval tool requires a non-empty query.");
        const hits = await vectorStore.search(query, Math.min(10, Math.max(1, topK)));
        output = {
          query,
          hitCount: hits.length,
          hits: hits.map((h) => ({
            documentName: h.documentName,
            pageNumber: h.pageNumber,
            score: h.score,
            preview: h.text.slice(0, 280),
          })),
          rawChunks: hits,
        };
        break;
      }

      default:
        throw new Error(`Unknown tool "${String(req.tool)}".`);
    }

    return {
      tool: req.tool,
      purpose: req.purpose,
      arguments: req.arguments,
      status: "completed",
      output,
      durationMs: Date.now() - started,
    };
  } catch (err: unknown) {
    return {
      tool: req.tool,
      purpose: req.purpose,
      arguments: req.arguments,
      status: "failed",
      output: null,
      durationMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

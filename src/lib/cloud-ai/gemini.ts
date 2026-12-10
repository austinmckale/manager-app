import { z } from "zod";

/**
 * Zero-dependency Google AI Studio (Gemini API) REST client.
 * Uses only free-tier multimodal models by default so running on Vercel stays $0
 * when no billing account is linked in Google AI Studio.
 */
export const GEMINI_FREE_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
] as const;

/**
 * High-RPM free-tier model order for transcription, photo inspection, and claim audits
 * (~15 RPM / 500 RPD on Flash-Lite vs ~5 RPM / 20 RPD on Hydrogen), reserving flagship
 * models for creative caption writing.
 */
export const GEMINI_FAST_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
] as const;

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const MODEL_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,79}$/i;

export type GeminiInlinePart = {
  inlineData: {
    mimeType: string;
    data: string;
  };
};

export type GeminiTextPart = {
  text: string;
};

export type GeminiPart = GeminiTextPart | GeminiInlinePart;

export type GeminiContent = {
  role: "user" | "model";
  parts: GeminiPart[];
};

export type GeminiResponse = {
  text: string;
  model: string;
};

export class GeminiError extends Error {
  status?: number;
  retryable: boolean;
  constructor(message: string, options?: { status?: number; retryable?: boolean }) {
    super(message);
    this.name = "GeminiError";
    this.status = options?.status;
    this.retryable = Boolean(options?.retryable);
  }
}

function safeEnv(env?: NodeJS.ProcessEnv | Record<string, string | undefined>): Record<string, string | undefined> {
  if (env) return env;
  if (typeof process !== "undefined" && process.env) return process.env;
  return {};
}

export function isGeminiConfigured(env?: NodeJS.ProcessEnv | Record<string, string | undefined>): boolean {
  return Boolean(safeEnv(env).GEMINI_API_KEY?.trim());
}

export function geminiModelChain(
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>,
  tier: "writer" | "fast" = "writer",
): string[] {
  const source = safeEnv(env);
  const override = source.GEMINI_MODEL?.trim() ?? "";
  const validOverride = MODEL_NAME_PATTERN.test(override) ? [override] : [];
  const defaults = tier === "fast" ? GEMINI_FAST_MODELS : GEMINI_FREE_MODELS;
  return [...new Set([...validOverride, ...defaults])];
}

export function geminiModelLabel(env?: NodeJS.ProcessEnv | Record<string, string | undefined>): string {
  return geminiModelChain(env, "writer")[0] ?? GEMINI_FREE_MODELS[0];
}

/** Strips accidental markdown JSON code fences and extracts the outermost JSON object if needed. */
export function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed);
  const unwrapped = (fenced ? fenced[1] : trimmed).trim();
  if (unwrapped.startsWith("{") || unwrapped.startsWith("[")) return unwrapped;
  const start = unwrapped.indexOf("{");
  const end = unwrapped.lastIndexOf("}");
  if (start >= 0 && end > start) return unwrapped.slice(start, end + 1);
  return unwrapped;
}

type GenerateOptions = {
  system: string;
  contents: GeminiContent[];
  temperature?: number;
  maxOutputTokens?: number;
  json?: boolean;
  timeoutMs?: number;
  deadlineMs?: number;
  tier?: "writer" | "fast";
  models?: string[];
  apiKey?: string;
  fetchImpl?: typeof fetch;
};

async function isInvalidKeyResponse(response: Response): Promise<boolean> {
  if (response.status === 401 || response.status === 403) return true;
  if (response.status !== 400) return false;
  try {
    const body = (await response.json()) as {
      error?: { message?: unknown; details?: Array<{ reason?: unknown }> };
    } | null;
    const reasons = body?.error?.details?.map((d) => String(d.reason ?? "")) ?? [];
    if (reasons.some((r) => /API_KEY_INVALID|API_KEY_EXPIRED|API_KEY_SERVICE_BLOCKED/i.test(r))) return true;
    const msg = typeof body?.error?.message === "string" ? body.error.message : "";
    return /api key not valid|invalid api key/i.test(msg);
  } catch {
    return false;
  }
}

/**
 * Calls Google AI Studio generateContent with automatic fallback across free-tier models
 * on 404 (model unavailable), 429 (quota/RPM hit), or 503 (temporary overload).
 * Respects an optional wall-clock deadlineMs so Vercel 60s functions settle cleanly.
 * Never puts the API key in the URL and never leaks secrets or payload contents in errors.
 */
export async function geminiGenerateContent(options: GenerateOptions): Promise<GeminiResponse> {
  const apiKey = (options.apiKey ?? safeEnv().GEMINI_API_KEY ?? "").trim();
  if (!apiKey) throw new GeminiError("Google AI Studio key is not configured.", { status: 401, retryable: false });

  const models = options.models?.length ? options.models : geminiModelChain(undefined, options.tier ?? "writer");
  const fetchFn = options.fetchImpl ?? fetch;
  const baseTimeoutMs = options.timeoutMs ?? 22_000;

  let lastError: GeminiError | null = null;

  for (const model of models) {
    if (!MODEL_NAME_PATTERN.test(model)) continue;
    let callTimeoutMs = baseTimeoutMs;
    if (typeof options.deadlineMs === "number") {
      const remaining = options.deadlineMs - Date.now();
      if (remaining <= 2_500) {
        throw new GeminiError("Google AI Studio time budget reached.", { retryable: true });
      }
      callTimeoutMs = Math.min(baseTimeoutMs, remaining);
    }

    const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;
    const isThinkingModel = /^gemini-(?:4|3\.8|3\.6|2\.5)/i.test(model);
    const generationConfig: Record<string, unknown> = {
      temperature: options.temperature ?? 0.2,
      maxOutputTokens: options.maxOutputTokens ?? 4096,
      ...(options.json ? { responseMimeType: "application/json" } : {}),
    };
    if (isThinkingModel) {
      generationConfig.thinkingConfig = {
        thinkingLevel: options.tier === "writer" ? "low" : "minimal",
      };
    }

    const payload = {
      systemInstruction: { parts: [{ text: options.system }] },
      contents: options.contents,
      generationConfig,
    };

    let response: Response;
    try {
      response = await fetchFn(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(callTimeoutMs),
        redirect: "error",
      });
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      lastError = new GeminiError(
        timedOut ? "Google AI Studio timed out." : "Google AI Studio request failed.",
        { retryable: true },
      );
      continue;
    }

    if (!response.ok) {
      if (await isInvalidKeyResponse(response)) {
        throw new GeminiError(`Google AI Studio returned HTTP ${response.status}.`, { status: 401, retryable: false });
      }
      const retryable = response.status === 404 || response.status === 429 || response.status === 500 || response.status === 503;
      lastError = new GeminiError(`Google AI Studio returned HTTP ${response.status}.`, { status: response.status, retryable });
      if (retryable) continue;
      throw lastError;
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      lastError = new GeminiError("Google AI Studio returned unreadable JSON.", { retryable: true });
      continue;
    }

    const candidate = (body as {
      candidates?: Array<{
        finishReason?: unknown;
        content?: { parts?: Array<{ text?: unknown; thought?: unknown }> };
      }>;
    } | null)?.candidates?.[0];

    const finishReason = typeof candidate?.finishReason === "string" ? candidate.finishReason : "";
    const text = candidate?.content?.parts
      ?.filter((part) => part.thought !== true)
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("")
      .trim() ?? "";

    if (!text) {
      lastError = new GeminiError("Google AI Studio returned an empty response.", { retryable: true });
      continue;
    }
    if (finishReason === "MAX_TOKENS" && options.json) {
      try {
        JSON.parse(extractJsonText(text));
      } catch {
        lastError = new GeminiError("Google AI Studio output was truncated.", { retryable: true });
        continue;
      }
    }

    return { text, model };
  }

  throw lastError ?? new GeminiError("Google AI Studio could not complete the request.", { retryable: true });
}

/**
 * Generates and strictly validates a JSON response with Zod, performing one clean repair pass
 * if the model emits invalid JSON or violates schema constraints.
 * On JSON repair, keeps fallback models available and omits bulky binary attachments when only
 * text formatting/schema needs repair.
 */
export async function geminiGenerateJson<T>(options: {
  system: string;
  parts: GeminiPart[];
  schema: z.ZodType<T>;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  deadlineMs?: number;
  tier?: "writer" | "fast";
  models?: string[];
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ data: T; model: string }> {
  const initialModels = options.models?.length ? options.models : geminiModelChain(undefined, options.tier ?? "writer");
  const contents: GeminiContent[] = [{ role: "user", parts: options.parts }];
  let lastRaw = "";
  let lastModel = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    const modelsForAttempt = attempt === 0 || !lastModel
      ? initialModels
      : [lastModel, ...initialModels.filter((m) => m !== lastModel)];

    const response = await geminiGenerateContent({
      system: options.system,
      contents,
      temperature: attempt === 0 ? (options.temperature ?? 0.2) : 0,
      maxOutputTokens: options.maxOutputTokens ?? 4096,
      json: true,
      timeoutMs: options.timeoutMs,
      deadlineMs: options.deadlineMs,
      tier: options.tier,
      models: modelsForAttempt,
      apiKey: options.apiKey,
      fetchImpl: options.fetchImpl,
    });
    lastRaw = response.text;
    lastModel = response.model;
    try {
      const parsed = JSON.parse(extractJsonText(response.text));
      const data = options.schema.parse(parsed);
      return { data, model: response.model };
    } catch (error) {
      if (attempt === 1) throw error;
      if (typeof options.deadlineMs === "number" && options.deadlineMs - Date.now() < 6_000) throw error;
      const issue = error instanceof z.ZodError
        ? error.issues.slice(0, 4).map((item) => `${item.path.join(".") || "root"}: ${item.message}`).join("; ")
        : "Response was not valid JSON.";
      // Strip bulky inline binary media on pure JSON schema repair so we don't re-upload 12 images.
      const textOnlyParts = options.parts.filter((part): part is GeminiTextPart => "text" in part);
      contents.length = 0;
      contents.push(
        { role: "user", parts: textOnlyParts.length ? textOnlyParts : [{ text: "Return the structured JSON requested." }] },
        { role: "model", parts: [{ text: lastRaw.slice(0, 6000) }] },
        { role: "user", parts: [{ text: `Return valid JSON only matching the requested schema. Fix these issues: ${issue}` }] },
      );
    }
  }

  throw new GeminiError("Google AI Studio returned invalid structured output.", { retryable: false });
}

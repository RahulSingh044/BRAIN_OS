import { jsonInstruction } from "./prompts/format.js";
import { tasks } from "./tasks.js";
import { geminiChatBody, geminiCompletion, geminiHeaders } from "./gemini.js";

export class InferenceError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = "InferenceError";
    this.code = code;
    this.status = status;
  }
}

function check(condition, message) {
  if (!condition) throw new InferenceError("invalid_input", message);
}

const hasText = value => typeof value === "string" && value.trim().length > 0;
const keyErrors = new Set([
  "invalid_api_key", "api_key_invalid", "api_key_expired", "api_key_revoked",
  "api_key_service_blocked", "api_key_ip_address_blocked", "api_key_http_referrer_blocked",
]);

function buildMessages(taskId, { system, history = [], prompt, image, format }) {
  check(hasText(prompt), "A non-empty prompt is required.");
  check(system === undefined || hasText(system), "Expected a system prompt.");
  check(Array.isArray(history), "Expected a message history array.");
  const messages = [];
  if (system) messages.push({ role: "system", content: system });
  if (format === "json") {
    if (system) messages[0].content += "\n" + jsonInstruction;
    else messages.push({ role: "system", content: jsonInstruction });
  }
  for (const entry of history) {
    check(["user", "assistant"].includes(entry?.role) && hasText(entry.content),
      "History must contain user or assistant text messages.");
    messages.push({ role: entry.role, content: entry.content });
  }

  if (image !== undefined) {
    check(taskId === "image_understanding", "Only image understanding accepts images.");
    check(typeof image === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image),
      "Provide a base64 PNG, JPEG or WebP data URL.");
    messages.push({ role: "user", content: [
      { type: "text", text: prompt },
      { type: "image_url", image_url: { url: image } },
    ] });
  } else {
    messages.push({ role: "user", content: prompt });
  }
  return messages;
}

// Never propagate provider response bodies, request headers or raw network errors.
function providerError(status, details) {
  if (!Number.isInteger(status)) status = undefined;
  const reasons = [details?.code, ...(Array.isArray(details?.details) ? details.details.map(d => d?.reason) : [])];
  const keyRejected = status === 401 ||
    reasons.some(reason => typeof reason === "string" && keyErrors.has(reason.toLowerCase()));
  if (keyRejected)
    return new InferenceError("invalid_api_key", "The provider rejected the saved API key. Test or replace it in AI providers.", status);
  if (status === 403)
    return new InferenceError("access_denied", "Check the saved key and model permissions.", status);
  if (status === 402 || (status === 429 && details?.code === "insufficient_quota"))
    return new InferenceError("insufficient_credits", "Check your provider credit balance.", status);
  if (status === 429)
    return new InferenceError("rate_limited", "Provider rate limit reached. Try again later.", status);
  if (status === 404)
    return new InferenceError("model_unavailable", "Check the selected model in Task models.", status);
  return new InferenceError("provider_error", "The provider could not complete this request.", status);
}

function parseCompletion(data, format) {
  const choice = data?.choices?.[0];
  if (choice?.finish_reason === "length")
    throw new InferenceError("truncated", "The model reached the token limit before finishing.");
  if (choice?.message?.refusal || choice?.finish_reason === "content_filter")
    throw new InferenceError("refused", "The provider declined this request.");
  const text = choice?.message?.content;
  if (!hasText(text) || choice.finish_reason === "error")
    throw new InferenceError("invalid_response", "The provider returned no usable answer.");

  let json = null;
  if (format === "json") {
    try {
      json = JSON.parse(text);
    } catch {
      throw new InferenceError("invalid_json", "The model returned malformed JSON.");
    }
    if (!json || typeof json !== "object" || Array.isArray(json))
      throw new InferenceError("invalid_json", "The model did not return a JSON object.");
  }
  const usage = data.usage;
  return {
    text, json, finishReason: choice.finish_reason ?? null,
    usage: usage ? {
      promptTokens: usage.prompt_tokens ?? null,
      completionTokens: usage.completion_tokens ?? null,
      totalTokens: usage.total_tokens ?? null,
    } : null,
  };
}

/**
 * Bind inference to the main process's private connection resolver.
 * @param {Function} resolve Returns the current saved connection for an eligible task.
 * @param {typeof fetch} request
 */
export function createInference(resolve, request = fetch) {
  /**
   * @param {string} taskId A prompt task from tasks.js.
   * @param {{prompt: string, system?: string, history?: Array<{role: "user"|"assistant", content: string}>,
   *   image?: string, format?: "text"|"json", temperature?: number, maxTokens?: number,
   *   timeoutMs?: number, signal?: AbortSignal}} options
   */
  return async function infer(taskId, options) {
    const task = tasks.find(t => t.id === taskId);
    check(task && taskId !== "embedding", "Choose a registered prompt task.");
    check(options && typeof options === "object", "Expected inference options.");
    const { format = "text", temperature = 0.2, maxTokens = 2048, timeoutMs = 60000, signal } = options;
    check(["text", "json"].includes(format), "Expected text or JSON output.");
    check(Number.isFinite(temperature) && temperature >= 0 && temperature <= 2, "Invalid temperature.");
    check(Number.isSafeInteger(maxTokens) && maxTokens > 0, "Expected a positive token limit.");
    check(Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2147483647, "Invalid timeout.");
    check(signal === undefined || signal instanceof AbortSignal, "Expected an AbortSignal.");
    if (signal?.aborted) throw new InferenceError("cancelled", "Request cancelled.");

    const messages = buildMessages(taskId, options);
    const config = resolve(task);
    const { provider, connectionId, model } = config;
    if (provider === "gemini") {
      const body = geminiChatBody(messages, { model, format, maxTokens, temperature });
      const data = await postJson(request, config, body, timeoutMs, signal);
      return { provider, connectionId, model, ...parseCompletion(geminiCompletion(data), format) };
    }
    const body = {
      model, messages, max_completion_tokens: maxTokens,
      ...(provider === "openai" ? { reasoning_effort: "none" } : { temperature }),
    };
    if (format === "json") body.response_format = { type: "json_object" };
    const data = await postJson(request, config, body, timeoutMs, signal);
    return { provider, connectionId, model, ...parseCompletion(data, format) };
  };
}

async function postJson(request, { endpoint, provider, key, reportKeyIssue }, body, timeoutMs, signal) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let data;
  try {
    const response = await request(endpoint, {
      method: "POST",
      headers: {
        ...(provider === "gemini" ? geminiHeaders(key) : { Authorization: "Bearer " + key }),
        "Content-Type": "application/json",
      },
      redirect: "error",
      signal: abort,
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const error = response.status === 400 || response.status === 403 || response.status === 429
        ? (await response.json().catch(() => null))?.error : undefined;
      throw providerError(response.status, error);
    }
    data = await response.json();
    if (data?.error) throw providerError(data.error.code, data.error);
    if (data?.choices?.[0]?.error) {
      const error = data.choices[0].error;
      throw providerError(error.code, error);
    }
  } catch (error) {
    if (error instanceof InferenceError) {
      if (error.code === "invalid_api_key" || error.code === "insufficient_credits") reportKeyIssue?.(error.code);
      throw error;
    }
    if (signal?.aborted) throw new InferenceError("cancelled", "Request cancelled.");
    if (timeout.aborted) throw new InferenceError("timeout", "The provider request timed out.");
    if (error instanceof SyntaxError)
      throw new InferenceError("invalid_response", "The provider returned an unreadable response.");
    throw new InferenceError("network", "Could not reach the provider.");
  }
  reportKeyIssue?.(null);
  return data;
}

export function createEmbeddings(resolve, request = fetch) {
  const task = tasks.find(t => t.id === "embedding");
  return async function embed(input, timeoutMs = 15000) {
    check(Array.isArray(input) && input.length && input.every(hasText), "Expected non-empty texts.");
    const config = resolve(task);
    const { provider, model } = config;
    const { dimensions, requestDimensions } = task.priority.find(p => p.provider === provider && p.model === model);
    let rows;
    if (provider === "gemini") {
      const requests = input.map(text => ({
        model: "models/" + model,
        content: { parts: [{ text }] },
        outputDimensionality: dimensions,
      }));
      const result = await postJson(request, config, { requests }, timeoutMs);
      rows = Array.isArray(result?.embeddings) && result.embeddings.map((row, index) => ({ index, embedding: row?.values }));
    } else {
      const body = { model, input, encoding_format: "float", ...(requestDimensions && { dimensions }) };
      const result = await postJson(request, config, body, timeoutMs);
      rows = result?.data;
    }
    if (!Array.isArray(rows) || rows.length !== input.length ||
        !rows.sort((a, b) => a?.index - b?.index).every((row, i) =>
          row?.index === i && Array.isArray(row.embedding) && row.embedding.length === dimensions &&
          row.embedding.every(n => Number.isFinite(n) && Number.isFinite(Math.fround(n))))) {
      throw new InferenceError("invalid_response", "The provider returned invalid embeddings.");
    }
    return rows.map(row => row.embedding);
  };
}

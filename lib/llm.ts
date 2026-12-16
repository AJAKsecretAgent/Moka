import OpenAI from "openai";
import { createHash } from "node:crypto";
import { config } from "./config";

export const CHAT_MODEL = "gpt-4o-mini";
export const EMBEDDING_MODEL = "text-embedding-3-small";
export const EMBEDDING_DIMS = 1536;

let client: OpenAI | null = null;
let clientKey: string | undefined;

function openai(): OpenAI | null {
  const key = config.openaiApiKey;
  if (!key) return null;
  if (!client || clientKey !== key) {
    client = new OpenAI({ apiKey: key, timeout: 12_000, maxRetries: 1 });
    clientKey = key;
  }
  return client;
}

/**
 * One JSON-mode chat call. Returns null when there is no key, the call
 * fails, or the reply is not a JSON object, so every caller keeps a
 * deterministic fallback.
 */
export async function chatJSON<T extends Record<string, unknown>>(
  system: string,
  user: string,
  options: { maxTokens?: number; temperature?: number } = {},
): Promise<T | null> {
  const api = openai();
  if (!api) return null;
  try {
    const response = await api.chat.completions.create({
      model: CHAT_MODEL,
      response_format: { type: "json_object" },
      temperature: options.temperature ?? 0.2,
      max_tokens: options.maxTokens ?? 300,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    });
    const raw = response.choices[0]?.message?.content;
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as T) : null;
  } catch (error) {
    console.warn("[llm] chat call failed:", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Deterministic stand-in for the OpenAI embedding: hashed bag of words,
 * L2-normalised, same width as the real one. Texts that share words land
 * near each other, which is enough for local work and tests.
 */
export function localEmbedding(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMS).fill(0);
  const words = text.toLowerCase().match(/[a-z0-9+#.]{2,}/g) ?? [];
  for (const word of words) {
    const digest = createHash("sha1").update(word).digest();
    const index = digest.readUInt32BE(0) % EMBEDDING_DIMS;
    vector[index] += digest[4] % 2 === 0 ? 1 : -1;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return norm === 0 ? vector : vector.map((value) => value / norm);
}

export async function embed(text: string): Promise<number[]> {
  const input = text.trim().slice(0, 6000) || "empty";
  const api = openai();
  if (!api) return localEmbedding(input);
  try {
    const response = await api.embeddings.create({ model: EMBEDDING_MODEL, input });
    const vector = response.data[0]?.embedding;
    if (vector && vector.length === EMBEDDING_DIMS) return vector;
  } catch (error) {
    console.warn("[llm] embedding call failed:", error instanceof Error ? error.message : error);
  }
  return localEmbedding(input);
}

export function asString(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

export function asStringArray(value: unknown, maxItems = 12, maxLength = 40): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const text = asString(item, maxLength);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

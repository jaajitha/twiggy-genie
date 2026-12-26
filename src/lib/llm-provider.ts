import os from 'node:os';
import { createGateway } from '@ai-sdk/gateway';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';

export interface LlmRuntimeOverride {
  provider?: string;
  apiKey?: string;
  model?: string;
  mode?: 'auto' | 'instant' | 'ollama' | 'byok';
}

export interface ResolvedModel {
  model: LanguageModel;
  providerName: string;
  modelId: string;
  costPer1MInputUsd: number;
  costPer1MOutputUsd: number;
}

async function findFittingOllamaModel(baseUrl: string, preferredModel: string): Promise<string | null> {
  const root = baseUrl.replace(/\/v1\/?$/, '');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 700);
    const res = await fetch(`${root}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      models?: Array<{ name: string; size?: number }>;
    };
    const models = data.models || [];
    if (models.length === 0) return null;

    const freeBytes = os.freemem();
    const force = process.env.OLLAMA_FORCE === '1';

    // Prefer preferred model if it fits in free RAM (or forced)
    const exact = models.find((m) => m.name === preferredModel);
    if (exact && (force || !exact.size || exact.size < freeBytes * 0.85)) {
      return exact.name;
    }

    // Otherwise pick any smaller tool-friendly model that comfortably fits
    const fitting = models
      .filter((m) => !m.size || m.size < freeBytes * 0.75)
      .sort((a, b) => (a.size ?? 0) - (b.size ?? 0));
    return fitting[0]?.name ?? null;
  } catch {
    return null;
  }
}

const groqCooldownUntil = new Map<string, number>();

const GROQ_FALLBACK_ORDER = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];

function prepareGroqBody(rawBody: string, targetModel: string): string {
  const body = JSON.parse(rawBody) as Record<string, unknown>;
  body.model = targetModel;
  if (Array.isArray(body.messages)) {
    body.messages = body.messages.map((m) => {
      if (m && typeof m === 'object' && 'reasoning_content' in m) {
        const cleaned = { ...(m as Record<string, unknown>) };
        delete cleaned.reasoning_content;
        return cleaned;
      }
      return m;
    });
  }
  if (targetModel.includes('qwen')) {
    body.reasoning_effort = 'none';
  } else if (targetModel.includes('gpt-oss')) {
    body.reasoning_effort = body.reasoning_effort ?? 'low';
  }
  if (typeof body.max_tokens === 'number' && body.max_tokens < 1200) {
    body.max_tokens = 1200;
  }
  return JSON.stringify(body);
}

/**
 * Groq Chat Completions rejects `reasoning_content` echoed back inside multi-turn
 * assistant tool-call messages, needs explicit token headroom, and benefits from
 * instant cross-model failover on 429 TPM rate limits or transient 400 parse errors.
 */
function createGroqFetch(modelId: string): typeof fetch {
  return async (input, init) => {
    if (!init?.body || typeof init.body !== 'string') {
      return fetch(input, init);
    }

    const now = Date.now();
    const candidates = [modelId, ...GROQ_FALLBACK_ORDER.filter((m) => m !== modelId)];
    const activeStart =
      (groqCooldownUntil.get(candidates[0]) ?? 0) > now && candidates[1]
        ? [candidates[1], candidates[0]]
        : candidates;

    let lastRes: Response | null = null;
    for (let i = 0; i < activeStart.length; i++) {
      const candidate = activeStart[i];
      let nextBody = init.body;
      try {
        nextBody = prepareGroqBody(init.body, candidate);
      } catch {
        // leave body untouched if non-JSON
      }
      const res = await fetch(input, { ...init, body: nextBody });
      if (res.ok) {
        return res;
      }
      lastRes = res;

      if (res.status === 429) {
        const retrySec = Number(res.headers.get('retry-after') || '10');
        groqCooldownUntil.set(candidate, Date.now() + Math.min(20, Math.max(4, retrySec)) * 1000);
        if (i + 1 < activeStart.length) {
          continue;
        }
      } else if (res.status === 400 && i + 1 < activeStart.length) {
        // Retry once on alternate model if Groq emits output_parse_failed / tool_use_failed
        const errBody = await res.clone().text().catch(() => '');
        if (/output_parse_failed|tool_use_failed/i.test(errBody)) {
          continue;
        }
      } else if (res.status >= 500 && i + 1 < activeStart.length) {
        continue;
      }
      return res;
    }
    return lastRes!;
  };
}

export async function resolveLanguageModelOptional(
  override?: LlmRuntimeOverride,
  options?: { allowOllama?: boolean }
): Promise<ResolvedModel | null> {
  if (override?.mode === 'instant') {
    return null;
  }

  // 1. Optional runtime override from Settings Drawer (BYOK in browser session)
  if (override?.apiKey && override.apiKey.trim()) {
    const key = override.apiKey.trim();
    const prov = (override.provider || 'gemini').toLowerCase();
    const modelName = override.model?.trim();

    if (prov === 'gateway') {
      const gw = createGateway({ apiKey: key });
      const id = modelName || 'google/gemini-2.5-flash';
      return {
        model: gw(id),
        providerName: 'vercel-ai-gateway',
        modelId: id,
        costPer1MInputUsd: 0.15,
        costPer1MOutputUsd: 0.6,
      };
    }
    if (prov === 'gemini' || prov === 'google') {
      const google = createGoogleGenerativeAI({ apiKey: key });
      const id = modelName || 'gemini-2.5-flash';
      return {
        model: google(id),
        providerName: 'google-gemini',
        modelId: id,
        costPer1MInputUsd: 0.15,
        costPer1MOutputUsd: 0.6,
      };
    }
    if (prov === 'groq') {
      const id = modelName || 'openai/gpt-oss-120b';
      const groq = createOpenAICompatible({
        name: 'groq',
        baseURL: 'https://api.groq.com/openai/v1',
        apiKey: key,
        fetch: createGroqFetch(id),
      });
      return {
        model: groq(id),
        providerName: 'groq',
        modelId: id,
        costPer1MInputUsd: 0.15,
        costPer1MOutputUsd: 0.6,
      };
    }
    if (prov === 'openrouter') {
      const or = createOpenAICompatible({
        name: 'openrouter',
        baseURL: 'https://openrouter.ai/api/v1',
        apiKey: key,
      });
      const id = modelName || 'google/gemini-2.5-flash';
      return {
        model: or(id),
        providerName: 'openrouter',
        modelId: id,
        costPer1MInputUsd: 0.15,
        costPer1MOutputUsd: 0.6,
      };
    }
    if (prov === 'openai') {
      const oai = createOpenAI({ apiKey: key });
      const id = modelName || 'gpt-4o-mini';
      return {
        model: oai(id),
        providerName: 'openai',
        modelId: id,
        costPer1MInputUsd: 0.15,
        costPer1MOutputUsd: 0.6,
      };
    }
  }

  // 2. Environment variables
  const gwKey =
    process.env.AI_GATEWAY_API_KEY ||
    (process.env.AI_GATEWAY_USE_OIDC === '1' ? process.env.VERCEL_OIDC_TOKEN : undefined);
  if (gwKey && !override?.provider) {
    const id = process.env.AI_GATEWAY_MODEL || 'google/gemini-2.5-flash';
    const gw = createGateway({ apiKey: gwKey });
    return {
      model: gw(id),
      providerName: 'vercel-ai-gateway',
      modelId: id,
      costPer1MInputUsd: 0.15,
      costPer1MOutputUsd: 0.6,
    };
  }

  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (geminiKey) {
    const google = createGoogleGenerativeAI({ apiKey: geminiKey });
    const id = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    return {
      model: google(id),
      providerName: 'google-gemini',
      modelId: id,
      costPer1MInputUsd: 0.15,
      costPer1MOutputUsd: 0.6,
    };
  }

  if (process.env.GROQ_API_KEY) {
    const id = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
    const groq = createOpenAICompatible({
      name: 'groq',
      baseURL: 'https://api.groq.com/openai/v1',
      apiKey: process.env.GROQ_API_KEY,
      fetch: createGroqFetch(id),
    });
    return {
      model: groq(id),
      providerName: 'groq',
      modelId: id,
      costPer1MInputUsd: 0.15,
      costPer1MOutputUsd: 0.6,
    };
  }

  if (process.env.OPENROUTER_API_KEY) {
    const or = createOpenAICompatible({
      name: 'openrouter',
      baseURL: 'https://openrouter.ai/api/v1',
      apiKey: process.env.OPENROUTER_API_KEY,
    });
    const id = process.env.OPENROUTER_MODEL || 'google/gemini-2.5-flash';
    return {
      model: or(id),
      providerName: 'openrouter',
      modelId: id,
      costPer1MInputUsd: 0.15,
      costPer1MOutputUsd: 0.6,
    };
  }

  if (process.env.OPENAI_API_KEY) {
    const oai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const id = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    return {
      model: oai(id),
      providerName: 'openai',
      modelId: id,
      costPer1MInputUsd: 0.15,
      costPer1MOutputUsd: 0.6,
    };
  }

  // 3. Local Ollama (when explicitly requested or allowed, and model fits in free memory)
  const allowOllama = options?.allowOllama ?? override?.mode === 'ollama';
  if (!allowOllama) {
    return null;
  }
  const ollamaUrl = process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434/v1';
  const preferredOllama = override?.model?.trim() || process.env.OLLAMA_MODEL || 'qwen2.5:3b';
  const fittingModel = await findFittingOllamaModel(ollamaUrl, preferredOllama);
  if (fittingModel) {
    const ollama = createOpenAICompatible({
      name: 'ollama',
      baseURL: ollamaUrl,
      apiKey: 'ollama',
    });
    return {
      model: ollama(fittingModel),
      providerName: 'ollama',
      modelId: fittingModel,
      costPer1MInputUsd: 0,
      costPer1MOutputUsd: 0,
    };
  }

  return null;
}

export async function resolveLanguageModel(
  override?: LlmRuntimeOverride
): Promise<ResolvedModel> {
  const resolved = await resolveLanguageModelOptional(override, { allowOllama: true });
  if (!resolved) {
    throw new Error(
      'No LLM provider configured or fitting Ollama model found. Set GEMINI_API_KEY / GROQ_API_KEY / AI_GATEWAY_API_KEY / OPENAI_API_KEY, or pull a compact Ollama model (e.g. ollama pull qwen2.5:3b).'
    );
  }
  return resolved;
}

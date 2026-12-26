import { createAgentUIStreamResponse, UIMessage } from 'ai';
import { authenticateRequest } from '@/lib/auth';
import { analyzeTurnConfirmationContext, createGenieAgent, extractPendingCartFromMessages } from '@/lib/agent';
import { getUserPreferenceMemory } from '@/lib/commerce';
import { createOfflineDemoStreamResponse } from '@/lib/demo-agent';
import { resolveLanguageModelOptional } from '@/lib/llm-provider';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request) {
  const user = await authenticateRequest(req);
  if (!user) {
    return new Response(JSON.stringify({ error: 'Please sign in to chat with Genie.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = (await req.json()) as {
      messages: UIMessage[];
      hinglishMode?: boolean;
      llmOverride?: {
        provider?: string;
        apiKey?: string;
        model?: string;
        mode?: 'auto' | 'instant' | 'ollama' | 'byok';
      };
    };

    const messages = Array.isArray(body.messages) ? body.messages : [];
    const headerKey = req.headers.get('x-llm-api-key') || body.llmOverride?.apiKey;
    const headerProvider = req.headers.get('x-llm-provider') || body.llmOverride?.provider;
    const headerModel = req.headers.get('x-llm-model') || body.llmOverride?.model;
    const mode = body.llmOverride?.mode || (headerKey ? 'byok' : 'auto');

    const resolvedModel = await resolveLanguageModelOptional(
      {
        mode,
        provider: headerProvider,
        apiKey: headerKey,
        model: headerModel,
      },
      { allowOllama: mode === 'ollama' }
    );
    const memory = await getUserPreferenceMemory(user.id);

    // Graceful zero-key interactive demo fallback when no cloud key or fitting Ollama model is loaded
    if (!resolvedModel) {
      return createOfflineDemoStreamResponse({
        user,
        messages,
        memory,
        hinglishMode: Boolean(body.hinglishMode),
      });
    }

    const turnContext = analyzeTurnConfirmationContext(messages);
    const pendingCartItems = extractPendingCartFromMessages(messages);

    const agent = createGenieAgent({
      resolvedModel,
      user,
      memory,
      turnContext,
      hinglishMode: Boolean(body.hinglishMode),
      pendingCartItems,
    });

    return createAgentUIStreamResponse({
      agent,
      uiMessages: messages,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Genie chat failed',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

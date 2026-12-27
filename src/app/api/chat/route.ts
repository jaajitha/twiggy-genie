import crypto from 'node:crypto';
import { createAgentUIStream, createUIMessageStream, createUIMessageStreamResponse, UIMessage } from 'ai';
import { authenticateRequest } from '@/lib/auth';
import { analyzeTurnConfirmationContext, createGenieAgent, extractPendingCartFromMessages } from '@/lib/agent';
import { getUserPreferenceMemory, previewOrder } from '@/lib/commerce';
import { createOfflineDemoStreamResponse } from '@/lib/demo-agent';
import { resolveLanguageModelOptional } from '@/lib/llm-provider';
import { enforceRateLimit } from '@/lib/rate-limit';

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

  const limited = enforceRateLimit(req, {
    bucket: 'chat',
    max: 25,
    windowMs: 60_000,
    userId: user.id,
  });
  if (limited) return limited;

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

    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages.length > 40 ? rawMessages.slice(-40) : rawMessages;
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

    const agentStream = await createAgentUIStream({
      agent,
      uiMessages: messages,
    });

    const safeStream = createUIMessageStream({
      execute: async ({ writer }) => {
        const reader = agentStream.getReader();
        let hasText = false;
        let sawAddToCartOk = false;
        let sawPreview = false;
        let lastPreview: Record<string, unknown> | null = null;
        let lastPlacedOrder: Record<string, unknown> | null = null;
        let finishChunk: Record<string, unknown> | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = value as Record<string, unknown>;
          if (chunk.type === 'text-delta' && typeof chunk.delta === 'string' && chunk.delta.length > 0) {
            hasText = true;
          } else if (chunk.type === 'tool-output-available') {
            const out = chunk.output as Record<string, unknown> | undefined;
            if (out?.confirmation_id) {
              sawPreview = true;
              lastPreview = out;
            } else if (out?.ok === true && out?.order) {
              lastPlacedOrder = out.order as Record<string, unknown>;
            } else if (out?.ok === true && out?.added_dish_name) {
              sawAddToCartOk = true;
            }
          } else if (chunk.type === 'finish') {
            finishChunk = chunk;
            break;
          }
          writer.write(chunk as Parameters<typeof writer.write>[0]);
        }

        if (!hasText && sawAddToCartOk && !sawPreview) {
          try {
            const callId = `call_${crypto.randomBytes(6).toString('hex')}`;
            writer.write({ type: 'start-step' });
            writer.write({ type: 'tool-input-available', toolCallId: callId, toolName: 'preview_order', input: {} });
            const prev = await previewOrder(user);
            const compactPrev = {
              confirmation_id: prev.confirmation_id,
              expires_at: prev.expires_at,
              delivery_address: prev.delivery_address,
              requires_high_value_confirmation: prev.requires_high_value_confirmation,
              exceeds_user_budget: prev.exceeds_user_budget,
              guardrail_warnings: prev.guardrail_warnings,
              cart: {
                item_count: prev.cart.item_count,
                total: prev.cart.total,
                estimated_eta_minutes: prev.cart.estimated_eta_minutes,
                restaurant_names: prev.cart.restaurant_names,
                exceeds_user_budget: prev.cart.exceeds_user_budget,
                exceeds_high_value_threshold: prev.cart.exceeds_high_value_threshold,
                items: prev.cart.items.map((i) => ({
                  dish_id: i.dish_id,
                  name: i.dish.name,
                  restaurant: i.restaurant.name,
                  quantity: i.quantity,
                  unit_price: i.dish.price,
                  line_total: i.dish.price * i.quantity,
                  eta_min: i.delivery_eta_minutes,
                })),
              },
            };
            lastPreview = compactPrev;
            writer.write({ type: 'tool-output-available', toolCallId: callId, output: compactPrev });
            writer.write({ type: 'finish-step' });
          } catch {
            // proceed cleanly
          }
        }

        if (!hasText && lastPlacedOrder) {
          const summary = `Order **#${String(lastPlacedOrder.id)}** placed at **${String(
            lastPlacedOrder.restaurant_name
          )}** — Status **${String(lastPlacedOrder.status)}**, Total **₹${String(
            lastPlacedOrder.total
          )}**, arriving in ~${String(lastPlacedOrder.estimated_eta_minutes)} mins!`;
          const txtId = `txt_${crypto.randomBytes(6).toString('hex')}`;
          writer.write({ type: 'text-start', id: txtId });
          writer.write({ type: 'text-delta', id: txtId, delta: summary });
          writer.write({ type: 'text-end', id: txtId });
        } else if (!hasText && lastPreview) {
          const cartObj = (lastPreview.cart ?? {}) as {
            total?: number;
            estimated_eta_minutes?: number;
            items?: Array<{ name?: string; quantity?: number; restaurant?: string }>;
          };
          const firstItem = cartObj.items?.[0];
          const confId = typeof lastPreview.confirmation_id === 'string' ? lastPreview.confirmation_id : '';
          const confNote = confId ? ` (Confirmation: ${confId})` : '';
          const summary = firstItem
            ? `Prepared **${firstItem.quantity ?? 1}× ${firstItem.name ?? 'item'}**${
                firstItem.restaurant ? ` from **${firstItem.restaurant}**` : ''
              } (**₹${cartObj.total ?? 0}**, arrives in ~${
                cartObj.estimated_eta_minutes ?? 25
              } mins).${confNote} Reply **yes** or click **Yes, Place Order** to confirm!`
            : `Your order preview is ready (Total **₹${cartObj.total ?? 0}**).${confNote} Reply **yes** to confirm!`;
          const txtId = `txt_${crypto.randomBytes(6).toString('hex')}`;
          writer.write({ type: 'text-start', id: txtId });
          writer.write({ type: 'text-delta', id: txtId, delta: summary });
          writer.write({ type: 'text-end', id: txtId });
        }

        if (finishChunk) {
          writer.write(finishChunk as Parameters<typeof writer.write>[0]);
        }
      },
    });

    return createUIMessageStreamResponse({ stream: safeStream });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Genie chat failed',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

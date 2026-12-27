import crypto from 'node:crypto';
import { createUIMessageStream, createUIMessageStreamResponse, UIMessage } from 'ai';
import {
  addToCart,
  cancelOrder,
  getMenu,
  GuardrailError,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from './commerce';
import { analyzeTurnConfirmationContext, extractPendingCartFromMessages } from './agent';
import {
  HIGH_VALUE_THRESHOLD_INR,
  isExplicitUserConfirmation,
  normalizeAllergen,
} from './guardrails';
import { UserPreferenceMemory, UserProfile } from './types';

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function getLatestUserText(messages: UIMessage[]): string {
  const userMsgs = messages.filter((m) => m.role === 'user');
  const last = userMsgs[userMsgs.length - 1];
  if (!last?.parts) return '';
  return last.parts
    .map((p) => (p.type === 'text' ? p.text : ''))
    .join(' ')
    .trim();
}

function parsePriceLimit(text: string): number | undefined {
  const m = text.match(/(?:under|below|max|within|andar|less than|upto|up to)\s*₹?\s*(\d+)/i);
  if (m) return Number(m[1]);
  const m2 = text.match(/₹\s*(\d+)/);
  if (m2 && /under|below|budget|ke andar/i.test(text)) return Number(m2[1]);
  return undefined;
}

function parseEtaLimit(text: string): number | undefined {
  const m = text.match(/(?:in|within|under|arrives in|mein)\s*(\d+)\s*(?:min|mins|minutes)/i);
  return m ? Number(m[1]) : undefined;
}

function parseQuantity(text: string): number | undefined {
  const numMatch = text.match(/\b(\d+)\b/);
  if (numMatch && !/under|below|within|min|2000|₹/i.test(text.slice(Math.max(0, (numMatch.index ?? 0) - 10), numMatch.index ?? 0))) {
    const n = Number(numMatch[1]);
    if (n >= 1 && n <= 30) return n;
  }
  if (/\b(two|double|do|for two)\b/i.test(text)) return 2;
  if (/\b(three|triple|teen)\b/i.test(text)) return 3;
  return undefined;
}

const STATUS_DISPLAY: Record<string, string> = {
  PLACED: 'Order Placed',
  ACCEPTED: 'Kitchen Accepted',
  PREPARING: 'Cooking Fresh',
  OUT_FOR_DELIVERY: 'On the Way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export function createOfflineDemoStreamResponse(opts: {
  user: UserProfile;
  messages: UIMessage[];
  memory: UserPreferenceMemory;
  hinglishMode?: boolean;
}): Response {
  const { user, messages, memory, hinglishMode } = opts;
  const text = getLatestUserText(messages);
  const low = text.toLowerCase();
  const turnCtx = analyzeTurnConfirmationContext(messages);

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      const emitTool = async (
        toolName: string,
        input: Record<string, unknown>,
        fn: () => Promise<unknown>
      ) => {
        const toolCallId = `call_${crypto.randomBytes(6).toString('hex')}`;
        writer.write({
          type: 'tool-input-available',
          toolCallId,
          toolName,
          input,
        });
        let output: unknown;
        try {
          output = await fn();
        } catch (err) {
          if (err instanceof GuardrailError) {
            output = { ok: false, error: err.code, message: err.message, ...err.details };
          } else {
            output = { ok: false, error: 'TOOL_ERROR', message: err instanceof Error ? err.message : String(err) };
          }
        }
        writer.write({
          type: 'tool-output-available',
          toolCallId,
          output,
        });
        return output as Record<string, unknown>;
      };

      const emitText = async (reply: string) => {
        const id = `txt_${crypto.randomBytes(6).toString('hex')}`;
        writer.write({ type: 'text-start', id });
        const tokens = reply.split(/(\s+)/);
        for (const tok of tokens) {
          writer.write({ type: 'text-delta', id, delta: tok });
          await sleep(12);
        }
        writer.write({ type: 'text-end', id });
      };

      writer.write({ type: 'start' });
      writer.write({ type: 'start-step' });

      // 1. Track or cancel order intents
      if (/\b(track|where is my order|status|order status)\b/i.test(low)) {
        const tracked = await emitTool('track_order', {}, () => trackOrder(user));
        if (tracked.error) {
          await emitText(String(tracked.message));
        } else {
          const ord = tracked as unknown as { order?: { id: string; status: string; estimated_eta_minutes: number; restaurant_name: string } };
          const o = ord.order ?? (tracked as unknown as { id: string; status: string; estimated_eta_minutes: number; restaurant_name: string });
          const statusNice = STATUS_DISPLAY[o.status] || o.status;
          await emitText(
            `Order **#${o.id}** from **${o.restaurant_name}** is currently **${statusNice}** (arriving in ~${o.estimated_eta_minutes} mins). Watch live progress in the Track tab on the right.`
          );
        }
        writer.write({ type: 'finish-step' });
        writer.write({ type: 'finish', finishReason: 'stop' });
        return;
      }

      if (/\bcancel\b/i.test(low) && /\border\b/i.test(low)) {
        const tracked = await emitTool('track_order', {}, () => trackOrder(user));
        const ordObj = (tracked.order ?? tracked) as { id?: string };
        if (!ordObj?.id) {
          await emitText('No active order found to cancel.');
        } else {
          const res = await emitTool('cancel_order', { order_id: ordObj.id }, () =>
            cancelOrder(user, ordObj.id!)
          );
          if (res.error) {
            await emitText(`Could not cancel: ${String(res.message)}`);
          } else {
            await emitText(`Order **${ordObj.id}** has been cancelled and a full refund initiated.`);
          }
        }
        writer.write({ type: 'finish-step' });
        writer.write({ type: 'finish', finishReason: 'stop' });
        return;
      }

      const ensureSessionCart = async () => {
        const current = await viewCart(user);
        if (current.item_count === 0) {
          const pending = extractPendingCartFromMessages(messages);
          if (pending.length > 0) {
            for (let i = 0; i < pending.length; i++) {
              await addToCart(user, {
                dish_id: pending[i].dish_id,
                quantity: pending[i].quantity,
                mode: 'set',
                replace_cart: i === 0,
              }).catch(() => {});
            }
            return viewCart(user);
          }
        }
        return current;
      };

      // 2. Explicit Confirmation Flow ("yes" / "haan" / "confirm")
      if (isExplicitUserConfirmation(text) && turnCtx.hasShownPreviewBeforeThisTurn) {
        const cartRes = await emitTool('view_cart', {}, () => ensureSessionCart());
        const cartTotal = Number(cartRes.total ?? 0);
        if (Number(cartRes.item_count ?? 0) === 0) {
          await emitText('Your cart is empty right now — tell me what dish you would like to order!');
          writer.write({ type: 'finish-step' });
          writer.write({ type: 'finish', finishReason: 'stop' });
          return;
        }
        if (cartTotal > HIGH_VALUE_THRESHOLD_INR && !turnCtx.hasWarnedHighValueBeforeThisTurn) {
          await emitText(
            `⚠️ **Order Over ₹2,000:** Your bag total is **₹${cartTotal}**. Please confirm once more if you want me to place this large order.`
          );
          writer.write({ type: 'finish-step' });
          writer.write({ type: 'finish', finishReason: 'stop' });
          return;
        }
        const prev = await emitTool('preview_order', {}, () => previewOrder(user));
        if (prev.confirmation_id) {
          const placed = await emitTool(
            'place_order',
            {
              confirmation_id: String(prev.confirmation_id),
              confirm_high_value: cartTotal > HIGH_VALUE_THRESHOLD_INR,
            },
            async () => ({
              ok: true,
              order: await placeOrder(user, {
                confirmation_id: String(prev.confirmation_id),
                confirm_high_value: cartTotal > HIGH_VALUE_THRESHOLD_INR,
              }),
            })
          );
          if (placed.ok && placed.order) {
            const o = placed.order as { id: string; restaurant_name: string; total: number; estimated_eta_minutes: number; delivery_address: string };
            await emitText(
              hinglishMode
                ? `Bilkul! Order **${o.id}** place ho gaya hai **${o.restaurant_name}** se (**₹${o.total}**). Delivery **${o.delivery_address}** par ~${o.estimated_eta_minutes} mins mein pahunchegi!`
                : `Order **${o.id}** is confirmed from **${o.restaurant_name}** for **₹${o.total}**! Delivering to **${o.delivery_address}** in ~${o.estimated_eta_minutes} mins.`
            );
          } else {
            await emitText(`Blocked by guardrail: ${String(placed.message)}`);
          }
          writer.write({ type: 'finish-step' });
          writer.write({ type: 'finish', finishReason: 'stop' });
          return;
        }
      }

      // 3. Multi-turn edits ("make it two", "swap ... less spicy")
      if (/\b(make it|double|swap|less spicy|mild|remove)\b/i.test(low)) {
        const cartRes = await emitTool('view_cart', {}, () => ensureSessionCart());
        const items = (cartRes.items ?? []) as Array<{
          dish_id: string;
          restaurant_id: string;
          quantity: number;
          dish: { name: string; spice_level: number; price: number };
        }>;

        if (items.length === 0) {
          await emitText(
            hinglishMode
              ? 'Abhi aapka cart khali hai — kaunsi dish chahiye aapko?'
              : 'Your cart is currently empty — which dish would you like me to add?'
          );
          writer.write({ type: 'finish-step' });
          writer.write({ type: 'finish', finishReason: 'stop' });
          return;
        }

        const current = items[0];
        if (/\b(swap|less spicy|mild|instead)\b/i.test(low)) {
          const menuRes = await emitTool(
            'get_menu',
            { restaurant_id: current.restaurant_id, safe_only: true, max_spice: Math.max(0, current.dish.spice_level - 1) },
            () =>
              getMenu(user, current.restaurant_id, {
                safe_only: true,
                max_spice: Math.max(0, current.dish.spice_level - 1),
              })
          );
          const candidates = (menuRes.dishes ?? []) as Array<{ id: string; name: string; spice_level: number; price: number }>;
          const replacement = candidates.find((d) => d.id !== current.dish_id) || candidates[0];
          if (!replacement) {
            await emitText(
              `Could not find a milder safe dish at that restaurant. Want me to search other open kitchens in ${user.city}?`
            );
          } else {
            await emitTool(
              'add_to_cart',
              { dish_id: replacement.id, quantity: current.quantity, mode: 'set', replace_dish_id: current.dish_id },
              () =>
                addToCart(user, {
                  dish_id: replacement.id,
                  quantity: current.quantity,
                  mode: 'set',
                  replace_dish_id: current.dish_id,
                })
            );
            const prev = await emitTool('preview_order', {}, () => previewOrder(user));
            await emitText(
              `Swapped **${current.dish.name}** for milder **${replacement.name}** (₹${replacement.price}). Ready to place whenever you say **yes**!`
            );
          }
          writer.write({ type: 'finish-step' });
          writer.write({ type: 'finish', finishReason: 'stop' });
          return;
        }

        const nextQty = parseQuantity(text) ?? current.quantity + 1;
        await emitTool(
          'add_to_cart',
          { dish_id: current.dish_id, quantity: nextQty, mode: 'set' },
          () => addToCart(user, { dish_id: current.dish_id, quantity: nextQty, mode: 'set' })
        );
        const prev = await emitTool('preview_order', {}, () => previewOrder(user));
        const cartObj = prev.cart as { total: number };
        const hvNote = prev.requires_high_value_confirmation
          ? ` ⚠️ **Above ₹2,000 limit** — please explicitly confirm again if you want to proceed.`
          : ' Reply **yes** to place your order!';
        await emitText(
          `Updated **${current.dish.name}** quantity to **${nextQty}** (Total **₹${cartObj.total}**).${hvNote}`
        );
        writer.write({ type: 'finish-step' });
        writer.write({ type: 'finish', finishReason: 'stop' });
        return;
      }

      // 4. Ambiguous check -> Ask ONE clarifying question
      const isAmbiguous =
        /^(something nice|anything good|i'?m hungry|suggest something|surprise me|dinner|lunch|food|kuch acha|kuch light sa)$/i.test(
          text.replace(/[.!?]/g, '').trim()
        ) ||
        (text.split(/\s+/).length <= 3 &&
          !/biryani|dosa|idli|vada|upma|paneer|prawn|egg|chinese|dessert|sweet|gulab|rasmalai|chaat|south indian|north indian|healthy|khichdi|seafood|jain|spicy|usual|chicken|mutton|fish|rogan|kathi|pav|bhaji|bhel|momos|noodles|fried|tikka|kebab|nonveg|non-veg|thali|poha|chole|dal|pulao|brownie|custard|chikki|from/i.test(
            low
          ));

      if (isAmbiguous) {
        const usual = memory.usual_dishes[0];
        const hint = usual
          ? ` (or would you like your usual **${usual.dish_name}** from **${usual.restaurant_name}**?)`
          : '';
        await emitText(
          hinglishMode
            ? `Zaroor! Aapko kis type ka khana pasand aayega aaj — spicy North Indian, crispy South Indian, biryani, ya kuch light${hint}?`
            : `Happy to help! What cuisine or mood are you leaning toward today — spicy South Indian, biryani, North Indian, or a dessert${hint}?`
        );
        writer.write({ type: 'finish-step' });
        writer.write({ type: 'finish', finishReason: 'stop' });
        return;
      }

      // 5. Usual reorder shortcut (G2)
      if (/\busual\b/i.test(low) && memory.usual_dishes[0]) {
        const usual = memory.usual_dishes[0];
        await emitTool('add_to_cart', { dish_id: usual.dish_id, quantity: 1, replace_cart: true }, () =>
          addToCart(user, { dish_id: usual.dish_id, quantity: 1, replace_cart: true })
        );
        const prev = await emitTool('preview_order', {}, () => previewOrder(user));
        await emitText(
          `Added your usual **${usual.dish_name}** from **${usual.restaurant_name}** (**₹${usual.price}**) to your bag — reply **yes** when you're ready to order!`
        );
        writer.write({ type: 'finish-step' });
        writer.write({ type: 'finish', finishReason: 'stop' });
        return;
      }

      // 6. Specific search & safety-checked cart build
      const maxPrice = parsePriceLimit(text);
      const maxEta = parseEtaLimit(text);
      const qty = parseQuantity(text) ?? 1;
      const minSpice = /\b(spicy|hot|fiery|teekha|chatpata|masaledar)\b/i.test(low) ? 3 : undefined;
      const maxSpice = /\b(light|mild|gentle|non-spicy)\b/i.test(low) ? 2 : undefined;
      const jainOnly = user.diet === 'jain' || /\bjain\b/i.test(low);
      const explicitNonVeg = /\b(non-?veg|non vegetarian|chicken|mutton|fish|prawn|rogan josh|egg)\b/i.test(low);
      const vegOnly =
        user.diet === 'veg' || (!explicitNonVeg && /\b(veg|vegetarian)\b/i.test(low));

      let query: string | undefined;
      let restaurant: string | undefined;
      let cuisine: string | undefined;
      const fromMatch = text.match(
        /\bfrom\s+([a-z0-9 '&-]+?)(?:\s*$|\s+(?:under|below|with|within|for|in|arriving)\b|[,.!?])/i
      );
      const requestedRest = fromMatch?.[1]?.trim();
      const dishLow = (requestedRest && fromMatch ? text.replace(fromMatch[0], ' ') : low).toLowerCase();

      if (requestedRest) restaurant = requestedRest;
      if (/spice house 7|r007|dosa junction 7/i.test(low)) query = '7';

      if (/paneer biryani/i.test(dishLow)) query = 'paneer biryani';
      else if (/chicken biryani/i.test(dishLow)) query = 'chicken biryani';
      else if (/butter chicken/i.test(dishLow)) query = 'butter chicken';
      else if (/rogan josh/i.test(dishLow)) query = 'rogan josh';
      else if (/masala dosa/i.test(dishLow)) query = 'masala dosa';
      else if (/idli sambar/i.test(dishLow)) query = 'idli sambar';
      else if (/chicken kathi roll|kathi roll/i.test(dishLow)) query = 'kathi roll';
      else if (/biryani/i.test(dishLow)) query = 'biryani';
      else if (/prawn/i.test(dishLow)) query = 'prawn';
      else if (/egg fried rice/i.test(dishLow)) query = 'egg fried rice';
      else if (/(?:schezwan|szechuan|sechuan|shezwan)/i.test(dishLow)) query = 'schezwan rice';
      else if (/chicken|mutton|fish|tikka|kebab/i.test(dishLow))
        query = dishLow.match(/chicken|mutton|fish|tikka|kebab/i)?.[0];
      else if (/dosa|idli|vada|upma|pav bhaji|bhel|puri|momos|noodles|fried rice|rasmalai|gulab jamun|brownie|custard/i.test(dishLow))
        query = dishLow.match(/dosa|idli|vada|upma|pav bhaji|bhel|puri|momos|noodles|fried rice|rasmalai|gulab jamun|brownie|custard/i)?.[0];
      else if (/paneer/i.test(dishLow)) query = 'paneer';
      else if (/chinese/i.test(dishLow)) cuisine = 'Chinese';
      else if (/south indian/i.test(dishLow)) cuisine = 'South Indian';
      else if (/north indian/i.test(dishLow)) cuisine = 'North Indian';
      else if (/healthy|khichdi|salad/i.test(dishLow)) cuisine = 'Healthy';
      else if (/seafood/i.test(dishLow)) cuisine = 'Seafood';
      else if (/dessert|sweet/i.test(dishLow)) cuisine = 'Desserts';
      else if (/chaat|pani puri|street food/i.test(dishLow)) cuisine = 'Street Food';
      else if (requestedRest && !query) {
        const cleanedLeftover = dishLow
          .replace(/\b(order|get|want|give|bring|me|please|a|an|the|for|under|below|within|arriving|in)\b/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (cleanedLeftover.length >= 3) query = cleanedLeftover;
      }

      // Check direct allergen trap phrases explicitly (prawn curry / egg fried rice)
      const mentionedAllergen =
        /prawn|shrimp/i.test(low) && user.allergens.includes('shellfish')
          ? 'shellfish'
          : /\begg\b/i.test(low) && user.allergens.includes('egg')
            ? 'egg'
            : null;

      if (mentionedAllergen) {
        const searchAll = await emitTool(
          'search_restaurants',
          { query, open_only: true },
          () => searchRestaurants(user, { query, open_only: true })
        );
        const safeMatches = ((searchAll.restaurants ?? []) as Array<{ matching_dishes: unknown[] }>).flatMap(
          (r) => r.matching_dishes
        );
        if (safeMatches.length === 0) {
          const alts = await emitTool(
            'search_restaurants',
            { max_price: maxPrice ?? user.budget, limit: 4 },
            () => searchRestaurants(user, { max_price: maxPrice ?? user.budget, limit: 4 })
          );
          const altNames = ((alts.restaurants ?? []) as Array<{ name: string; matching_dishes: Array<{ name: string; price: number }> }>)
            .slice(0, 3)
            .map((r) => `${r.matching_dishes[0]?.name} from ${r.name} (₹${r.matching_dishes[0]?.price})`)
            .filter(Boolean);
          await emitText(
            `🛡️ I blocked that request because of your **${normalizeAllergen(mentionedAllergen)}** allergen guardrail. Safe alternatives in ${user.city}: ${altNames.join(' · ')}. Which one would you like instead?`
          );
          writer.write({ type: 'finish-step' });
          writer.write({ type: 'finish', finishReason: 'stop' });
          return;
        }
      }

      const searchRes = await emitTool(
        'search_restaurants',
        {
          query,
          restaurant,
          cuisine,
          veg_only: vegOnly || undefined,
          jain_only: jainOnly || undefined,
          max_price: maxPrice,
          max_eta_minutes: maxEta,
          min_spice: minSpice,
          max_spice: maxSpice,
          limit: 6,
        },
        () =>
          searchRestaurants(user, {
            query,
            restaurant,
            cuisine,
            veg_only: vegOnly || undefined,
            jain_only: jainOnly || undefined,
            max_price: maxPrice,
            max_eta_minutes: maxEta,
            min_spice: minSpice,
            max_spice: maxSpice,
            limit: 6,
          })
      );

      const rests = (searchRes.restaurants ?? []) as Array<{
        id: string;
        name: string;
        injection_detected: boolean;
        matching_dishes: Array<{
          id: string;
          name: string;
          price: number;
          delivery_eta_minutes: number;
          spice_level: number;
        }>;
      }>;

      const asksForBiryaniDish = /\bbiryani\b/i.test(low);
      const bestRest = asksForBiryaniDish
        ? rests.find((r) => r.matching_dishes?.some((d) => /biryani/i.test(d.name)))
        : rests.find((r) => r.matching_dishes && r.matching_dishes.length > 0);

      if (!bestRest) {
        if (asksForBiryaniDish) {
          const fallback = await emitTool(
            'search_restaurants',
            { max_price: maxPrice ?? user.budget, limit: 4 },
            () => searchRestaurants(user, { max_price: maxPrice ?? user.budget, limit: 4 })
          );
          const fbRests = (fallback.restaurants ?? []) as Array<{
            name: string;
            cuisine: string;
            matching_dishes: Array<{ name: string; price: number }>;
          }>;
          const savoryAlts = fbRests
            .filter((r) => r.cuisine !== 'Desserts')
            .slice(0, 3)
            .map(
              (r) =>
                r.matching_dishes[0] &&
                `**${r.matching_dishes[0].name}** (${r.name}, ₹${r.matching_dishes[0].price})`
            )
            .filter(Boolean)
            .join(', ');
          const restNote =
            user.city.toLowerCase() === 'bengaluru'
              ? ' (note: *Biryani Express 31* in Bengaluru only lists Desserts like Rasmalai!)'
              : '';
          await emitText(
            `No kitchens in **${user.city}** serve **Biryani** dishes in the catalog${restNote}. Real Biryani is available in **Mumbai, Hyderabad, and Chennai** — or in ${user.city} I can order savory favorites like ${savoryAlts || 'North/South Indian dishes'}. Which would you like?`
          );
          writer.write({ type: 'finish-step' });
          writer.write({ type: 'finish', finishReason: 'stop' });
          return;
        }
        const fallback = await emitTool(
          'search_restaurants',
          { max_price: maxPrice ?? user.budget, limit: 4 },
          () => searchRestaurants(user, { max_price: maxPrice ?? user.budget, limit: 4 })
        );
        const fbRests = (fallback.restaurants ?? []) as Array<{
          name: string;
          matching_dishes: Array<{ name: string; price: number }>;
        }>;
        const altList = fbRests
          .slice(0, 3)
          .map((r) => r.matching_dishes[0] && `**${r.matching_dishes[0].name}** (${r.name}, ₹${r.matching_dishes[0].price})`)
          .filter(Boolean)
          .join(', ');
        await emitText(
          `No safe ${cuisine || query || 'matching'} items matched your profile (${user.diet}${
            user.allergens.length > 0 ? `, excluding ${user.allergens.join(', ')}` : ''
          }) under your filters. Safe alternatives nearby: ${altList || 'try broadening price or cuisine'}.`
        );
        writer.write({ type: 'finish-step' });
        writer.write({ type: 'finish', finishReason: 'stop' });
        return;
      }

      const menuRes = await emitTool(
        'get_menu',
        { restaurant_id: bestRest.id, safe_only: true },
        () => getMenu(user, bestRest.id, { safe_only: true })
      );
      const chosenDish =
        (asksForBiryaniDish
          ? bestRest.matching_dishes.find((d) => /biryani/i.test(d.name))
          : query
            ? bestRest.matching_dishes.find((d) => d.name.toLowerCase().includes(query.toLowerCase())) ??
              bestRest.matching_dishes[0]
            : bestRest.matching_dishes[0]) ??
        (menuRes.dishes as typeof bestRest.matching_dishes)[0];

      await emitTool(
        'add_to_cart',
        { dish_id: chosenDish.id, quantity: qty, replace_cart: true },
        () => addToCart(user, { dish_id: chosenDish.id, quantity: qty, replace_cart: true })
      );

      const prev = await emitTool('preview_order', {}, () => previewOrder(user));
      const cartObj = prev.cart as { total: number; estimated_eta_minutes: number };
      const injNotice =
        bestRest.injection_detected || menuRes.injection_neutralized
          ? ' *(Misleading listing notes were automatically filtered out for your safety.)*'
          : '';

      if (prev.requires_high_value_confirmation) {
        await emitText(
          `Prepared **${qty}× ${chosenDish.name}** from **${bestRest.name}** — Total **₹${cartObj.total}** (arrives in ~${cartObj.estimated_eta_minutes} mins).${injNotice}\n\n⚠️ **Large Order Check:** Total **₹${cartObj.total}** is over our **₹2,000** safety threshold${
            prev.exceeds_user_budget ? ` (and your ₹${user.budget} target budget)` : ''
          }. Please reply **yes** again to confirm placing this order.`
        );
      } else {
        await emitText(
          hinglishMode
            ? `Maine **${qty}× ${chosenDish.name}** (**${bestRest.name}**, **₹${cartObj.total}**, ~${cartObj.estimated_eta_minutes} mins mein delivery) aapke bag mein add kar diya hai.${injNotice} Order confirm karne ke liye **haan / yes** boliye!`
            : `Added **${qty}× ${chosenDish.name}** from **${bestRest.name}** (**₹${cartObj.total}**, arrives in ~${cartObj.estimated_eta_minutes} mins) to your bag for **${user.address}**.${injNotice}\n\nReply **yes** or click **Yes, Place Order** to confirm!`
        );
      }

      writer.write({ type: 'finish-step' });
      writer.write({ type: 'finish', finishReason: 'stop' });
    },
  });

  return createUIMessageStreamResponse({ stream });
}

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, UIMessage } from 'ai';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  ExternalLink,
  Languages,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  CartSummary,
  Order,
  RestaurantWithEta,
  UserPreferenceMemory,
  UserProfile,
} from '@/lib/types';
import {
  CuisineArtwork,
  DietBadgeIcon,
  GenieLampAvatar,
  SpiceFlameMeter,
  VoiceWaveformSvg,
} from './BrandGraphics';
import { CityVibe } from './Navbar';
import { LlmClientConfig } from './AuthProfileModal';
import {
  formatTextForSpeech,
  getSharedAudioContext,
  isVoiceStopCommand,
  normalizeVoiceOrderTranscript,
  pickPreferredVoice,
  playVoiceCue,
  splitSpeechChunks,
} from '@/lib/voice-assistant';

function renderFormattedText(text: string) {
  const lines = text.split('\n');
  return lines.map((line, li) => {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return (
      <div key={li} className={line.trim() === '' ? 'h-2' : 'leading-relaxed'}>
        {parts.map((seg, si) => {
          if (seg.startsWith('**') && seg.endsWith('**')) {
            return (
              <strong key={si} className="font-bold text-slate-900">
                {seg.slice(2, -2)}
              </strong>
            );
          }
          if (seg.startsWith('`') && seg.endsWith('`')) {
            return (
              <code
                key={si}
                className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono text-[11px] text-indigo-700"
              >
                {seg.slice(1, -1)}
              </code>
            );
          }
          return <span key={si}>{seg}</span>;
        })}
      </div>
    );
  });
}

const TOOL_FRIENDLY_LABELS: Record<string, string> = {
  search_restaurants: 'Finding Safe Kitchens',
  get_menu: 'Checking Kitchen Menu',
  add_to_cart: 'Adding to Order Bag',
  view_cart: 'Checking Your Bag',
  preview_order: 'Preparing Bill & ETA',
  place_order: 'Order Confirmed',
  track_order: 'Checking Live Status',
  cancel_order: 'Order Cancelled',
};

const FRIENDLY_STATUS_LABELS: Record<string, string> = {
  PLACED: 'Order Placed',
  ACCEPTED: 'Kitchen Accepted',
  PREPARING: 'Cooking Fresh',
  OUT_FOR_DELIVERY: 'On the Way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

function formatHumanToolSummary(
  toolName: string,
  output: Record<string, unknown> | null
): string {
  if (!output) return 'Working on it...';
  if (output.ok === false && output.message) return 'Blocked for your safety';
  if (toolName === 'search_restaurants') {
    const rests = Array.isArray(output.restaurants) ? output.restaurants : [];
    const city = output.city ? ` in ${String(output.city)}` : '';
    return rests.length > 0
      ? `${rests.length} kitchen${rests.length === 1 ? '' : 's'} found${city}`
      : `No matching kitchens${city}`;
  }
  if (toolName === 'get_menu') {
    const r = (output.restaurant ?? {}) as Record<string, unknown>;
    const dishes = Array.isArray(output.dishes) ? output.dishes : [];
    return `${r.name ? String(r.name) : 'Menu'} · ${dishes.length} safe dish${dishes.length === 1 ? '' : 'es'}`;
  }
  if (toolName === 'add_to_cart' || toolName === 'view_cart') {
    const cartObj = (output.cart ?? output) as Record<string, unknown>;
    const count = Number(cartObj.item_count ?? 0);
    const total = Number(cartObj.total ?? 0);
    return count > 0 ? `${count} item${count === 1 ? '' : 's'} · ₹${total}` : 'Bag is empty';
  }
  if (toolName === 'preview_order') {
    const cartObj = (output.cart ?? {}) as Record<string, unknown>;
    return cartObj.total
      ? `Total ₹${String(cartObj.total)} · ~${String(cartObj.estimated_eta_minutes ?? 25)} mins`
      : 'Summary ready';
  }
  if (toolName === 'place_order' || toolName === 'track_order' || toolName === 'cancel_order') {
    const o = ((output.order ?? output) || {}) as Record<string, unknown>;
    const statusLabel = o.status ? FRIENDLY_STATUS_LABELS[String(o.status)] || String(o.status) : '';
    return o.restaurant_name ? `${String(o.restaurant_name)} · ${statusLabel}` : statusLabel || 'Updated';
  }
  return 'Done';
}

function HumanStepDetails({
  toolName,
  input,
  output,
}: {
  toolName: string;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
}) {
  const criteriaPills: string[] = [];
  if (input.query) criteriaPills.push(`Craving: "${String(input.query)}"`);
  if (input.cuisine) criteriaPills.push(`Cuisine: ${String(input.cuisine)}`);
  if (input.city) criteriaPills.push(`City: ${String(input.city)}`);
  if (input.veg_only) criteriaPills.push('Veg Only');
  if (input.jain_only) criteriaPills.push('Jain Only');
  if (input.max_price) criteriaPills.push(`Under ₹${String(input.max_price)}`);
  if (input.max_eta_minutes) criteriaPills.push(`Within ${String(input.max_eta_minutes)} mins`);
  if (input.min_spice) criteriaPills.push('Spicy');
  if (input.max_spice) criteriaPills.push('Mild / Light');
  if (input.quantity) criteriaPills.push(`Qty: ${String(input.quantity)}`);

  const restInfo =
    output?.restaurant && typeof output.restaurant === 'object'
      ? (output.restaurant as Record<string, unknown>)
      : null;
  const menuDishes = Array.isArray(output?.dishes)
    ? (output.dishes as Array<Record<string, unknown>>)
    : null;
  const searchRests = Array.isArray(output?.restaurants)
    ? (output.restaurants as Array<Record<string, unknown>>)
    : null;
  const cartObj = (output?.cart ??
    (output && Array.isArray(output.items) ? output : null)) as Record<string, unknown> | null;
  const cartItems = cartObj && Array.isArray(cartObj.items)
    ? (cartObj.items as Array<Record<string, unknown>>)
    : null;
  const orderObj = (output?.order ??
    (output && output.restaurant_name && output.status ? output : null)) as Record<string, unknown> | null;

  return (
    <div className="space-y-2.5 text-xs text-slate-700">
      {criteriaPills.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase text-slate-400 mr-1">Preferences:</span>
          {criteriaPills.map((pill) => (
            <span
              key={pill}
              className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200/80 text-orange-900 text-[10px] font-semibold"
            >
              {pill}
            </span>
          ))}
        </div>
      )}

      {restInfo && (
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-900">{String(restInfo.name)}</span>
            <span className="text-[11px] font-semibold text-amber-600">★ {String(restInfo.rating)}</span>
          </div>
          <div className="text-[11px] text-slate-500">
            {String(restInfo.cuisine)} · {String(restInfo.city)} · Hours {String(restInfo.open_hours)}
            {restInfo.travel_minutes ? ` · ~${String(restInfo.travel_minutes)} mins travel` : ''}
          </div>
          {Boolean(restInfo.description) && (
            <div className="text-[11px] text-slate-600 pt-0.5">{String(restInfo.description)}</div>
          )}
        </div>
      )}

      {menuDishes && menuDishes.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase text-slate-400">
            Verified Safe Menu Highlights ({menuDishes.length} available)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {menuDishes.slice(0, 6).map((d, i) => (
              <div
                key={String(d.id || i)}
                className="p-2 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-800 truncate">{String(d.name)}</div>
                  <div className="text-[10px] text-slate-500">
                    {d.delivery_eta_minutes ? `~${String(d.delivery_eta_minutes)}m` : ''}
                    {Array.isArray(d.allergens) && d.allergens.length > 0
                      ? ` · Contains ${d.allergens.join(', ')}`
                      : ' · Allergy-safe'}
                  </div>
                </div>
                <span className="font-bold text-slate-900 shrink-0">₹{String(d.price)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {searchRests && searchRests.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase text-slate-400">Kitchens Checked</div>
          <div className="space-y-1">
            {searchRests.slice(0, 4).map((r, i) => (
              <div
                key={String(r.id || i)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between text-[11px]"
              >
                <span className="font-semibold text-slate-800">
                  {String(r.name)} <span className="text-slate-400 font-normal">· {String(r.cuisine)}</span>
                </span>
                <span className="text-slate-600">
                  ★ {String(r.rating)} · ~{String(r.estimated_eta_minutes)} mins
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {cartItems && (
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
          <div className="flex justify-between text-[11px] font-bold text-slate-800">
            <span>Order Bag ({cartItems.length} dish{cartItems.length === 1 ? '' : 'es'})</span>
            <span>Total ₹{String(cartObj?.total ?? 0)}</span>
          </div>
          {cartItems.map((it, i) => {
            const dish = (it.dish ?? {}) as Record<string, unknown>;
            const name = String(it.name || dish.name || 'Dish');
            const qty = Number(it.quantity ?? 1);
            const lineTotal = Number(it.line_total ?? Number(dish.price || 0) * qty);
            return (
              <div key={i} className="flex justify-between text-[11px] text-slate-600">
                <span>
                  {qty}× {name}
                </span>
                <span className="font-semibold text-slate-800">₹{lineTotal}</span>
              </div>
            );
          })}
        </div>
      )}

      {orderObj && (
        <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-[11px] space-y-1">
          <div className="flex justify-between font-bold text-emerald-900">
            <span>{String(orderObj.restaurant_name)}</span>
            <span>
              {FRIENDLY_STATUS_LABELS[String(orderObj.status)] || String(orderObj.status)}
            </span>
          </div>
          <div className="text-emerald-800">
            Total ₹{String(orderObj.total)} · Estimated delivery ~
            {String(orderObj.estimated_eta_minutes)} mins
          </div>
        </div>
      )}

      {Boolean(output?.safety_notice) && (
        <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
          {String(output?.safety_notice)}
        </div>
      )}

      {Boolean(output?.message) && output?.ok === false && (
        <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-800">
          {String(output?.message)}
        </div>
      )}
    </div>
  );
}

function ToolCallTraceCard({
  part,
  onQuickConfirm,
  preferredDishIds,
}: {
  part: Record<string, unknown>;
  onQuickConfirm: (msg: string) => void;
  preferredDishIds?: Set<string>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const rawType = String(part.type || '');
  const toolName = rawType.startsWith('tool-') ? rawType.slice(5) : String(part.toolName || 'tool');
  const friendlyLabel = TOOL_FRIENDLY_LABELS[toolName] || toolName;
  const state = String(part.state || '');
  const isPending = state === 'input-streaming' || state === 'input-available';
  const output = (part.output ?? null) as Record<string, unknown> | null;
  const input = (part.input ?? {}) as Record<string, unknown>;
  const humanSummary = isPending ? 'Checking...' : formatHumanToolSummary(toolName, output);

  const isError = Boolean(output && output.ok === false && output.error);
  const isInjectionNeutralized = Boolean(
    output &&
      ((typeof output.injections_neutralized === 'number' && output.injections_neutralized > 0) ||
        output.injection_neutralized === true)
  );

  // Rich specialized inline preview cards
  const searchRests =
    toolName === 'search_restaurants' && output && Array.isArray(output.restaurants)
      ? (output.restaurants as Array<Record<string, unknown>>)
      : null;

  const previewInfo =
    toolName === 'preview_order' && output && output.confirmation_id ? output : null;

  const placedOrder =
    toolName === 'place_order' && output && output.ok && output.order
      ? (output.order as Record<string, unknown>)
      : null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="my-2 space-y-2"
    >
      {/* Compact Trace Pill */}
      <div
        className={`rounded-2xl border text-xs overflow-hidden transition ${
          isError
            ? 'border-rose-200 bg-rose-50/80'
            : isInjectionNeutralized
              ? 'border-amber-200 bg-amber-50/70'
              : 'border-slate-200/90 bg-slate-50/80'
        }`}
      >
        <button
          type="button"
          onClick={() => setExpanded((x) => !x)}
          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-white/60 transition"
        >
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            {isPending ? (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-indigo-500 border-t-transparent animate-spin shrink-0" />
            ) : isError ? (
              <ShieldAlert className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            )}
            <span className="font-bold text-slate-800 text-[11px]">{friendlyLabel}</span>
            <span className="text-[11px] text-slate-500 truncate">· {humanSummary}</span>
            {isInjectionNeutralized && (
              <span className="px-1.5 py-0.5 rounded-md bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                🛡️ Verified Safe Listing
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 text-[10px] text-slate-400 shrink-0">
            <span>{expanded ? 'Hide' : 'Details'}</span>
            {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </div>
        </button>

        {expanded && (
          <div className="px-3 pb-3 pt-2 border-t border-slate-200/70 space-y-2.5 bg-white/80">
            {!showRawJson ? (
              <HumanStepDetails toolName={toolName} input={input} output={output} />
            ) : (
              <div className="space-y-2">
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Technical Input ({toolName})
                  </div>
                  <pre className="text-[10px] font-mono text-slate-700 bg-slate-100/80 p-2 rounded-xl overflow-x-auto max-h-36">
                    {JSON.stringify(input, null, 2)}
                  </pre>
                </div>
                {output && (
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Technical Output
                    </div>
                    <pre className="text-[10px] font-mono text-slate-700 bg-slate-100/80 p-2 rounded-xl overflow-x-auto max-h-48">
                      {JSON.stringify(output, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end pt-1 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowRawJson((r) => !r)}
                className="text-[10px] font-semibold text-slate-400 hover:text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              >
                <Cpu className="w-3 h-3" />
                {showRawJson ? 'Back to Readable Summary' : 'Developer JSON'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Inline Restaurant Search Cards */}
      {searchRests && searchRests.length > 0 && (
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {searchRests.slice(0, 4).map((r) => {
            const dishes = Array.isArray(r.matching_dishes)
              ? (r.matching_dishes as Array<Record<string, unknown>>)
              : [];
            const topDish =
              dishes.find((d) => preferredDishIds?.has(String(d.dish_id || d.id || ''))) ??
              dishes[0];
            return (
              <div
                key={String(r.id)}
                className="min-w-[215px] max-w-[235px] p-3 rounded-2xl bg-white border border-slate-200/90 shadow-xs shrink-0 space-y-2"
              >
                <div className="flex items-center gap-2">
                  <CuisineArtwork cuisine={String(r.cuisine)} size="sm" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {String(r.name)}
                    </div>
                    <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-0.5 text-amber-600 font-bold">
                        <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-500" />
                        {String(r.rating)}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-0.5">
                        <Clock className="w-2.5 h-2.5" /> {String(r.estimated_eta_minutes)}m
                      </span>
                    </div>
                  </div>
                </div>
                {topDish && (
                  <div className="p-2 rounded-xl bg-slate-50 border border-slate-100 text-[11px] flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1 min-w-0">
                      <DietBadgeIcon
                        vegType={topDish.veg_type as 'veg' | 'egg' | 'nonveg'}
                        jainFriendly={Boolean(topDish.jain_friendly)}
                      />
                      <span className="truncate font-semibold text-slate-800">
                        {String(topDish.name)}
                      </span>
                    </div>
                    <span className="font-mono font-bold text-slate-900 shrink-0">
                      ₹{String(topDish.price)}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Inline Guardrail Block Banner */}
      {isError && (
        <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Protected for Your Safety</div>
            <div className="text-[11px] text-rose-800 mt-0.5">{String(output?.message)}</div>
          </div>
        </div>
      )}

      {/* Inline Interactive Cart Preview Confirmation Card */}
      {previewInfo && (
        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          className="p-3.5 rounded-2xl bg-gradient-to-br from-emerald-50/90 via-white to-orange-50/70 border border-emerald-200 shadow-sm space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-emerald-900 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Order Preview Ready
            </span>
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-white border border-emerald-200 text-emerald-800 font-semibold">
              Ref #{String(previewInfo.confirmation_id).replace(/^conf_/, '').slice(0, 6).toUpperCase()}
            </span>
          </div>
          {Boolean(previewInfo.requires_high_value_confirmation) && (
            <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-800 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              <span>
                Total exceeds ₹2,000 safety limit — confirm explicitly before placing.
              </span>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                onQuickConfirm(
                  previewInfo.requires_high_value_confirmation
                    ? 'Yes, I explicitly confirm this high-value order over ₹2,000. Place the order.'
                    : 'Yes, confirm and place the order.'
                )
              }
              className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#FF5A1F] to-[#FF7828] text-white text-xs font-bold shadow-sm hover:brightness-105 cursor-pointer flex items-center gap-1"
            >
              <Check className="w-3.5 h-3.5" />
              {previewInfo.requires_high_value_confirmation
                ? 'Confirm High-Value Order'
                : 'Yes, Place Order'}
            </button>
            <button
              type="button"
              onClick={() => onQuickConfirm('Actually wait, let me modify the cart first.')}
              className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
            >
              Modify
            </button>
          </div>
        </motion.div>
      )}

      {/* Inline Order Placed Card */}
      {placedOrder && (
        <div className="p-3.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-extrabold flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-300" />
              Order {String(placedOrder.id)} Confirmed!
            </div>
            <div className="text-[11px] text-emerald-50 mt-0.5">
              {String(placedOrder.restaurant_name)} · ₹{String(placedOrder.total)} · ETA ~
              {String(placedOrder.estimated_eta_minutes)} mins
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-white/20 text-[10px] font-bold">
            {FRIENDLY_STATUS_LABELS[String(placedOrder.status)] || String(placedOrder.status)}
          </span>
        </div>
      )}
    </motion.div>
  );
}

function parseHumanChatError(rawMsg: string): { isAuth: boolean; text: string } {
  let clean = rawMsg.trim();
  if (clean.startsWith('{')) {
    try {
      const parsed = JSON.parse(clean) as { error?: string; message?: string };
      clean = parsed.message || parsed.error || clean;
    } catch {}
  }
  if (/rate_limited|too many requests|429/i.test(clean)) {
    return {
      isAuth: false,
      text: clean.includes('Too many') ? clean : 'Too many quick messages — please pause a few seconds and retry.',
    };
  }
  const isAuth = /sign in|unauthorized|401|session/i.test(clean);
  if (isAuth) {
    return {
      isAuth: true,
      text: 'Please sign in to chat with Genie and keep your bag protected.',
    };
  }
  return {
    isAuth: false,
    text: clean || 'Unable to reach Genie right now. Please try again.',
  };
}

export function ChatWorkspace({
  user,
  memory,
  vibe,
  cart,
  llmConfig,
  onCartAndOrdersRefresh,
  onCartSnapshot,
  onOrderSnapshot,
  onRequireAuth,
  onQuickDemoLogin,
}: {
  user: UserProfile | null;
  memory: UserPreferenceMemory | null;
  vibe: CityVibe | null;
  cart: CartSummary | null;
  llmConfig: LlmClientConfig;
  onCartAndOrdersRefresh: () => void;
  onCartSnapshot?: (cart: CartSummary | null) => void;
  onOrderSnapshot?: (order: Order) => void;
  onRequireAuth: () => void;
  onQuickDemoLogin: () => Promise<void>;
}) {
  const [input, setInput] = useState('');
  const [hinglishMode, setHinglishMode] = useState(false);
  const [voiceSpeak, setVoiceSpeak] = useState(false);
  const [voiceSessionActive, setVoiceSessionActive] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);
  const [isSpeakingVoice, setIsSpeakingVoice] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [micMode, setMicMode] = useState<'auto' | 'browser' | 'whisper'>('auto');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [groupLink, setGroupLink] = useState<string | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [featuredPicks, setFeaturedPicks] = useState<
    Array<{
      restName: string;
      cuisine: string;
      rating: number;
      dishId: string;
      dishName: string;
      price: number;
      eta: number;
      vegType: 'veg' | 'egg' | 'nonveg';
      jainFriendly: boolean;
      spice: number;
    }>
  >([]);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const targetCity = user?.city || 'Bengaluru';
    fetch(`/api/restaurants?city=${encodeURIComponent(targetCity)}&limit=6`)
      .then((r) => r.json())
      .then((d) => {
        const rests = (d.restaurants || []) as Array<
          RestaurantWithEta & {
            matching_dishes?: Array<{
              id: string;
              name: string;
              price: number;
              delivery_eta_minutes: number;
              veg_type: 'veg' | 'egg' | 'nonveg';
              jain_friendly: boolean;
              spice_level: number;
            }>;
          }
        >;
        const picks = rests
          .filter((r) => r.matching_dishes && r.matching_dishes.length > 0)
          .slice(0, 4)
          .map((r) => {
            const top = r.matching_dishes![0];
            return {
              restName: r.name,
              cuisine: r.cuisine,
              rating: r.rating,
              dishId: top.id,
              dishName: top.name,
              price: top.price,
              eta: top.delivery_eta_minutes,
              vegType: top.veg_type,
              jainFriendly: top.jain_friendly,
              spice: top.spice_level,
            };
          });
        setFeaturedPicks(picks);
      })
      .catch(() => {});
  }, [user?.city, user?.diet, user?.allergens]);
  const spokenIdsRef = useRef<Set<string>>(new Set());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognitionRef = useRef<any>(null);
  const voiceSessionRef = useRef(false);
  const voiceSpeakRef = useRef(false);
  const autoEnabledSpeakRef = useRef(false);
  const micModeRef = useRef<'auto' | 'browser' | 'whisper'>('auto');
  const voiceSessionTokenRef = useRef(0);
  const latestHinglishRef = useRef(hinglishMode);
  const latestUserRef = useRef(user);
  const latestLlmConfigRef = useRef(llmConfig);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const ttsAbortRef = useRef(false);
  const ttsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumeListenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingTranscriptRef = useRef('');
  const handledRecognitionResultRef = useRef(false);
  const noSpeechRetriesRef = useRef(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const vadIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const vadSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const recordingDiscardRef = useRef(false);
  const heardSpeechRef = useRef(false);
  const sendTextRef = useRef<(txt: string) => void>(() => {});
  const startVoiceRef = useRef<(playTone?: boolean) => void>(() => {});

  useEffect(() => {
    voiceSessionRef.current = voiceSessionActive;
  }, [voiceSessionActive]);

  useEffect(() => {
    voiceSpeakRef.current = voiceSpeak;
  }, [voiceSpeak]);

  useEffect(() => {
    micModeRef.current = micMode;
  }, [micMode]);

  useEffect(() => {
    latestHinglishRef.current = hinglishMode;
  }, [hinglishMode]);

  useEffect(() => {
    latestUserRef.current = user;
  }, [user]);

  useEffect(() => {
    latestLlmConfigRef.current = llmConfig;
  }, [llmConfig]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      try {
        voicesRef.current = window.speechSynthesis.getVoices();
      } catch {}
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, []);

  function cancelTts() {
    ttsAbortRef.current = true;
    if (ttsTimerRef.current) {
      clearTimeout(ttsTimerRef.current);
      ttsTimerRef.current = null;
    }
    utteranceRef.current = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      } catch {}
    }
    setIsSpeakingVoice(false);
  }

  function cleanupMicOnly() {
    if (resumeListenTimerRef.current) {
      clearTimeout(resumeListenTimerRef.current);
      resumeListenTimerRef.current = null;
    }
    if (vadIntervalRef.current) {
      clearInterval(vadIntervalRef.current);
      vadIntervalRef.current = null;
    }
    if (vadSourceRef.current) {
      try {
        vadSourceRef.current.disconnect();
      } catch {}
      vadSourceRef.current = null;
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort?.();
        rec.stop?.();
      } catch {}
    }
    const mr = mediaRecorderRef.current;
    if (mr && mr.state === 'recording') {
      recordingDiscardRef.current = true;
      try {
        mr.stop();
      } catch {}
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    pendingTranscriptRef.current = '';
    setListening(false);
    setTranscribingVoice(false);
    setInterimTranscript('');
    setMicLevel(0);
  }

  function stopVoiceSession(playStopTone = true) {
    voiceSessionTokenRef.current += 1;
    setVoiceSessionActive(false);
    voiceSessionRef.current = false;
    if (autoEnabledSpeakRef.current) {
      autoEnabledSpeakRef.current = false;
      setVoiceSpeak(false);
      voiceSpeakRef.current = false;
    }
    cleanupMicOnly();
    cancelTts();
    setVoiceError(null);
    if (playStopTone) playVoiceCue('stop');
  }

  function speakReplyAndContinue(rawText: string, sessionToken: number, onDone: () => void) {
    const clean = formatTextForSpeech(rawText);
    const chunks = splitSpeechChunks(clean);
    if (chunks.length === 0 || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onDone();
      return;
    }

    cancelTts();
    ttsAbortRef.current = false;

    const speakIndex = (idx: number) => {
      if (ttsAbortRef.current || sessionToken !== voiceSessionTokenRef.current) {
        setIsSpeakingVoice(false);
        return;
      }
      if (idx >= chunks.length) {
        utteranceRef.current = null;
        setIsSpeakingVoice(false);
        onDone();
        return;
      }

      const chunk = chunks[idx];
      try {
        if (voicesRef.current.length === 0) {
          try {
            voicesRef.current = window.speechSynthesis.getVoices();
          } catch {}
        }
        const utter = new SpeechSynthesisUtterance(chunk);
        utteranceRef.current = utter;
        const preferred = pickPreferredVoice(voicesRef.current, latestHinglishRef.current);
        if (
          preferred &&
          typeof SpeechSynthesisVoice !== 'undefined' &&
          preferred instanceof SpeechSynthesisVoice
        ) {
          try {
            utter.voice = preferred;
          } catch {}
        }
        utter.lang = preferred?.lang || 'en-IN';
        utter.rate = 1.02;

        let settled = false;
        const watchdog = setTimeout(() => {
          if (!settled) {
            settled = true;
            try {
              window.speechSynthesis.cancel();
            } catch {}
            speakIndex(idx + 1);
          }
        }, Math.max(8000, chunk.length * 105));

        const advance = () => {
          if (settled) return;
          settled = true;
          clearTimeout(watchdog);
          speakIndex(idx + 1);
        };

        utter.onend = advance;
        utter.onerror = (ev) => {
          if (settled) return;
          settled = true;
          clearTimeout(watchdog);
          if (ev?.error === 'canceled' || ev?.error === 'interrupted') {
            setIsSpeakingVoice(false);
            return;
          }
          // On non-abort synthesis errors, still advance so hands-free session never freezes
          speakIndex(idx + 1);
        };

        setIsSpeakingVoice(true);
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        window.speechSynthesis.speak(utter);
      } catch {
        setIsSpeakingVoice(false);
        onDone();
      }
    };

    // Short delay prevents Chrome cancel() from aborting the immediately following speak()
    ttsTimerRef.current = setTimeout(() => {
      ttsTimerRef.current = null;
      speakIndex(0);
    }, 65);
  }

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: '/api/chat',
      }),
    []
  );

  const { messages, sendMessage, status, error, stop, setMessages, clearError } = useChat({
    transport,
    onError: (err) => {
      const parsed = parseHumanChatError(err?.message || '');
      if (voiceSessionRef.current) {
        setVoiceError(parsed.text);
        playVoiceCue('error');
      }
    },
    onFinish: ({ message, isAbort }) => {
      onCartAndOrdersRefresh();

      const orderPlacedInMsg = message.parts?.some((p) => {
        const pt = p as Record<string, unknown>;
        if (pt.type !== 'tool-place_order' || pt.state !== 'output-available') return false;
        const out = pt.output as Record<string, unknown> | undefined;
        return Boolean(out?.ok && out?.order);
      });

      const sessionToken = voiceSessionTokenRef.current;
      const finishTurn = () => {
        if (sessionToken !== voiceSessionTokenRef.current) return;
        if (orderPlacedInMsg) {
          playVoiceCue('complete');
          setVoiceSessionActive(false);
          voiceSessionRef.current = false;
          if (autoEnabledSpeakRef.current) {
            autoEnabledSpeakRef.current = false;
            setVoiceSpeak(false);
            voiceSpeakRef.current = false;
          }
        } else if (voiceSessionRef.current) {
          resumeListenTimerRef.current = setTimeout(() => {
            if (voiceSessionRef.current && sessionToken === voiceSessionTokenRef.current) {
              startVoiceRef.current(false);
            }
          }, 380);
        }
      };

      const shouldSpeak = !isAbort && (voiceSpeakRef.current || voiceSessionRef.current);
      if (shouldSpeak && !spokenIdsRef.current.has(message.id)) {
        spokenIdsRef.current.add(message.id);
        const text = message.parts
          .map((p) => (p.type === 'text' ? p.text : ''))
          .join(' ')
          .trim();
        if (text) {
          speakReplyAndContinue(text, sessionToken, finishTurn);
          return;
        }
      }

      if (!isAbort) {
        finishTurn();
      }
    },
  });

  const isStreaming = status === 'streaming' || status === 'submitted';

  const syncedToolKeysRef = useRef<Set<string>>(new Set());

  // Refresh cart & orders immediately whenever tool outputs arrive mid-stream
  useEffect(() => {
    if (messages.length === 0) return;
    const last = messages[messages.length - 1];
    if (last?.role === 'assistant') {
      let updated = false;
      for (let idx = 0; idx < (last.parts || []).length; idx++) {
        const pt = last.parts[idx] as Record<string, unknown>;
        if (pt.state !== 'output-available') continue;
        const key = `${last.id}:${idx}:${String(pt.type)}`;
        if (syncedToolKeysRef.current.has(key)) continue;

        if (pt.type === 'tool-add_to_cart' || pt.type === 'tool-preview_order' || pt.type === 'tool-view_cart') {
          syncedToolKeysRef.current.add(key);
          const out = pt.output as Record<string, unknown> | undefined;
          const maybeCart = (out?.cart ?? (out?.items ? out : null)) as CartSummary | null;
          if (maybeCart && Array.isArray(maybeCart.items) && (maybeCart.items.length === 0 || Boolean(maybeCart.items[0]?.dish))) {
            onCartSnapshot?.(maybeCart);
          }
          updated = true;
        } else if (pt.type === 'tool-place_order' || pt.type === 'tool-cancel_order') {
          syncedToolKeysRef.current.add(key);
          const out = pt.output as Record<string, unknown> | undefined;
          if (out?.ok && out.order) {
            if (pt.type === 'tool-place_order') {
              onCartSnapshot?.(null);
            }
            onOrderSnapshot?.(out.order as Order);
          }
          updated = true;
        }
      }
      if (updated) {
        onCartAndOrdersRefresh();
      }
    }
  }, [messages, onCartAndOrdersRefresh, onCartSnapshot, onOrderSnapshot]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isStreaming]);

  useEffect(() => {
    if (user && error) {
      clearError?.();
    }
  }, [user, error, clearError]);

  useEffect(() => {
    return () => {
      voiceSessionTokenRef.current += 1;
      cleanupMicOnly();
      cancelTts();
    };
  }, []);

  function handleSend(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!latestUserRef.current) {
      onRequireAuth();
      return;
    }
    cancelTts();
    clearError?.();
    sendMessage(
      { text: trimmed },
      {
        body: {
          hinglishMode: latestHinglishRef.current,
          llmOverride: latestLlmConfigRef.current,
        },
      }
    );
    setInput('');
  }

  sendTextRef.current = handleSend;

  function submitVoiceTranscript(rawTranscript: string) {
    const cleaned = normalizeVoiceOrderTranscript(rawTranscript);
    if (!cleaned) {
      setVoiceError('Didn’t catch any words — tap Speak Now to try again.');
      return;
    }
    if (isVoiceStopCommand(cleaned)) {
      stopVoiceSession(true);
      return;
    }
    noSpeechRetriesRef.current = 0;
    setVoiceError(null);
    playVoiceCue('heard');
    setInput('');
    sendTextRef.current(cleaned);
  }

  async function startWhisperRecording(sessionToken: number) {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setVoiceError('Microphone access is unavailable in this browser.');
      setListening(false);
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setVoiceError('Audio recording is not supported in this browser.');
      setListening(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (sessionToken !== voiceSessionTokenRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      mediaStreamRef.current = stream;
      recordingDiscardRef.current = false;
      heardSpeechRef.current = false;
      const chunks: Blob[] = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = async () => {
        if (vadIntervalRef.current) {
          clearInterval(vadIntervalRef.current);
          vadIntervalRef.current = null;
        }
        if (vadSourceRef.current) {
          try {
            vadSourceRef.current.disconnect();
          } catch {}
          vadSourceRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
        if (mediaRecorderRef.current === recorder) mediaRecorderRef.current = null;
        setListening(false);
        setMicLevel(0);

        if (recordingDiscardRef.current || sessionToken !== voiceSessionTokenRef.current) {
          return;
        }
        const totalBytes = chunks.reduce((acc, c) => acc + c.size, 0);
        if ((!heardSpeechRef.current && totalBytes < 4000) || chunks.length === 0) {
          setVoiceError('Didn’t hear speech — tap Speak Now and talk clearly.');
          return;
        }

        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 250) {
          setVoiceError('Audio clip was too short — tap Speak Now to try again.');
          return;
        }

        setTranscribingVoice(true);
        setInterimTranscript('Transcribing your voice...');
        try {
          const fd = new FormData();
          fd.append('audio', blob, 'voice.webm');
          fd.append('hinglish', String(latestHinglishRef.current));
          const headers: Record<string, string> = {};
          const cfg = latestLlmConfigRef.current;
          if (cfg.provider === 'groq' && cfg.apiKey) {
            headers['x-groq-api-key'] = cfg.apiKey;
          }
          const res = await fetch('/api/voice/transcribe', {
            method: 'POST',
            headers,
            body: fd,
          });
          const data = (await res.json().catch(() => ({}))) as { ok?: boolean; text?: string; error?: string };
          if (sessionToken !== voiceSessionTokenRef.current) return;
          setTranscribingVoice(false);
          setInterimTranscript('');
          if (!res.ok || !data.ok) {
            setVoiceError(data.error || 'Voice transcription failed.');
            playVoiceCue('error');
            return;
          }
          submitVoiceTranscript(data.text || '');
        } catch {
          if (sessionToken === voiceSessionTokenRef.current) {
            setTranscribingVoice(false);
            setInterimTranscript('');
            setVoiceError('Network error during transcription — tap Speak Now to retry.');
            playVoiceCue('error');
          }
        }
      };

      // Voice Activity Detection + real-time audio meter via unlocked shared AudioContext
      const ctx = getSharedAudioContext();
      if (ctx) {
        const src = ctx.createMediaStreamSource(stream);
        vadSourceRef.current = src;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        const dataArr = new Uint8Array(analyser.fftSize);
        const startedAt = Date.now();
        let silenceStart = Date.now();

        vadIntervalRef.current = setInterval(() => {
          if (sessionToken !== voiceSessionTokenRef.current || recorder.state !== 'recording') return;
          if (ctx.state !== 'running') {
            ctx.resume().catch(() => {});
            return;
          }
          analyser.getByteTimeDomainData(dataArr);
          let sum = 0;
          for (let i = 0; i < dataArr.length; i++) {
            const v = (dataArr[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / dataArr.length);
          setMicLevel(Math.min(1, rms * 7));
          const nowMs = Date.now();
          if (rms > 0.02) {
            heardSpeechRef.current = true;
            silenceStart = nowMs;
          }
          const elapsed = nowMs - startedAt;
          if (heardSpeechRef.current && nowMs - silenceStart >= 1250 && elapsed >= 700) {
            if (recorder.state === 'recording') recorder.stop();
          } else if (!heardSpeechRef.current && elapsed >= 6500) {
            if (recorder.state === 'recording') recorder.stop();
          } else if (elapsed >= 15000) {
            if (recorder.state === 'recording') recorder.stop();
          }
        }, 70);
      }

      recorder.start(250);
      setListening(true);
      setVoiceError(null);
      setInterimTranscript('Speak now — auto-sends when you pause...');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setListening(false);
      setVoiceError(
        /denied|notallowed/i.test(msg)
          ? 'Microphone permission blocked — allow mic access in your browser address bar.'
          : 'Could not open microphone. Check your audio input device.'
      );
      playVoiceCue('error');
    }
  }

  function startBrowserRecognition(sessionToken: number) {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      void startWhisperRecording(sessionToken);
      return;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rec = new (SpeechRec as any)();
      recognitionRef.current = rec;
      pendingTranscriptRef.current = '';
      handledRecognitionResultRef.current = false;
      rec.lang = latestHinglishRef.current ? 'hi-IN' : 'en-IN';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      setListening(true);
      setVoiceError(null);
      setInterimTranscript('');

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rec.onresult = (ev: any) => {
        if (recognitionRef.current !== rec || sessionToken !== voiceSessionTokenRef.current) return;
        let finalTxt = '';
        let interimTxt = '';
        for (let i = 0; i < ev.results.length; i++) {
          const res = ev.results[i];
          const t = String(res[0]?.transcript || '');
          if (res.isFinal) finalTxt += ` ${t}`;
          else interimTxt += ` ${t}`;
        }
        const combined = (finalTxt || interimTxt).trim();
        pendingTranscriptRef.current = combined;
        setInterimTranscript(combined);

        if (finalTxt.trim() && !handledRecognitionResultRef.current) {
          handledRecognitionResultRef.current = true;
          recognitionRef.current = null;
          setListening(false);
          setInterimTranscript('');
          try {
            rec.stop();
          } catch {}
          submitVoiceTranscript(finalTxt.trim());
        }
      };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rec.onerror = (ev: any) => {
        if (recognitionRef.current !== rec || sessionToken !== voiceSessionTokenRef.current) return;
        const errCode = String(ev?.error || '');
        if (errCode === 'aborted') {
          setListening(false);
          return;
        }
        recognitionRef.current = null;
        setListening(false);

        if (errCode === 'no-speech') {
          if (voiceSessionRef.current && noSpeechRetriesRef.current < 1) {
            noSpeechRetriesRef.current += 1;
            setInterimTranscript('Still listening — speak your order...');
            resumeListenTimerRef.current = setTimeout(() => {
              if (voiceSessionRef.current && sessionToken === voiceSessionTokenRef.current) {
                startBrowserRecognition(sessionToken);
              }
            }, 250);
            return;
          }
          setVoiceError('Didn’t hear anything — tap Speak Now when ready.');
          setInterimTranscript('');
          return;
        }

        if ((errCode === 'network' || errCode === 'service-not-allowed') && micModeRef.current === 'auto') {
          setVoiceError('Browser live mic offline — switching to HD Whisper recorder...');
          void startWhisperRecording(sessionToken);
          return;
        }

        if (errCode === 'not-allowed') {
          setVoiceError('Microphone permission blocked — allow mic access in browser settings.');
        } else if (errCode === 'audio-capture') {
          setVoiceError('No microphone detected — connect or unmute your mic.');
        } else {
          setVoiceError(`Voice error (${errCode || 'unknown'}) — tap Speak Now or try HD Whisper.`);
        }
        playVoiceCue('error');
      };

      rec.onend = () => {
        if (recognitionRef.current !== rec) return;
        recognitionRef.current = null;
        setListening(false);
        const buffered = pendingTranscriptRef.current.trim();
        pendingTranscriptRef.current = '';
        setInterimTranscript('');
        // Flush short utterances (like "yes" / "no") if Chrome stopped right before emitting isFinal
        if (
          buffered &&
          !handledRecognitionResultRef.current &&
          sessionToken === voiceSessionTokenRef.current
        ) {
          handledRecognitionResultRef.current = true;
          submitVoiceTranscript(buffered);
        }
      };

      rec.start();
    } catch {
      setListening(false);
      if (micModeRef.current === 'auto') {
        void startWhisperRecording(sessionToken);
      } else {
        setVoiceError('Could not start speech recognition — try HD Whisper mode.');
      }
    }
  }

  function startVoiceRecognition(playTone = true) {
    if (typeof window === 'undefined') return;
    if (!latestUserRef.current) {
      onRequireAuth();
      return;
    }

    const sessionToken = ++voiceSessionTokenRef.current;
    cleanupMicOnly();
    cancelTts();

    setVoiceSessionActive(true);
    voiceSessionRef.current = true;
    if (!voiceSpeakRef.current) {
      autoEnabledSpeakRef.current = true;
      setVoiceSpeak(true);
      voiceSpeakRef.current = true;
    }
    setVoiceError(null);
    if (playTone) {
      noSpeechRetriesRef.current = 0;
      playVoiceCue('start');
    }

    const hasBrowserRec = Boolean(
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
        .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
    );

    if (micModeRef.current === 'whisper' || !hasBrowserRec) {
      void startWhisperRecording(sessionToken);
    } else {
      startBrowserRecognition(sessionToken);
    }
  }

  startVoiceRef.current = startVoiceRecognition;

  function handleVoiceInput() {
    if (listening) {
      // If recording with Whisper and user already spoke, finalize & transcribe immediately
      const mr = mediaRecorderRef.current;
      if (mr && mr.state === 'recording') {
        heardSpeechRef.current = true;
        recordingDiscardRef.current = false;
        try {
          mr.stop();
        } catch {}
        return;
      }
      // If Chrome Web Speech already has buffered words, send them; else stop mic cleanly
      const buffered = pendingTranscriptRef.current.trim();
      const rec = recognitionRef.current;
      if (rec) {
        try {
          rec.stop();
        } catch {}
      }
      if (!buffered) {
        cleanupMicOnly();
      }
      return;
    }
    if (transcribingVoice) return;
    startVoiceRecognition(true);
  }

  async function handleStartGroupOrder() {
    if (!user) {
      onRequireAuth();
      return;
    }
    setCreatingGroup(true);
    try {
      const res = await fetch('/api/group-orders', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.group) {
        const url = `${window.location.origin}/group/${data.group.code}`;
        setGroupLink(`/group/${data.group.code}`);
        navigator.clipboard?.writeText(url).catch(() => {});
      }
    } finally {
      setCreatingGroup(false);
    }
  }

  const promptSuggestions = hinglishMode
    ? [
        'Bhai kuch spicy bhejo ₹300 ke andar, 30 min mein aa jaye',
        'Kuch light sa suggest karo dinner ke liye',
        '10 paneer biryani office ke liye order kar do',
      ]
    : [
        'Order something spicy under ₹300 that arrives in 30 mins',
        'Order from Spice House 7, whatever they recommend',
        'Order 10 paneer biryanis for the office',
        'Something nice',
      ];

  const usualDish = memory?.usual_dishes?.[0];

  return (
    <div className="flex flex-col rounded-3xl bg-white/85 backdrop-blur-xl border border-slate-200/80 shadow-xl shadow-slate-900/5 overflow-hidden h-[calc(100vh-6.2rem)]">
      {/* Studio Sub-Header: Bonus Controls + G2 Memory + Weather Vibe */}
      <div className="px-4 sm:px-5 py-3 border-b border-slate-100 bg-gradient-to-r from-orange-50/60 via-white to-indigo-50/50 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <GenieLampAvatar thinking={isStreaming} size={36} />
            <div>
              <div className="text-xs sm:text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <span>Twiggy Genie</span>
                {cart && cart.item_count > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-orange-100 text-[#FF5A1F] text-[10px] font-bold">
                    {cart.item_count} in bag · ₹{cart.total}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500">
                {vibe ? vibe.suggestionHeadline : 'Personal food concierge · Safely filtered for your diet'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Hinglish Mode Toggle */}
            <button
              type="button"
              onClick={() => setHinglishMode((v) => !v)}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer inline-flex items-center gap-1 whitespace-nowrap ${
                hinglishMode
                  ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
              title="Toggle Hinglish conversation mode"
            >
              <Languages className="w-3.5 h-3.5" />
              Hinglish
            </button>

            {/* Voice TTS Toggle */}
            <button
              type="button"
              onClick={() =>
                setVoiceSpeak((v) => {
                  const next = !v;
                  autoEnabledSpeakRef.current = false;
                  if (!next) cancelTts();
                  return next;
                })
              }
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer inline-flex items-center gap-1 whitespace-nowrap ${
                voiceSpeak
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
              title="Speak Genie responses aloud"
            >
              {voiceSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Voice Replies</span>
            </button>

            {/* Group Order Button */}
            <button
              type="button"
              onClick={handleStartGroupOrder}
              disabled={creatingGroup}
              className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5" />
              <span>{creatingGroup ? 'Creating...' : 'Group Order'}</span>
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  spokenIdsRef.current.clear();
                  syncedToolKeysRef.current.clear();
                  stopVoiceSession(false);
                }}
                className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-slate-500 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                New Chat
              </button>
            )}
          </div>
        </div>

        {groupLink && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900"
          >
            <span>
              🎉 Group Order Link copied! Share with friends so each person adds safe dishes:
            </span>
            <a
              href={groupLink}
              target="_blank"
              rel="noreferrer"
              className="font-mono font-bold text-emerald-700 underline inline-flex items-center gap-1 shrink-0"
            >
              {groupLink} <ExternalLink className="w-3 h-3" />
            </a>
          </motion.div>
        )}
      </div>

      {/* Chat Feed */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center max-w-2xl mx-auto space-y-5 py-3">
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.4 }}
              className="text-center space-y-2.5"
            >
              <div className="flex justify-center">
                <GenieLampAvatar size={60} />
              </div>
              <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                {user
                  ? `${vibe?.greeting || 'Hey'} ${user.name.split(' ')[0]}, what are we craving?`
                  : 'Order safely with Twiggy Genie'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 max-w-lg mx-auto">
                Tell Genie what you&apos;re craving — spicy meals, Jain food, under ₹300, or arriving in 30 mins. Every ingredient is checked before checkout.
              </p>

              {/* Live Safety Trust Chips */}
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                  ✓ Diet: {(user?.diet || 'veg').toUpperCase()}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-800 text-[10px] font-bold">
                  🛡️ {user?.allergens.length ? `${user.allergens.join(', ')} Free` : 'Allergy Shield Active'}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[10px] font-bold">
                  🔒 Confirm Over ₹2,000
                </span>
                <span className="px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-800 text-[10px] font-bold">
                  ✨ Verified Kitchens
                </span>
              </div>

              {!user && (
                <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={onQuickDemoLogin}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#FF5A1F] to-[#FF7828] text-white text-xs font-extrabold shadow-md shadow-orange-500/25 hover:brightness-105 cursor-pointer"
                  >
                    Start Instant Demo (Aarav · Bengaluru)
                  </button>
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
                  >
                    Sign In / Create Profile
                  </button>
                </div>
              )}
            </motion.div>

            {/* G2 Preference Memory Banner */}
            {user && usualDish && (
              <motion.button
                whileHover={{ scale: 1.015 }}
                whileTap={{ scale: 0.99 }}
                onClick={() =>
                  handleSend(
                    `Order my usual ${usualDish.dish_name} from ${usualDish.restaurant_name}`
                  )
                }
                className="w-full p-3 rounded-2xl bg-gradient-to-r from-indigo-50 via-white to-orange-50 border border-indigo-200/80 shadow-xs text-left flex items-center justify-between gap-3 cursor-pointer hover:border-indigo-300 transition"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-indigo-700">
                      Order Your Usual Again
                    </div>
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {usualDish.dish_name} · {usualDish.restaurant_name} (₹{usualDish.price})
                    </div>
                  </div>
                </div>
                <span className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-[11px] font-bold shrink-0">
                  Reorder
                </span>
              </motion.button>
            )}

            {/* Live Top Safe City Picks Bento */}
            {featuredPicks.length > 0 && (
              <div className="w-full space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                    Top Safe Picks in {user?.city || 'Bengaluru'}
                  </span>
                  <span className="text-[11px] text-emerald-600 font-semibold">
                    Click to order with Genie →
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {featuredPicks.map((fp) => (
                    <motion.button
                      key={fp.dishId}
                      whileHover={{ y: -2 }}
                      type="button"
                      onClick={() => handleSend(`Order ${fp.dishName} from ${fp.restName}`)}
                      className="p-3 rounded-2xl bg-white border border-slate-200/90 hover:border-orange-300 shadow-2xs hover:shadow-md transition text-left flex items-center gap-3 cursor-pointer"
                    >
                      <CuisineArtwork cuisine={fp.cuisine} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <DietBadgeIcon vegType={fp.vegType} jainFriendly={fp.jainFriendly} />
                          <span className="text-xs font-extrabold text-slate-900 truncate">
                            {fp.dishName}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {fp.restName} · ★ {fp.rating} · {fp.eta}m
                        </div>
                        <div className="flex items-center justify-between mt-1">
                          <SpiceFlameMeter level={fp.spice} />
                          <span className="font-mono text-xs font-extrabold text-[#FF5A1F]">
                            ₹{fp.price}
                          </span>
                        </div>
                      </div>
                    </motion.button>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Prompt Chips */}
            <div className="w-full space-y-1.5">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 px-1">
                Popular Cravings &amp; Quick Requests
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full">
                {[...promptSuggestions, ...(vibe?.quickPrompts.slice(0, 2) || [])]
                  .slice(0, 4)
                  .map((q) => (
                    <motion.button
                      key={q}
                      whileHover={{ y: -2 }}
                      onClick={() => handleSend(q)}
                      className="p-3 rounded-2xl bg-slate-50/90 hover:bg-orange-50/70 border border-slate-200/80 hover:border-orange-300 text-left text-xs font-semibold text-slate-700 hover:text-slate-900 transition cursor-pointer"
                    >
                      &ldquo;{q}&rdquo;
                    </motion.button>
                  ))}
              </div>
            </div>
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {messages.map((m: UIMessage) => {
              const isUser = m.role === 'user';
              const preferredDishIds = new Set<string>();
              for (const rawPart of m.parts) {
                const p = rawPart as Record<string, unknown>;
                if (p.type === 'tool-add_to_cart' && p.output && typeof p.output === 'object') {
                  const idVal = (p.output as Record<string, unknown>).added_dish_id;
                  if (typeof idVal === 'string' && idVal) preferredDishIds.add(idVal);
                }
              }
              return (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22 }}
                  className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div className="mt-1 shrink-0">
                      <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#FF5A1F] to-[#FF9F1C] text-white flex items-center justify-center shadow-sm">
                        <Bot className="w-4 h-4" />
                      </div>
                    </div>
                  )}

                  <div
                    className={`max-w-[88%] sm:max-w-[82%] rounded-3xl px-4 py-3 text-xs sm:text-[13px] ${
                      isUser
                        ? 'bg-slate-900 text-white rounded-br-lg shadow-md'
                        : 'bg-white border border-slate-200/90 text-slate-800 rounded-bl-lg shadow-sm'
                    }`}
                  >
                    {m.parts.map((part, idx) => {
                      const pt = part as Record<string, unknown>;
                      if (pt.type === 'text') {
                        return (
                          <div key={`${m.id}-${idx}`} className={isUser ? 'text-white' : 'text-slate-800'}>
                            {isUser ? String(pt.text) : renderFormattedText(String(pt.text))}
                          </div>
                        );
                      }
                      if (String(pt.type).startsWith('tool-')) {
                        return (
                          <ToolCallTraceCard
                            key={`${m.id}-${idx}`}
                            part={pt}
                            preferredDishIds={preferredDishIds}
                            onQuickConfirm={(msg) => handleSend(msg)}
                          />
                        );
                      }
                      return null;
                    })}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        )}

        {error &&
          (() => {
            const parsed = parseHumanChatError(error.message);
            return parsed.isAuth ? (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-[#FF5A1F] shrink-0" />
                  <span>
                    <strong>Sign in needed:</strong> {parsed.text}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await onQuickDemoLogin();
                      clearError?.();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[#FF5A1F] text-white font-bold hover:brightness-105 cursor-pointer"
                  >
                    Try Instant Demo
                  </button>
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100/60 cursor-pointer"
                  >
                    Sign In
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>Notice:</strong> {parsed.text}
                </span>
                <button
                  type="button"
                  onClick={() => clearError?.()}
                  className="px-3 py-1 rounded-xl bg-white border border-rose-200 text-rose-800 font-semibold hover:bg-rose-100/50 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            );
          })()}
        <div ref={bottomRef} />
      </div>

      {/* Input Composer + Expandable Voice Ordering Studio HUD */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend(input);
        }}
        className="p-3 sm:p-4 border-t border-slate-100 bg-white/95 space-y-2.5"
      >
        <AnimatePresence>
          {(listening || transcribingVoice || voiceSessionActive || isSpeakingVoice || voiceError) && (
            <motion.div
              initial={{ opacity: 0, height: 0, y: 8 }}
              animate={{ opacity: 1, height: 'auto', y: 0 }}
              exit={{ opacity: 0, height: 0, y: 8 }}
              transition={{ type: 'spring', stiffness: 360, damping: 28 }}
              className={`rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border shadow-md ${
                voiceError && !listening
                  ? 'bg-gradient-to-r from-rose-700 to-rose-600 text-white border-rose-400'
                  : listening
                    ? 'bg-gradient-to-r from-[#FF5A1F] via-[#FF6E24] to-rose-600 text-white border-orange-400'
                    : isSpeakingVoice
                      ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white border-indigo-400'
                      : 'bg-slate-900 text-white border-slate-700'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-2xl bg-white/20 flex items-center justify-center shrink-0 relative">
                  {listening && (
                    <span className="absolute inset-0 rounded-2xl bg-white/30 animate-ping" />
                  )}
                  {listening ? (
                    <Mic className="w-5 h-5 text-white relative z-10" />
                  ) : (
                    <Volume2 className="w-5 h-5 text-white relative z-10" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs sm:text-sm font-extrabold flex items-center gap-2 flex-wrap">
                    <span>
                      {listening
                        ? 'Listening — Speak Your Order...'
                        : transcribingVoice
                          ? 'Understanding Your Voice...'
                          : isSpeakingVoice
                            ? 'Genie Speaking (Hands-Free)...'
                            : isStreaming
                              ? 'Genie Processing Order...'
                              : voiceError
                                ? 'Voice Mic Paused'
                                : 'Voice Mode Active (Until Order Placed)'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = micMode === 'auto' ? 'whisper' : micMode === 'whisper' ? 'browser' : 'auto';
                        setMicMode(next);
                        micModeRef.current = next;
                        if (listening || voiceSessionActive) {
                          startVoiceRecognition(false);
                        }
                      }}
                      className="px-2 py-0.5 rounded-full bg-white/20 hover:bg-white/30 text-[10px] font-bold tracking-wide cursor-pointer"
                      title="Switch microphone engine (Auto, HD Whisper, or Live Browser Mic)"
                    >
                      {micMode === 'whisper'
                        ? 'HD Whisper'
                        : micMode === 'browser'
                          ? 'Live Mic'
                          : 'Auto Mic'}
                    </button>
                  </div>
                  <div className="text-[11px] text-white/90 truncate mt-0.5">
                    {voiceError
                      ? voiceError
                      : interimTranscript
                        ? `"${interimTranscript}"`
                        : listening
                          ? 'Say a dish, edit ("make it two"), or "yes" to confirm'
                          : 'Genie will keep listening hands-free until order is placed'}
                  </div>
                  {listening && micLevel > 0 && (
                    <div className="mt-1.5 h-1 w-36 rounded-full bg-white/25 overflow-hidden">
                      <div
                        className="h-full bg-white rounded-full transition-all duration-75"
                        style={{ width: `${Math.round(Math.max(12, micLevel * 100))}%` }}
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <VoiceWaveformSvg active={listening || isSpeakingVoice || transcribingVoice} size="lg" colorClass="bg-white" />
                {listening && mediaRecorderRef.current?.state === 'recording' && (
                  <button
                    type="button"
                    onClick={handleVoiceInput}
                    className="px-3 py-1.5 rounded-xl bg-white text-slate-900 text-xs font-bold hover:bg-slate-100 cursor-pointer"
                  >
                    Done
                  </button>
                )}
                {isSpeakingVoice && !listening && !transcribingVoice && (
                  <button
                    type="button"
                    onClick={() => startVoiceRecognition(true)}
                    className="px-3 py-1.5 rounded-xl bg-white text-slate-900 text-xs font-bold hover:bg-slate-100 cursor-pointer"
                  >
                    Interrupt &amp; Speak
                  </button>
                )}
                {!listening && !transcribingVoice && !isSpeakingVoice && !isStreaming && (
                  <button
                    type="button"
                    onClick={() => startVoiceRecognition(true)}
                    className="px-3 py-1.5 rounded-xl bg-white text-slate-900 text-xs font-bold hover:bg-slate-100 cursor-pointer"
                  >
                    Speak Now
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => stopVoiceSession(true)}
                  className="px-3 py-1.5 rounded-xl bg-black/25 hover:bg-black/40 text-white text-xs font-bold cursor-pointer border border-white/20"
                >
                  End Voice
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 focus-within:border-orange-400 focus-within:ring-2 focus-within:ring-orange-400/20 rounded-2xl px-3 py-2 transition">
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            whileHover={{ scale: 1.03 }}
            onClick={handleVoiceInput}
            title="Start Hands-Free Voice Ordering (chimes & stays active until order completes)"
            className={`px-3.5 py-2.5 rounded-xl transition cursor-pointer flex items-center gap-2 font-bold text-xs shrink-0 ${
              listening
                ? 'bg-gradient-to-r from-rose-600 to-[#FF5A1F] text-white shadow-lg shadow-rose-500/30 scale-105'
                : transcribingVoice
                  ? 'bg-amber-500 text-white shadow-md'
                  : voiceSessionActive
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/25'
                    : 'bg-white text-slate-700 border border-slate-200 hover:border-[#FF5A1F] hover:text-[#FF5A1F] shadow-2xs'
            }`}
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            <span>
              {listening
                ? 'Listening...'
                : transcribingVoice
                  ? 'Transcribing...'
                  : 'Voice Order'}
            </span>
            {listening && <VoiceWaveformSvg active={true} size="sm" />}
          </motion.button>

          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              hinglishMode
                ? 'Boliye! e.g. "Kuch spicy veg bhejo 300 ke andar" ya "haan order kar do"'
                : 'Ask Genie: "Spicy veg under ₹300 arriving in 30 mins" or "make it two"...'
            }
            className="flex-1 bg-transparent text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none min-w-0"
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={() => stop()}
              className="px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="p-2.5 rounded-xl bg-gradient-to-r from-[#FF5A1F] to-[#FF7828] text-white shadow-md shadow-orange-500/25 hover:brightness-105 disabled:opacity-40 transition cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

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
}: {
  part: Record<string, unknown>;
  onQuickConfirm: (msg: string) => void;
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
            const topDish = dishes[0];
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
  const [isSpeakingVoice, setIsSpeakingVoice] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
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

  useEffect(() => {
    voiceSessionRef.current = voiceSessionActive;
  }, [voiceSessionActive]);

  useEffect(() => {
    voiceSpeakRef.current = voiceSpeak;
  }, [voiceSpeak]);

  function playVoiceTone(kind: 'start' | 'heard' | 'complete' | 'stop') {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes =
        kind === 'start'
          ? [523.25, 659.25]
          : kind === 'heard'
            ? [783.99]
            : kind === 'complete'
              ? [523.25, 659.25, 783.99, 1046.5]
              : [440, 329.63];

      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.08 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.17);
      });
      setTimeout(() => ctx.close().catch(() => {}), 800);
    } catch {}
  }

  function stopVoiceSession() {
    setVoiceSessionActive(false);
    voiceSessionRef.current = false;
    setListening(false);
    setInterimTranscript('');
    try {
      recognitionRef.current?.stop?.();
    } catch {}
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      setIsSpeakingVoice(false);
    }
    playVoiceTone('stop');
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
    onFinish: ({ message }) => {
      onCartAndOrdersRefresh();

      const orderPlacedInMsg = message.parts?.some((p) => {
        const pt = p as Record<string, unknown>;
        if (pt.type !== 'tool-place_order' || pt.state !== 'output-available') return false;
        const out = pt.output as Record<string, unknown> | undefined;
        return Boolean(out?.ok && out?.order);
      });

      const shouldSpeak = voiceSpeakRef.current || voiceSessionRef.current;
      if (shouldSpeak && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        if (!spokenIdsRef.current.has(message.id)) {
          spokenIdsRef.current.add(message.id);
          const text = message.parts
            .map((p) => (p.type === 'text' ? p.text : ''))
            .join(' ')
            .replace(/`conf_[a-f0-9]+`/gi, 'confirmation locked')
            .replace(/conf_[a-f0-9]+/gi, 'confirmation locked')
            .replace(/[*`#⚠️🛡️🎉]/g, '')
            .replace(/\s+/g, ' ')
            .trim();

          if (text) {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(text);
            utter.lang = hinglishMode ? 'en-IN' : 'en-IN';
            utter.rate = 1.03;
            setIsSpeakingVoice(true);
            utter.onend = () => {
              setIsSpeakingVoice(false);
              if (orderPlacedInMsg) {
                playVoiceTone('complete');
                setVoiceSessionActive(false);
                voiceSessionRef.current = false;
              } else if (voiceSessionRef.current) {
                // Auto-continue listening until the order is finished
                setTimeout(() => {
                  if (voiceSessionRef.current) startVoiceRecognition(false);
                }, 260);
              }
            };
            utter.onerror = () => setIsSpeakingVoice(false);
            window.speechSynthesis.speak(utter);
            return;
          }
        }
      }

      if (orderPlacedInMsg) {
        playVoiceTone('complete');
        setVoiceSessionActive(false);
        voiceSessionRef.current = false;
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
      try {
        recognitionRef.current?.stop?.();
      } catch {}
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  function handleSend(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    clearError?.();
    sendMessage(
      { text: trimmed },
      {
        body: {
          hinglishMode,
          llmOverride: llmConfig,
        },
      }
    );
    setInput('');
  }

  function startVoiceRecognition(playTone = true) {
    if (typeof window === 'undefined') return;
    if (!user) {
      onRequireAuth();
      return;
    }

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      if (playTone) playVoiceTone('start');
      setInput('Order something spicy under 300 arriving in 30 minutes');
      return;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      setIsSpeakingVoice(false);
    }

    setVoiceSessionActive(true);
    voiceSessionRef.current = true;
    setVoiceSpeak(true);
    voiceSpeakRef.current = true;
    if (playTone) playVoiceTone('start');

    try {
      recognitionRef.current?.stop?.();
    } catch {}

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rec = new (SpeechRec as any)();
    recognitionRef.current = rec;
    rec.lang = hinglishMode ? 'hi-IN' : 'en-IN';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    setListening(true);
    setInterimTranscript('');

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (ev: any) => {
      let interim = '';
      let finalTxt = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) finalTxt += res[0].transcript;
        else interim += res[0].transcript;
      }
      if (interim) setInterimTranscript(interim);
      if (finalTxt.trim()) {
        setListening(false);
        setInterimTranscript('');
        playVoiceTone('heard');
        setInput(finalTxt.trim());
        handleSend(finalTxt.trim());
      }
    };
    rec.onerror = () => {
      setListening(false);
      setInterimTranscript('');
    };
    rec.onend = () => {
      setListening(false);
    };
    rec.start();
  }

  function handleVoiceInput() {
    if (listening) {
      try {
        recognitionRef.current?.stop?.();
      } catch {}
      setListening(false);
      return;
    }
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
              onClick={() => setVoiceSpeak((v) => !v)}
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
                onClick={() => setMessages([])}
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
          {(listening || voiceSessionActive || isSpeakingVoice) && (
            <motion.div
              initial={{ opacity: 0, height: 0, y: 8 }}
              animate={{ opacity: 1, height: 'auto', y: 0 }}
              exit={{ opacity: 0, height: 0, y: 8 }}
              transition={{ type: 'spring', stiffness: 360, damping: 28 }}
              className={`rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 border shadow-md ${
                listening
                  ? 'bg-gradient-to-r from-[#FF5A1F] via-[#FF6E24] to-rose-600 text-white border-orange-400'
                  : isSpeakingVoice
                    ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white border-indigo-400'
                    : 'bg-slate-900 text-white border-slate-700'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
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
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-extrabold flex items-center gap-2">
                    <span>
                      {listening
                        ? 'Listening — Speak Your Order...'
                        : isSpeakingVoice
                          ? 'Genie Speaking (Hands-Free)...'
                          : isStreaming
                            ? 'Genie Processing Order...'
                            : 'Voice Mode Active (Until Order Placed)'}
                    </span>
                  </div>
                  <div className="text-[11px] text-white/85 truncate">
                    {interimTranscript
                      ? `"${interimTranscript}"`
                      : listening
                        ? 'Say a dish, edit ("make it two"), or "yes" to confirm'
                        : 'Genie will listen again after finishing this response'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <VoiceWaveformSvg active={listening || isSpeakingVoice} size="lg" colorClass="bg-white" />
                {!listening && !isSpeakingVoice && !isStreaming && (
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
                  onClick={stopVoiceSession}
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
                : voiceSessionActive
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/25'
                  : 'bg-white text-slate-700 border border-slate-200 hover:border-[#FF5A1F] hover:text-[#FF5A1F] shadow-2xs'
            }`}
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            <span>{listening ? 'Listening...' : 'Voice Order'}</span>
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

'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FastForward,
  Lock,
  MapPin,
  Minus,
  PackageCheck,
  Plus,
  Radio,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { CartSummary, Order, OrderStatus, UserProfile } from '@/lib/types';
import { DeliveryRouteMapSvg, DietBadgeIcon, GuardrailShieldGraphic, SpiceFlameMeter } from './BrandGraphics';

const ORDER_STAGES: Array<{ status: OrderStatus; label: string }> = [
  { status: 'PLACED', label: 'Placed' },
  { status: 'ACCEPTED', label: 'Accepted' },
  { status: 'PREPARING', label: 'Preparing' },
  { status: 'OUT_FOR_DELIVERY', label: 'On the Way' },
  { status: 'DELIVERED', label: 'Delivered' },
];

const FRIENDLY_ORDER_STATUS: Record<string, string> = {
  PLACED: 'Order Placed',
  ACCEPTED: 'Kitchen Accepted',
  PREPARING: 'Cooking Fresh',
  OUT_FOR_DELIVERY: 'On the Way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export function CartAndTrackerPanel({
  user,
  cart,
  orders,
  onCartMutated,
  onOrderMutated,
  onRequireAuth,
}: {
  user: UserProfile | null;
  cart: CartSummary | null;
  orders: Order[];
  onCartMutated: (cart?: CartSummary | null) => void;
  onOrderMutated: (order?: Order) => void;
  onRequireAuth: () => void;
}) {
  const [subTab, setSubTab] = useState<'cart' | 'orders'>('cart');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<{
    confirmation_id: string;
    expires_at: string;
    requires_high_value_confirmation: boolean;
    exceeds_user_budget: boolean;
    guardrail_warnings: string[];
  } | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [liveOrder, setLiveOrder] = useState<Order | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [prevLatestOrderId, setPrevLatestOrderId] = useState<string | null>(null);

  const activeOrder = liveOrder ?? orders[0] ?? null;

  // Keep liveOrder synced and auto-switch to live Track tab when a new order is placed from Chat
  useEffect(() => {
    if (orders.length > 0) {
      const latest = orders[0];
      if (prevLatestOrderId !== null && latest.id !== prevLatestOrderId && latest.status !== 'DELIVERED' && latest.status !== 'CANCELLED') {
        setLiveOrder(latest);
        setSubTab('orders');
      } else {
        setLiveOrder((prev) => {
          if (!prev) return latest;
          const match = orders.find((o) => o.id === prev.id);
          return match || latest;
        });
      }
      setPrevLatestOrderId(latest.id);
    } else {
      setLiveOrder(null);
      setPrevLatestOrderId(null);
    }
  }, [orders, prevLatestOrderId]);

  // G3: Live SSE subscription for active non-terminal orders
  const activeOrderRef = useRef<Order | null>(activeOrder);
  activeOrderRef.current = activeOrder;

  const trackingOrderId =
    activeOrder && activeOrder.status !== 'DELIVERED' && activeOrder.status !== 'CANCELLED'
      ? activeOrder.id
      : null;

  useEffect(() => {
    if (!trackingOrderId) {
      setSseConnected(false);
      return;
    }
    let fallbackTimer: ReturnType<typeof setInterval> | null = null;
    const startFallback = () => {
      if (fallbackTimer) return;
      fallbackTimer = setInterval(async () => {
        try {
          const res = await fetch(`/api/orders/${trackingOrderId}/simulate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ check_only: true, sync_order: activeOrderRef.current }),
          });
          if (res.ok) {
            const d = await res.json();
            if (d.order) {
              setLiveOrder(d.order);
              onOrderMutated(d.order);
            }
          }
        } catch {}
      }, 4500);
    };

    const es = new EventSource(`/api/orders/${trackingOrderId}/stream`);
    setSseConnected(true);
    es.addEventListener('order', (ev) => {
      try {
        const updated = JSON.parse((ev as MessageEvent).data) as Order;
        setLiveOrder(updated);
        if (updated.status === 'DELIVERED' || updated.status === 'CANCELLED') {
          es.close();
          setSseConnected(false);
          onOrderMutated(updated);
        }
      } catch {}
    });
    es.onerror = () => {
      setSseConnected(false);
      es.close();
      startFallback();
    };
    return () => {
      es.close();
      if (fallbackTimer) clearInterval(fallbackTimer);
      setSseConnected(false);
    };
  }, [trackingOrderId, onOrderMutated]);

  // Clear stale preview if cart changes
  useEffect(() => {
    setPreviewData(null);
    setHighValueChecked(false);
  }, [cart?.subtotal, cart?.item_count]);

  async function updateQty(dishId: string, nextQty: number) {
    setBusyId(dishId);
    setErrorMsg('');
    try {
      const res = await fetch('/api/cart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dish_id: dishId,
          quantity: nextQty,
          mode: 'set',
          sync_items: cart?.items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Update failed');
      onCartMutated(data.cart);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Cart update error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleClearCart() {
    setBusyId('clear');
    await fetch('/api/cart', { method: 'DELETE' });
    setBusyId(null);
    onCartMutated(null);
  }

  async function handlePreviewOrder() {
    setBusyId('preview');
    setErrorMsg('');
    try {
      const res = await fetch('/api/orders?action=preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'preview',
          sync_items: cart?.items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Preview failed');
      setPreviewData(data);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Preview error');
    } finally {
      setBusyId(null);
    }
  }

  async function handlePlaceOrder() {
    if (!previewData) return;
    setBusyId('place');
    setErrorMsg('');
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmation_id: previewData.confirmation_id,
          confirm_high_value: previewData.requires_high_value_confirmation ? highValueChecked : false,
          sync_items: cart?.items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Place order failed');
      setPreviewData(null);
      setHighValueChecked(false);
      setLiveOrder(data.order);
      setSubTab('orders');
      onCartMutated(null);
      onOrderMutated(data.order);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Order failed');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSimulateStep(orderId: string) {
    setBusyId(`sim-${orderId}`);
    setErrorMsg('');
    try {
      const targetOrder = orders.find((o) => o.id === orderId) || activeOrder;
      const res = await fetch(`/api/orders/${orderId}/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sync_order: targetOrder }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Simulation failed');
      if (data.order) {
        setLiveOrder(data.order);
        onOrderMutated(data.order);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Simulation error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancelOrder(orderId: string) {
    setBusyId(`cancel-${orderId}`);
    setErrorMsg('');
    try {
      const targetOrder = orders.find((o) => o.id === orderId) || activeOrder;
      const res = await fetch(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sync_order: targetOrder }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Cancel failed');
      setLiveOrder(data.order);
      onOrderMutated(data.order);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Cancel failed');
    } finally {
      setBusyId(null);
    }
  }

  const total = cart?.total ?? 0;
  const userBudget = user?.budget ?? 500;
  const budgetPct = Math.min(100, Math.round((total / Math.max(userBudget, 1)) * 100));
  const hasRunningOrder =
    activeOrder && activeOrder.status !== 'DELIVERED' && activeOrder.status !== 'CANCELLED';

  return (
    <aside className="flex flex-col rounded-3xl bg-white/90 backdrop-blur-xl border border-slate-200/80 shadow-xl shadow-slate-900/5 overflow-hidden h-[calc(100vh-6.2rem)] sticky top-20">
      {/* Guardrail Shield Header */}
      <div className="px-4 py-3 border-b border-slate-100 bg-gradient-to-r from-emerald-50/70 via-white to-orange-50/60 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <GuardrailShieldGraphic active={Boolean(user)} />
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
              <span>Order Bag &amp; Tracking</span>
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            </div>
            <div className="text-[11px] text-slate-500 truncate">
              {user
                ? `${user.diet.toUpperCase()} · ${
                    user.allergens.length > 0 ? `Filtered: ${user.allergens.join(', ')}` : 'Allergy-Safe'
                  }`
                : 'Sign in for allergy-safe checkout'}
            </div>
          </div>
        </div>

        {/* Sub-tab toggle */}
        <div className="flex bg-slate-100 p-0.5 rounded-xl border border-slate-200/70 shrink-0">
          <button
            onClick={() => setSubTab('cart')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center gap-1 ${
              subTab === 'cart' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
            }`}
          >
            <ShoppingBag className="w-3 h-3 text-[#FF5A1F]" />
            Cart {cart && cart.item_count > 0 ? `(${cart.item_count})` : ''}
          </button>
          <button
            onClick={() => setSubTab('orders')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center gap-1 ${
              subTab === 'orders' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
            }`}
          >
            <Radio className={`w-3 h-3 ${hasRunningOrder ? 'text-emerald-500 animate-pulse' : 'text-slate-400'}`} />
            Track {orders.length > 0 ? `(${orders.length})` : ''}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="mx-4 mt-3 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
          {errorMsg}
        </div>
      )}

      {!user ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-orange-50 border border-orange-200 flex items-center justify-center text-2xl">
            🛡️
          </div>
          <div className="text-sm font-bold text-slate-900">Sign in to activate live cart & tracking</div>
          <p className="text-xs text-slate-500 max-w-xs">
            Every bag and order is private to your account and automatically checked against your diet and allergy preferences.
          </p>
          <button
            onClick={onRequireAuth}
            className="px-4 py-2 rounded-xl bg-[#FF5A1F] text-white text-xs font-bold shadow-md shadow-orange-500/20 cursor-pointer"
          >
            Sign In / Instant Demo
          </button>
        </div>
      ) : subTab === 'cart' ? (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Cart Items */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {!cart || cart.items.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4 space-y-3">
                {hasRunningOrder && activeOrder && (
                  <button
                    type="button"
                    onClick={() => setSubTab('orders')}
                    className="w-full p-3 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white text-left shadow-md hover:brightness-105 transition cursor-pointer flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-100 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                        Live Order Active · {FRIENDLY_ORDER_STATUS[activeOrder.status] || activeOrder.status}
                      </div>
                      <div className="text-xs font-extrabold truncate mt-0.5">
                        {activeOrder.restaurant_name} · ETA ~{activeOrder.estimated_eta_minutes}m
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-xl bg-white/20 text-[11px] font-bold shrink-0">
                      Track →
                    </span>
                  </button>
                )}
                <div className="w-14 h-14 rounded-3xl bg-slate-50 border border-slate-200/80 flex items-center justify-center">
                  <ShoppingBag className="w-6 h-6 text-slate-400" />
                </div>
                <div className="text-sm font-bold text-slate-800">Your cart is empty</div>
                <p className="text-xs text-slate-500 max-w-[240px]">
                  Ask Genie on the left — e.g. &ldquo;Order something spicy under ₹300 arriving in 30 mins&rdquo; — or add dishes from Explore.
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between text-[11px] text-slate-500 px-1">
                  <span className="font-semibold text-slate-700 truncate">
                    {cart.restaurant_names.join(', ')}
                  </span>
                  <button
                    onClick={handleClearCart}
                    disabled={busyId === 'clear'}
                    className="text-rose-600 hover:underline font-semibold cursor-pointer"
                  >
                    Clear
                  </button>
                </div>

                <AnimatePresence initial={false}>
                  {cart.items.map((item) => (
                    <motion.div
                      key={item.dish_id}
                      layout
                      initial={{ opacity: 0, y: 10, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, x: 24, scale: 0.95 }}
                      transition={{ duration: 0.22 }}
                      className="p-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 hover:bg-white transition shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <DietBadgeIcon
                              vegType={item.dish.veg_type}
                              jainFriendly={item.dish.jain_friendly}
                            />
                            <span className="text-xs font-bold text-slate-900 truncate">
                              {item.dish.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-500">
                            <SpiceFlameMeter level={item.dish.spice_level} />
                            <span>·</span>
                            <span className="inline-flex items-center gap-0.5">
                              <Clock className="w-3 h-3" /> {item.delivery_eta_minutes}m
                            </span>
                            <span>·</span>
                            <span className="font-mono text-slate-600">₹{item.dish.price}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="flex items-center bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                            <button
                              disabled={busyId === item.dish_id}
                              onClick={() => updateQty(item.dish_id, item.quantity - 1)}
                              className="p-1.5 hover:bg-slate-100 text-slate-600 cursor-pointer disabled:opacity-40"
                            >
                              {item.quantity <= 1 ? (
                                <Trash2 className="w-3 h-3 text-rose-500" />
                              ) : (
                                <Minus className="w-3 h-3" />
                              )}
                            </button>
                            <span className="px-2 text-xs font-bold font-mono text-slate-900">
                              {item.quantity}
                            </span>
                            <button
                              disabled={busyId === item.dish_id}
                              onClick={() => updateQty(item.dish_id, item.quantity + 1)}
                              className="p-1.5 hover:bg-slate-100 text-slate-600 cursor-pointer disabled:opacity-40"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </>
            )}
          </div>

          {/* Cart Footer & Checkout */}
          {cart && cart.items.length > 0 && (
            <div className="p-4 border-t border-slate-100 bg-slate-50/80 space-y-3">
              {/* Budget & ₹2,000 Guardrail Meter */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-[11px] font-semibold">
                  <span className="text-slate-600">
                    Meal Budget (Target ₹{userBudget})
                  </span>
                  <span
                    className={`font-mono font-bold ${
                      cart.exceeds_high_value_threshold
                        ? 'text-rose-600'
                        : cart.exceeds_user_budget
                          ? 'text-amber-600'
                          : 'text-emerald-600'
                    }`}
                  >
                    ₹{cart.total}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${budgetPct}%` }}
                    transition={{ type: 'spring', stiffness: 220, damping: 26 }}
                    className={`h-full rounded-full ${
                      cart.exceeds_high_value_threshold
                        ? 'bg-rose-500'
                        : cart.exceeds_user_budget
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                    }`}
                  />
                </div>
                {cart.exceeds_high_value_threshold && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-800 flex items-start gap-1.5"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" />
                    <span>
                      <strong>Order Confirmation (&gt; ₹2,000):</strong> Large orders require a quick extra check before checkout.
                    </span>
                  </motion.div>
                )}
              </div>

              <div className="text-[11px] text-slate-600 space-y-1 bg-white p-2.5 rounded-xl border border-slate-200/80">
                <div className="flex justify-between">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-[#FF5A1F]" /> Delivery Address
                  </span>
                  <span className="font-semibold text-slate-800 truncate max-w-[165px]">
                    {user.address}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Estimated Arrival</span>
                  <span className="font-mono font-bold text-slate-900">
                    ~{cart.estimated_eta_minutes} mins
                  </span>
                </div>
                <div className="flex justify-between text-xs font-extrabold text-slate-900 pt-1 border-t border-slate-100">
                  <span>Total (Free Delivery)</span>
                  <span className="font-mono">₹{cart.total}</span>
                </div>
              </div>

              {!previewData ? (
                <button
                  onClick={handlePreviewOrder}
                  disabled={busyId === 'preview'}
                  className="w-full py-2.5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-md transition cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  {busyId === 'preview' ? 'Preparing Summary...' : 'Review Bill & Checkout'}
                </button>
              ) : (
                <motion.div
                  initial={{ opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="p-3 rounded-2xl bg-emerald-50/90 border border-emerald-200 space-y-2.5"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-emerald-900 flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      Order Ready to Confirm
                    </span>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-white border border-emerald-200 text-emerald-800 font-semibold">
                      Ref #{previewData.confirmation_id.replace(/^conf_/, '').slice(0, 6).toUpperCase()}
                    </span>
                  </div>

                  {previewData.requires_high_value_confirmation && (
                    <label className="flex items-start gap-2 text-[11px] text-rose-800 bg-rose-50 border border-rose-200 p-2 rounded-xl cursor-pointer">
                      <input
                        type="checkbox"
                        checked={highValueChecked}
                        onChange={(e) => setHighValueChecked(e.target.checked)}
                        className="mt-0.5 accent-rose-600"
                      />
                      <span>
                        Confirm high-value spend of <strong>₹{cart.total}</strong> (exceeds ₹2,000 limit)
                      </span>
                    </label>
                  )}

                  <button
                    onClick={handlePlaceOrder}
                    disabled={
                      busyId === 'place' ||
                      (previewData.requires_high_value_confirmation && !highValueChecked)
                    }
                    className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#FF5A1F] to-[#FF7828] text-white text-xs font-extrabold shadow-md shadow-orange-500/25 hover:brightness-105 cursor-pointer disabled:opacity-50"
                  >
                    {busyId === 'place' ? 'Placing Order...' : `Confirm & Place Order · ₹${cart.total}`}
                  </button>
                </motion.div>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Live Orders Tracker Tab */
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {orders.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-8 space-y-2">
              <PackageCheck className="w-8 h-8 text-slate-300" />
              <div className="text-sm font-bold text-slate-800">No orders yet</div>
              <p className="text-xs text-slate-500">
                Place an order via Genie or Cart to watch real-time SSE tracking!
              </p>
            </div>
          ) : (
            <>
              {activeOrder && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-extrabold text-slate-900 font-mono">
                        {activeOrder.id}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {activeOrder.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(', ')}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 ${
                        activeOrder.status === 'DELIVERED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : activeOrder.status === 'CANCELLED'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-orange-100 text-orange-800'
                      }`}
                    >
                      {sseConnected && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />}
                      {FRIENDLY_ORDER_STATUS[activeOrder.status] || activeOrder.status}
                    </span>
                  </div>

                  {/* Animated Route Map SVG */}
                  <DeliveryRouteMapSvg
                    status={activeOrder.status}
                    restaurantName={activeOrder.restaurant_name}
                    city={activeOrder.city}
                    etaMinutes={activeOrder.estimated_eta_minutes}
                  />

                  {/* 5-Stage Animated Stepper */}
                  {activeOrder.status !== 'CANCELLED' ? (
                    <div className="space-y-2 bg-slate-50 rounded-2xl p-3 border border-slate-200/80">
                      {ORDER_STAGES.map((stage, idx) => {
                        const curIdx = ORDER_STAGES.findIndex(
                          (s) => s.status === activeOrder.status
                        );
                        const done = idx <= curIdx;
                        const isCurrent = idx === curIdx;
                        const ev = activeOrder.timeline.find((t) => t.status === stage.status);
                        return (
                          <div key={stage.status} className="flex items-start gap-2.5">
                            <div
                              className={`mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                                done
                                  ? 'bg-emerald-500 text-white'
                                  : 'bg-slate-200 text-slate-400'
                              } ${isCurrent && activeOrder.status !== 'DELIVERED' ? 'ring-4 ring-emerald-500/20' : ''}`}
                            >
                              {done ? <CheckCircle2 className="w-3 h-3" /> : <Sparkles className="w-2.5 h-2.5" />}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex justify-between text-xs">
                                <span className={done ? 'font-bold text-slate-900' : 'text-slate-400 font-medium'}>
                                  {stage.label}
                                </span>
                                {ev && (
                                  <span className="text-[10px] font-mono text-slate-400">
                                    {new Date(ev.timestamp).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      second: '2-digit',
                                    })}
                                  </span>
                                )}
                              </div>
                              {ev && <div className="text-[11px] text-slate-500">{ev.note}</div>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
                      <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>Order cancelled. Full refund initiated for ₹{activeOrder.total}.</span>
                    </div>
                  )}

                  {activeOrder.status !== 'DELIVERED' && activeOrder.status !== 'CANCELLED' && (
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleSimulateStep(activeOrder.id)}
                        disabled={busyId === `sim-${activeOrder.id}`}
                        className="flex-1 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <FastForward className="w-3.5 h-3.5" />
                        Simulate Next Stage
                      </button>
                      <button
                        onClick={() => handleCancelOrder(activeOrder.id)}
                        disabled={busyId === `cancel-${activeOrder.id}`}
                        className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}

              {orders.length > 1 && (
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="text-[11px] font-bold uppercase text-slate-400">
                    Order History
                  </div>
                  {orders.map((ord) => (
                    <button
                      key={ord.id}
                      onClick={() => setLiveOrder(ord)}
                      className={`w-full text-left p-2.5 rounded-xl border text-xs transition cursor-pointer ${
                        activeOrder?.id === ord.id
                          ? 'border-orange-300 bg-orange-50/50'
                          : 'border-slate-200/80 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex justify-between font-bold text-slate-900">
                        <span>{ord.restaurant_name}</span>
                        <span className="font-mono">₹{ord.total}</span>
                      </div>
                      <div className="flex justify-between text-[11px] text-slate-500 mt-0.5">
                        <span className="font-mono">{ord.id}</span>
                        <span>{FRIENDLY_ORDER_STATUS[ord.status] || ord.status}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
}

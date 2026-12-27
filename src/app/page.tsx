'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { AuthProfileModal, LlmClientConfig } from '@/components/AuthProfileModal';
import { CartAndTrackerPanel } from '@/components/CartAndTrackerPanel';
import { ChatWorkspace } from '@/components/ChatWorkspace';
import { EvalWorkspace } from '@/components/EvalWorkspace';
import { ExploreWorkspace } from '@/components/ExploreWorkspace';
import { McpLabWorkspace } from '@/components/McpLabWorkspace';
import { CityVibe, Navbar, WorkspaceTab } from '@/components/Navbar';
import { CartSummary, Order, UserPreferenceMemory, UserProfile } from '@/lib/types';

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [memory, setMemory] = useState<UserPreferenceMemory | null>(null);
  const [vibe, setVibe] = useState<CityVibe | null>(null);
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [ephemeralDb, setEphemeralDb] = useState(false);
  const [loadingInit, setLoadingInit] = useState(true);
  const cartRef = useRef<CartSummary | null>(null);
  const ordersRef = useRef<Order[]>([]);

  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'profile' | 'auth' | 'engine'>('profile');
  const [llmConfig, setLlmConfig] = useState<LlmClientConfig>({
    mode: 'auto',
    provider: 'gemini',
    apiKey: '',
    model: '',
  });

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('twiggy_llm_cfg');
      if (saved) setLlmConfig({ mode: 'auto', ...JSON.parse(saved) });
    } catch {}
  }, []);

  const saveLlmConfig = (cfg: LlmClientConfig) => {
    setLlmConfig(cfg);
    try {
      sessionStorage.setItem('twiggy_llm_cfg', JSON.stringify(cfg));
    } catch {}
  };

  const persistSnap = useCallback((uid: string, nextCart: CartSummary | null, nextOrders: Order[]) => {
    try {
      sessionStorage.setItem(
        `twiggy_snap_${uid}`,
        JSON.stringify({ cart: nextCart, orders: nextOrders })
      );
    } catch {}
  }, []);

  const applyCartSnapshot = useCallback(
    (nextCart: CartSummary | null) => {
      const normalized = nextCart && nextCart.item_count > 0 ? nextCart : null;
      cartRef.current = normalized;
      setCart(normalized);
      if (user) {
        persistSnap(user.id, normalized, ordersRef.current);
      }
    },
    [user, persistSnap]
  );

  const applyOrderSnapshot = useCallback(
    (nextOrder: Order) => {
      setOrders((prev) => {
        const next = [nextOrder, ...prev.filter((o) => o.id !== nextOrder.id)];
        ordersRef.current = next;
        if (user) {
          persistSnap(user.id, cartRef.current, next);
        }
        return next;
      });
    },
    [user, persistSnap]
  );

  const refreshCartAndOrders = useCallback(
    async (explicitUid?: string, isEphemeral?: boolean) => {
      const eph = isEphemeral ?? ephemeralDb;
      const uid = explicitUid ?? user?.id;
      try {
        const [cartRes, ordRes] = await Promise.all([
          fetch('/api/cart', { cache: 'no-store', credentials: 'include' }),
          fetch('/api/orders', { cache: 'no-store', credentials: 'include' }),
        ]);
        let serverCart: CartSummary | null = null;
        let serverOrders: Order[] = [];
        if (cartRes.ok) {
          const c = await cartRes.json();
          serverCart = c.cart && c.cart.item_count > 0 ? c.cart : null;
        }
        if (ordRes.ok) {
          const o = await ordRes.json();
          serverOrders = o.orders || [];
        }

        if (!eph) {
          setCart(serverCart);
          setOrders(serverOrders);
        } else {
          let stored: { cart?: CartSummary | null; orders?: Order[] } = {};
          if (uid) {
            try {
              const raw = sessionStorage.getItem(`twiggy_snap_${uid}`);
              if (raw) stored = JSON.parse(raw);
            } catch {}
          }
          setCart((prev) => serverCart ?? prev ?? stored.cart ?? null);
          setOrders((prev) => {
            const byId = new Map<string, Order>();
            for (const o of [...serverOrders, ...prev, ...(stored.orders || [])]) {
              if (!byId.has(o.id)) byId.set(o.id, o);
            }
            return Array.from(byId.values());
          });
        }
      } catch {}
    },
    [ephemeralDb, user?.id]
  );

  const refreshAuthAndAll = useCallback(async () => {
    try {
      const meRes = await fetch('/api/auth/me', {
        cache: 'no-store',
        credentials: 'include',
      });
      const me = await meRes.json();
      if (me.user) {
        const isEph = Boolean(me.ephemeral_db);
        setEphemeralDb(isEph);
        setUser(me.user);
        setMemory(me.memory || null);
        setVibe(me.vibe || null);
        await refreshCartAndOrders(me.user.id, isEph);
      } else {
        setUser(null);
        setMemory(null);
        setVibe(null);
        setCart(null);
        setOrders([]);
      }
    } finally {
      setLoadingInit(false);
    }
  }, [refreshCartAndOrders]);

  useEffect(() => {
    refreshAuthAndAll();
  }, [refreshAuthAndAll]);

  async function quickDemoLogin() {
    const res = await fetch('/api/auth/demo', { method: 'POST' });
    if (res.ok) {
      await refreshAuthAndAll();
    }
  }

  const engineLabel =
    llmConfig.mode === 'byok' && llmConfig.apiKey
      ? `✨ ${llmConfig.provider.toUpperCase()}`
      : llmConfig.mode === 'ollama'
        ? `🤖 Local AI`
        : '⚡ Genie Fast';

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        user={user}
        loadingAuth={loadingInit}
        vibe={vibe}
        cartCount={cart?.item_count ?? 0}
        engineLabel={engineLabel}
        onOpenAuth={() => {
          setModalMode(user ? 'profile' : 'auth');
          setModalOpen(true);
        }}
        onOpenSettings={() => {
          setModalMode('engine');
          setModalOpen(true);
        }}
      />

      {!loadingInit && !user && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-4 py-2.5 text-xs"
        >
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Craving something delicious? Try <strong>Twiggy Genie</strong> with 1-click Demo (Aarav · Veg · Peanut-Free) or create your own profile.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={quickDemoLogin}
                className="px-3 py-1 rounded-lg bg-[#FF5A1F] hover:brightness-110 text-white font-bold cursor-pointer transition"
              >
                Try Instant Demo
              </button>
              <button
                onClick={() => {
                  setModalMode('auth');
                  setModalOpen(true);
                }}
                className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold cursor-pointer transition"
              >
                Sign Up / Log In
              </button>
            </div>
          </div>
        </motion.div>
      )}

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-4">
        <AnimatePresence mode="wait">
          {activeTab === 'chat' && (
            <motion.div
              key="chat"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
            >
              <div className="lg:col-span-8">
                <ChatWorkspace
                  user={user}
                  memory={memory}
                  vibe={vibe}
                  cart={cart}
                  llmConfig={llmConfig}
                  onCartAndOrdersRefresh={refreshCartAndOrders}
                  onCartSnapshot={applyCartSnapshot}
                  onOrderSnapshot={applyOrderSnapshot}
                  onRequireAuth={() => {
                    setModalMode('auth');
                    setModalOpen(true);
                  }}
                  onQuickDemoLogin={quickDemoLogin}
                />
              </div>
              <div className="lg:col-span-4">
                <CartAndTrackerPanel
                  user={user}
                  cart={cart}
                  orders={orders}
                  onCartMutated={(nextCart) => {
                    if (nextCart !== undefined) applyCartSnapshot(nextCart);
                    else refreshCartAndOrders();
                  }}
                  onOrderMutated={(nextOrd) => {
                    if (nextOrd) applyOrderSnapshot(nextOrd);
                    else refreshCartAndOrders();
                  }}
                  onRequireAuth={() => {
                    setModalMode('auth');
                    setModalOpen(true);
                  }}
                />
              </div>
            </motion.div>
          )}

          {activeTab === 'explore' && (
            <motion.div
              key="explore"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
            >
              <ExploreWorkspace
                user={user}
                onCartMutated={(nextCart) => {
                  if (nextCart !== undefined) applyCartSnapshot(nextCart);
                  else refreshCartAndOrders();
                }}
                onRequireAuth={() => {
                  setModalMode('auth');
                  setModalOpen(true);
                }}
              />
            </motion.div>
          )}

          {activeTab === 'mcp' && (
            <motion.div
              key="mcp"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
            >
              <McpLabWorkspace />
            </motion.div>
          )}

          {activeTab === 'evals' && (
            <motion.div
              key="evals"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
            >
              <EvalWorkspace />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <AuthProfileModal
        open={modalOpen}
        initialMode={modalMode}
        user={user}
        memory={memory}
        llmConfig={llmConfig}
        onSaveLlmConfig={saveLlmConfig}
        onClose={() => setModalOpen(false)}
        onAuthSuccess={refreshAuthAndAll}
      />
    </div>
  );
}

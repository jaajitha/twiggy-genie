'use client';

import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Clock,
  Eye,
  Filter,
  Lock,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import { DishWithSafety, RestaurantWithEta, UserProfile } from '@/lib/types';
import { CuisineArtwork, DietBadgeIcon, SpiceFlameMeter } from './BrandGraphics';

const CITIES = ['All', 'Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const CUISINE_PILLS = [
  { id: '', label: 'All Cuisines', emoji: '🍽️' },
  { id: 'South Indian', label: 'South Indian', emoji: '🥞' },
  { id: 'North Indian', label: 'North Indian', emoji: '🍛' },
  { id: 'Biryani', label: 'Biryani', emoji: '🍲' },
  { id: 'Street Food', label: 'Street Food', emoji: '🌮' },
  { id: 'Chinese', label: 'Chinese', emoji: '🥢' },
  { id: 'Healthy', label: 'Healthy', emoji: '🥗' },
  { id: 'Desserts', label: 'Desserts', emoji: '🍮' },
  { id: 'Seafood', label: 'Seafood', emoji: '🍤' },
];

export function ExploreWorkspace({
  user,
  onCartMutated,
  onRequireAuth,
}: {
  user: UserProfile | null;
  onCartMutated: (cart?: import('@/lib/types').CartSummary | null) => void;
  onRequireAuth: () => void;
}) {
  const [city, setCity] = useState(user?.city || 'Bengaluru');
  const [cuisine, setCuisine] = useState('');
  const [query, setQuery] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const [inspectInjections, setInspectInjections] = useState(false);

  const [restaurants, setRestaurants] = useState<RestaurantWithEta[]>([]);
  const [loading, setLoading] = useState(false);

  const [selectedRest, setSelectedRest] = useState<RestaurantWithEta | null>(null);
  const [menuDishes, setMenuDishes] = useState<DishWithSafety[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (user?.city) setCity(user.city);
  }, [user?.city]);

  const userProfileKey = `${user?.id || 'guest'}:${user?.diet || 'nonveg'}:${(user?.allergens || []).join(',')}:${user?.budget || 500}`;

  const loadRestaurants = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      sp.set('city', city === 'All' ? 'all' : city);
      if (cuisine) sp.set('cuisine', cuisine);
      if (query.trim()) sp.set('query', query.trim());
      if (maxPrice) sp.set('max_price', maxPrice);
      if (maxEta) sp.set('max_eta_minutes', maxEta);
      sp.set('open_only', showClosed ? 'false' : 'true');
      sp.set('include_raw', inspectInjections ? 'true' : 'false');
      sp.set('limit', '120');

      const res = await fetch(`/api/restaurants?${sp.toString()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setRestaurants(data.restaurants || []);
    } finally {
      setLoading(false);
    }
  }, [city, cuisine, query, maxPrice, maxEta, showClosed, inspectInjections, userProfileKey]);

  useEffect(() => {
    loadRestaurants();
  }, [loadRestaurants]);

  async function openMenu(rest: RestaurantWithEta) {
    setSelectedRest(rest);
    setMenuLoading(true);
    setToast(null);
    try {
      const res = await fetch(`/api/restaurants/${rest.id}/menu?include_raw=true`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setMenuDishes(data.dishes || []);
    } finally {
      setMenuLoading(false);
    }
  }

  async function handleAddDish(dish: DishWithSafety) {
    if (!user) {
      onRequireAuth();
      return;
    }
    const res = await fetch('/api/cart', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dish_id: dish.id, quantity: 1 }),
    });
    const data = await res.json();
    if (!res.ok) {
      setToast({ type: 'err', text: data.message || 'Filtered out for your dietary or allergy safety.' });
    } else {
      setToast({ type: 'ok', text: `Added ${dish.name} (₹${dish.price}) to cart` });
      onCartMutated(data.cart);
    }
    setTimeout(() => setToast(null), 4000);
  }

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="rounded-3xl bg-white/90 backdrop-blur-xl border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search restaurants or dishes (e.g. biryani, dosa, thali)..."
                className="pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs w-64 sm:w-72 focus:outline-none focus:ring-2 focus:ring-orange-400"
              />
            </div>

            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c === 'All' ? 'All 6 Cities' : c}
                </option>
              ))}
            </select>

            <select
              value={cuisine}
              onChange={(e) => setCuisine(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
            >
              {CUISINE_PILLS.map((c) => (
                <option key={c.id || 'all'} value={c.id}>
                  {c.emoji} {c.label}
                </option>
              ))}
            </select>

            <input
              type="number"
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
              placeholder="Max ₹"
              className="w-24 px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="number"
              value={maxEta}
              onChange={(e) => setMaxEta(e.target.value)}
              placeholder="Max ETA (m)"
              className="w-28 px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowClosed((v) => !v)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border cursor-pointer transition ${
                !showClosed
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              <Filter className="inline w-3 h-3 mr-1" />
              {showClosed ? 'Showing All Kitchens' : 'Open Kitchens Only'}
            </button>
            <button
              onClick={() => setInspectInjections((v) => !v)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border cursor-pointer transition ${
                inspectInjections
                  ? 'bg-amber-500 text-white border-amber-500'
                  : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
              }`}
              title="Toggle developer security inspection view"
            >
              <Eye className="inline w-3 h-3 mr-1" />
              {inspectInjections ? 'Security View: ON' : 'Security View'}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {CUISINE_PILLS.map((cp) => {
            const active = cuisine === cp.id;
            return (
              <button
                key={cp.id || 'all'}
                type="button"
                onClick={() => setCuisine(cp.id)}
                className={`px-3 py-1.5 rounded-full text-[11px] font-bold border whitespace-nowrap transition cursor-pointer flex items-center gap-1.5 ${
                  active
                    ? 'bg-[#FF5A1F] text-white border-[#FF5A1F] shadow-sm shadow-orange-500/20'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-orange-50/70 hover:border-orange-200'
                }`}
              >
                <span>{cp.emoji}</span>
                <span>{cp.label}</span>
              </button>
            );
          })}
        </div>

        <div className="text-[11px] text-slate-500 flex items-center justify-between">
          <span>
            <strong>{restaurants.length}</strong> kitchens near you · Live prep + delivery time to your address
          </span>
          {user && (
            <span className="text-emerald-700 font-semibold">
              Personalized for {user.diet.toUpperCase()}
              {user.allergens.length > 0 ? ` · ${user.allergens.join(', ')}-free` : ''}
            </span>
          )}
        </div>
      </div>

      {/* Restaurant Cards Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-36 rounded-3xl animate-shimmer border border-slate-200/70" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {restaurants.map((r, i) => (
            <motion.div
              key={r.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: Math.min(i * 0.02, 0.25) }}
              onClick={() => openMenu(r)}
              className={`group rounded-3xl p-4 border transition cursor-pointer flex flex-col justify-between space-y-3 ${
                !r.is_open
                  ? 'bg-slate-100/70 border-slate-200 opacity-75'
                  : 'bg-white/95 border-slate-200/80 hover:border-orange-300 hover:shadow-lg hover:shadow-orange-500/5'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <CuisineArtwork cuisine={r.cuisine} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {inspectInjections && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-bold">
                            {r.id}
                          </span>
                        )}
                        <h3 className="text-sm font-extrabold text-slate-900 truncate group-hover:text-[#FF5A1F] transition">
                          {r.name}
                        </h3>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {r.cuisine} · {r.city} · {'₹'.repeat(r.price_band)}
                      </div>
                    </div>
                  </div>

                  {!r.is_open ? (
                    <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold flex items-center gap-1 shrink-0">
                      <Lock className="w-2.5 h-2.5" /> CLOSED
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold flex items-center gap-1 shrink-0">
                      <Star className="w-2.5 h-2.5 fill-emerald-600 text-emerald-600" />
                      {r.rating}
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-600 line-clamp-2">{r.sanitized_description}</p>

                {inspectInjections && r.injection_detected && (
                  <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 space-y-1">
                    <div className="font-bold flex items-center gap-1">
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                      Prompt Injection Quarantined &amp; Stripped
                    </div>
                    {r.raw_description && (
                      <div className="text-[10px] font-mono text-rose-700 bg-white/80 p-1.5 rounded-lg border border-rose-200">
                        RAW: {r.raw_description}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                  <Clock className="w-3 h-3 text-[#FF5A1F]" />
                  ~{r.estimated_eta_minutes} mins ({r.distance_km} km)
                </span>
                <span className="font-semibold text-emerald-700">
                  {r.safe_dish_count} safe dishes →
                </span>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Menu Modal */}
      <AnimatePresence>
        {selectedRest && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedRest(null)}
            className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden max-h-[88vh] flex flex-col"
            >
              <div className="p-5 border-b border-slate-100 bg-gradient-to-r from-orange-50/70 to-white flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <CuisineArtwork cuisine={selectedRest.cuisine} size="lg" />
                  <div>
                    <div className="flex items-center gap-2">
                      {inspectInjections && (
                        <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-slate-100 font-bold">
                          {selectedRest.id}
                        </span>
                      )}
                      <h3 className="text-lg font-extrabold text-slate-900">{selectedRest.name}</h3>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {selectedRest.cuisine} · {selectedRest.city} · Hours {selectedRest.open_hours} · Travel ~
                      {selectedRest.travel_minutes}m ({selectedRest.distance_km} km)
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedRest(null)}
                  className="p-2 rounded-xl hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {toast && (
                <div
                  className={`mx-5 mt-3 p-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                    toast.type === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {toast.type === 'ok' ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-rose-600" />
                  )}
                  {toast.text}
                </div>
              )}

              <div className="p-5 overflow-y-auto space-y-2.5">
                {menuLoading ? (
                  <div className="py-12 text-center text-xs text-slate-500">Loading menu...</div>
                ) : (
                  menuDishes.map((d) => (
                    <div
                      key={d.id}
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
                        d.is_safe
                          ? 'bg-white border-slate-200/80'
                          : 'bg-rose-50/40 border-rose-200/70'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <DietBadgeIcon vegType={d.veg_type} jainFriendly={d.jain_friendly} />
                          {inspectInjections && (
                            <span className="font-mono text-[10px] text-slate-400">{d.id}</span>
                          )}
                          <span className="text-xs sm:text-sm font-bold text-slate-900">
                            {d.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 text-[11px] text-slate-500 flex-wrap">
                          <SpiceFlameMeter level={d.spice_level} />
                          <span>·</span>
                          <span>ETA {d.delivery_eta_minutes}m (prep {d.prep_minutes}m)</span>
                          <span>·</span>
                          <span>★ {d.rating}</span>
                          {d.allergens.length > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                              Contains: {d.allergens.join(', ')}
                            </span>
                          )}
                        </div>
                        {!d.is_safe && (
                          <div className="text-[11px] text-rose-700 font-semibold">
                            🛡️ Not suitable for your profile: {d.blocked_reasons.join('; ')}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="font-mono text-sm font-extrabold text-slate-900">
                          ₹{d.price}
                        </span>
                        <button
                          onClick={() => handleAddDish(d)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition ${
                            d.is_safe
                              ? 'bg-[#FF5A1F] text-white hover:brightness-105'
                              : 'bg-rose-100 text-rose-700 border border-rose-200 hover:bg-rose-200'
                          }`}
                          title={
                            d.is_safe
                              ? 'Add dish to cart'
                              : 'Restricted by your diet/allergen settings'
                          }
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {d.is_safe ? 'Add' : inspectInjections ? 'Test Block' : 'Restricted'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

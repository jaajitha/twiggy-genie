'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import { CuisineArtwork, DietBadgeIcon, GenieLampAvatar } from '@/components/BrandGraphics';
import { DishWithSafety, GroupOrder, GroupOrderMember, RestaurantWithEta } from '@/lib/types';

export default function GroupOrderPage() {
  const params = useParams<{ code: string }>();
  const code = params?.code || '';

  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [activeMember, setActiveMember] = useState<GroupOrderMember | null>(null);
  const [restaurants, setRestaurants] = useState<RestaurantWithEta[]>([]);
  const [selectedRest, setSelectedRest] = useState<RestaurantWithEta | null>(null);
  const [dishes, setDishes] = useState<DishWithSafety[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [copied, setCopied] = useState(false);

  // Join form
  const [joinName, setJoinName] = useState('');
  const [joinDiet, setJoinDiet] = useState('veg');
  const [joinAllergens, setJoinAllergens] = useState<string[]>([]);

  const fetchGroup = useCallback(async () => {
    if (!code) return;
    const res = await fetch(`/api/group-orders/${code}`);
    if (res.ok) {
      const data = await res.json();
      setGroup(data.group);
    } else {
      setErrorMsg('Group order not found');
    }
  }, [code]);

  useEffect(() => {
    fetchGroup();
    if (group?.status === 'ORDERED') return;
    const t = setInterval(fetchGroup, 2500);
    return () => clearInterval(t);
  }, [fetchGroup, group?.status]);

  useEffect(() => {
    if (!group?.city) return;
    fetch(`/api/restaurants?city=${encodeURIComponent(group.city)}&limit=15`)
      .then((r) => (r.ok ? r.json() : { restaurants: [] }))
      .then((d) => setRestaurants(d.restaurants || []))
      .catch(() => {});
  }, [group?.city]);

  async function loadRestMenu(r: RestaurantWithEta) {
    setSelectedRest(r);
    try {
      const res = await fetch(`/api/restaurants/${r.id}/menu`);
      if (!res.ok) return;
      const data = await res.json();
      setDishes(data.dishes || []);
    } catch {}
  }

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    const res = await fetch(`/api/group-orders/${code}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'join',
        name: joinName || 'Friend',
        diet: joinDiet,
        allergens: joinAllergens,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setGroup(data.group);
      setActiveMember(data.member);
    } else {
      setErrorMsg(data.message || data.error || 'Could not join');
    }
  }

  async function handleAddDish(dishId: string) {
    if (!activeMember) {
      setErrorMsg('Join as a member first (top-left) or select your profile pill!');
      return;
    }
    setErrorMsg('');
    const res = await fetch(`/api/group-orders/${code}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_item',
        member_id: activeMember.id,
        dish_id: dishId,
        quantity: 1,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setGroup(data.group);
    } else {
      setErrorMsg(data.message || 'Could not add dish — filtered out for your diet or allergies.');
    }
  }

  async function handleHostCheckout() {
    if (!group) return;
    setErrorMsg('');
    const confirmHv = group.total > 2000;
    if (
      confirmHv &&
      !window.confirm(`Group total is ₹${group.total} (> ₹2,000). Confirm group order?`)
    ) {
      return;
    }
    const res = await fetch(`/api/group-orders/${code}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'checkout', confirm_high_value: confirmHv }),
    });
    const data = await res.json();
    if (res.ok) {
      setGroup(data.group);
    } else {
      setErrorMsg(data.message || data.error || 'Host sign-in required to checkout');
    }
  }

  return (
    <div className="min-h-screen p-4 sm:p-6 max-w-6xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white/90 backdrop-blur-xl rounded-3xl p-4 border border-slate-200 shadow-sm">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <GenieLampAvatar size={40} />
          <div>
            <div className="text-sm sm:text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-[#FF5A1F]" />
              Group Order · <span className="font-mono text-[#FF5A1F]">{code}</span>
            </div>
            <div className="text-xs text-slate-500">
              {group
                ? `Hosted by ${group.host_name} in ${group.city} · Every friend's diet & allergy preferences are checked automatically!`
                : 'Loading group order...'}
            </div>
          </div>
        </div>

        <button
          onClick={() => {
            navigator.clipboard?.writeText(window.location.href).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
          className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" />
          {copied ? 'Link Copied!' : 'Copy Share Link'}
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
          {errorMsg}
        </div>
      )}

      {group && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Members + Join + Restaurants */}
          <div className="lg:col-span-7 space-y-4">
            {/* Join / Pick Member */}
            <div className="rounded-3xl bg-white/95 border border-slate-200 p-4 space-y-3">
              <div className="text-xs font-extrabold text-slate-900 uppercase tracking-wide">
                Participants ({group.members.length}) — Click your name or join
              </div>
              <div className="flex flex-wrap gap-2">
                {group.members.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setActiveMember(m)}
                    className={`px-3 py-1.5 rounded-2xl text-xs font-bold border transition cursor-pointer ${
                      activeMember?.id === m.id
                        ? 'bg-[#FF5A1F] text-white border-[#FF5A1F]'
                        : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {m.name} · {m.diet}
                    {m.allergens.length > 0 ? ` (No ${m.allergens.join(', ')})` : ''}
                  </button>
                ))}
              </div>

              {group.status === 'OPEN' && (
                <form onSubmit={handleJoin} className="pt-2 border-t border-slate-100 space-y-2.5">
                  <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-indigo-600" />
                    Join With Your Diet &amp; Allergy Preferences
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      value={joinName}
                      onChange={(e) => setJoinName(e.target.value)}
                      placeholder="Your name (e.g. Riya)"
                      className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
                    />
                    <select
                      value={joinDiet}
                      onChange={(e) => setJoinDiet(e.target.value)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-white"
                    >
                      <option value="veg">Veg</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer hover:bg-indigo-700"
                    >
                      Join as Friend
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {['peanut', 'dairy', 'gluten', 'shellfish', 'soy', 'tree_nut', 'egg'].map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() =>
                          setJoinAllergens((p) =>
                            p.includes(a) ? p.filter((x) => x !== a) : [...p, a]
                          )
                        }
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer ${
                          joinAllergens.includes(a)
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-slate-50 text-slate-600 border-slate-200'
                        }`}
                      >
                        No {a}
                      </button>
                    ))}
                  </div>
                </form>
              )}
            </div>

            {/* Pick Restaurant & Dishes */}
            <div className="rounded-3xl bg-white/95 border border-slate-200 p-4 space-y-3">
              <div className="text-xs font-extrabold text-slate-900">
                Open Restaurants in {group.city}
              </div>
              <div className="flex gap-2 overflow-x-auto pb-2">
                {restaurants.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => loadRestMenu(r)}
                    className={`min-w-[175px] p-2.5 rounded-2xl border text-left shrink-0 cursor-pointer transition ${
                      selectedRest?.id === r.id
                        ? 'border-[#FF5A1F] bg-orange-50/70'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <CuisineArtwork cuisine={r.cuisine} size="sm" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{r.name}</div>
                        <div className="text-[10px] text-slate-500">
                          {r.cuisine} · ★{r.rating}
                        </div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>

              {selectedRest && (
                <div className="space-y-2 max-h-80 overflow-y-auto pt-2 border-t border-slate-100">
                  {dishes.map((d) => (
                    <div
                      key={d.id}
                      className="p-2.5 rounded-xl border border-slate-200/80 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-bold text-slate-900">
                          <DietBadgeIcon vegType={d.veg_type} jainFriendly={d.jain_friendly} />
                          <span className="truncate">{d.name}</span>
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {d.allergens.length > 0 ? `Contains ${d.allergens.join(', ')}` : 'No major allergens'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-bold">₹{d.price}</span>
                        <button
                          onClick={() => handleAddDish(d.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#FF5A1F] text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" /> Add
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Live Shared Group Cart */}
          <div className="lg:col-span-5">
            <motion.div
              layout
              className="rounded-3xl bg-white/95 border border-slate-200 p-5 shadow-lg space-y-4 sticky top-6"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  Live Group Cart
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                    group.status === 'ORDERED'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-orange-100 text-orange-800'
                  }`}
                >
                  {group.status === 'ORDERED' ? 'Order Placed' : 'Open for Friends'}
                </span>
              </div>

              {group.items.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No dishes added yet. Friends can join and add safely from the left!
                </div>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {group.items.map((item) => (
                    <div
                      key={item.id}
                      className="p-2.5 rounded-2xl bg-slate-50 border border-slate-200/70 flex items-center justify-between text-xs"
                    >
                      <div>
                        <div className="font-bold text-slate-900">
                          {item.quantity}× {item.dish_name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Added by <strong>{item.member_name}</strong> · {item.restaurant_name}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-slate-900">
                        ₹{item.price * item.quantity}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-sm font-extrabold">
                <span>Group Total</span>
                <span className="font-mono">₹{group.total}</span>
              </div>

              {group.status === 'OPEN' ? (
                <button
                  onClick={handleHostCheckout}
                  disabled={group.items.length === 0}
                  className="w-full py-2.5 rounded-2xl bg-gradient-to-r from-[#FF5A1F] to-[#FF7828] text-white text-xs font-extrabold shadow-md disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Host: Checkout Combined Group Order
                </button>
              ) : (
                <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Group Order Placed! Order ID: <code className="font-mono">{group.order_id}</code>
                </div>
              )}
            </motion.div>
          </div>
        </div>
      )}
    </div>
  );
}

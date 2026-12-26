'use client';

import { motion } from 'framer-motion';
import {
  Activity,
  Bot,
  Compass,
  MapPin,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Terminal,
  UserCircle2,
} from 'lucide-react';
import { GenieLampAvatar } from './BrandGraphics';
import { UserProfile } from '@/lib/types';

export type WorkspaceTab = 'chat' | 'explore' | 'mcp' | 'evals';

export interface CityVibe {
  city: string;
  slot: string;
  greeting: string;
  weatherLabel: string;
  tempC: number;
  suggestionHeadline: string;
  quickPrompts: string[];
}

const TABS: Array<{ id: WorkspaceTab; label: string; icon: typeof Bot }> = [
  { id: 'chat', label: 'Genie AI', icon: Sparkles },
  { id: 'explore', label: 'Restaurants', icon: Compass },
  { id: 'mcp', label: 'API & Safety', icon: Terminal },
  { id: 'evals', label: 'Benchmarks', icon: Activity },
];

export function Navbar({
  activeTab,
  onSelectTab,
  user,
  loadingAuth = false,
  vibe,
  cartCount,
  engineLabel,
  onOpenAuth,
  onOpenSettings,
}: {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  user: UserProfile | null;
  loadingAuth?: boolean;
  vibe: CityVibe | null;
  cartCount: number;
  engineLabel: string;
  onOpenAuth: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/70 bg-white/80 backdrop-blur-xl">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        {/* Brand + Vibe */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => onSelectTab('chat')}
            className="flex items-center gap-2.5 text-left group"
          >
            <GenieLampAvatar size={40} />
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-slate-900 tracking-tight text-base sm:text-lg whitespace-nowrap">
                  Twiggy <span className="text-[#FF5A1F]">Genie</span>
                </span>
              </div>
              <p className="text-[11px] text-slate-500 hidden sm:block whitespace-nowrap">
                Fresh Delivery · 6 Cities · Allergy-Safe AI
              </p>
            </div>
          </button>

          {vibe && (
            <button
              onClick={onOpenAuth}
              className="hidden xl:inline-flex items-center gap-2 ml-2 px-3 py-1.5 rounded-full bg-amber-50/90 border border-amber-200/80 text-xs text-amber-900 hover:bg-amber-100/80 transition"
              title="Click to update city or address"
            >
              <MapPin className="w-3.5 h-3.5 text-[#FF5A1F]" />
              <span className="font-semibold">{vibe.city}</span>
              <span className="text-amber-700/70">·</span>
              <Sun className="w-3.5 h-3.5 text-amber-500" />
              <span>
                {vibe.tempC}°C {vibe.slot}
              </span>
            </button>
          )}
        </div>

        {/* Center Tabs */}
        <nav className="flex items-center bg-slate-100/90 p-1 rounded-2xl border border-slate-200/70 shrink-0">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => onSelectTab(tab.id)}
                className={`relative flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="activeNavPill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-white shadow-sm border border-slate-200/70"
                  />
                )}
                <Icon className={`relative z-10 w-3.5 h-3.5 shrink-0 ${active ? 'text-[#FF5A1F]' : ''}`} />
                <span className="relative z-10 hidden sm:inline whitespace-nowrap">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap transition cursor-pointer"
            title="AI Engine & API Settings"
          >
            <Sliders className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span className="hidden lg:inline whitespace-nowrap">{engineLabel}</span>
          </button>

          {user ? (
            <button
              onClick={onOpenAuth}
              className="flex items-center gap-2.5 pl-2.5 pr-3 py-1.5 rounded-2xl border border-slate-200 bg-white hover:border-orange-300 hover:shadow-sm transition cursor-pointer"
            >
              <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white flex items-center justify-center text-xs font-bold shadow-sm">
                {user.name.slice(0, 1).toUpperCase()}
              </div>
              <div className="text-left hidden md:block">
                <div className="text-xs font-bold text-slate-900 leading-tight flex items-center gap-1.5">
                  <span>{user.name.split(' ')[0]}</span>
                  <span className="px-1.5 py-[1px] rounded-md text-[10px] font-bold uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                    {user.diet}
                  </span>
                </div>
                <div className="text-[10px] text-slate-500 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-emerald-600" />
                  <span>
                    {user.allergens.length > 0
                      ? `No ${user.allergens.join(', ')}`
                      : 'No allergens'}{' '}
                    · ₹{user.budget}
                  </span>
                </div>
              </div>
              {cartCount > 0 && (
                <motion.span
                  key={cartCount}
                  initial={{ scale: 0.7 }}
                  animate={{ scale: 1 }}
                  className="ml-0.5 px-1.5 py-0.5 rounded-full bg-[#FF5A1F] text-white text-[10px] font-bold"
                >
                  {cartCount}
                </motion.span>
              )}
            </button>
          ) : loadingAuth ? (
            <div className="h-9 w-24 rounded-xl animate-shimmer border border-slate-200/70" />
          ) : (
            <button
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#FF5A1F] to-[#FF7828] text-white text-xs font-bold shadow-md shadow-orange-500/20 hover:brightness-105 transition cursor-pointer"
            >
              <UserCircle2 className="w-4 h-4" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

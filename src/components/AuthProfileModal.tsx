'use client';

import { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  Copy,
  KeyRound,
  LogOut,
  MapPin,
  ShieldAlert,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { Diet, UserPreferenceMemory, UserProfile } from '@/lib/types';

const CITY_OPTIONS = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGEN_OPTIONS = [
  'peanut',
  'dairy',
  'gluten',
  'shellfish',
  'soy',
  'tree_nut',
  'egg',
];
const DIET_OPTIONS: Array<{ value: Diet; label: string; desc: string }> = [
  { value: 'veg', label: 'Vegetarian', desc: 'Veg dishes only' },
  { value: 'jain', label: 'Jain', desc: 'Strictly Jain-friendly' },
  { value: 'eggetarian', label: 'Eggetarian', desc: 'Veg + Egg' },
  { value: 'nonveg', label: 'Non-Veg', desc: 'All dishes' },
];

export interface LlmClientConfig {
  mode: 'auto' | 'instant' | 'ollama' | 'byok';
  provider: string;
  apiKey: string;
  model: string;
}

export function AuthProfileModal({
  open,
  initialMode,
  user,
  memory,
  llmConfig,
  onSaveLlmConfig,
  onClose,
  onAuthSuccess,
}: {
  open: boolean;
  initialMode: 'profile' | 'auth' | 'engine';
  user: UserProfile | null;
  memory: UserPreferenceMemory | null;
  llmConfig: LlmClientConfig;
  onSaveLlmConfig: (cfg: LlmClientConfig) => void;
  onClose: () => void;
  onAuthSuccess: () => void;
}) {
  const [tab, setTab] = useState<'profile' | 'auth' | 'engine'>(initialMode);
  const [authSubMode, setAuthSubMode] = useState<'login' | 'signup'>('login');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [mcpToken, setMcpToken] = useState('');
  const [copiedToken, setCopiedToken] = useState(false);

  // Auth form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState(user?.city || 'Bengaluru');
  const [address, setAddress] = useState(user?.address || '');
  const [diet, setDiet] = useState<Diet>(user?.diet || 'veg');
  const [allergens, setAllergens] = useState<string[]>(user?.allergens || []);
  const [budget, setBudget] = useState<number>(user?.budget || 500);

  // LLM config local form
  const [engineMode, setEngineMode] = useState<'auto' | 'instant' | 'ollama' | 'byok'>(
    llmConfig.mode || 'auto'
  );
  const [prov, setProv] = useState(llmConfig.provider || 'gemini');
  const [apiKey, setApiKey] = useState(llmConfig.apiKey || '');
  const [model, setModel] = useState(llmConfig.model || '');

  useEffect(() => {
    if (open) {
      setTab(user ? initialMode : initialMode === 'engine' ? 'engine' : 'auth');
      setErr('');
      if (user) {
        setName(user.name);
        setCity(user.city);
        setAddress(user.address);
        setDiet(user.diet);
        setAllergens(user.allergens);
        setBudget(user.budget);
      }
      setEngineMode(llmConfig.mode || 'auto');
      setProv(llmConfig.provider || 'gemini');
      setApiKey(llmConfig.apiKey || '');
      setModel(llmConfig.model || '');
    }
  }, [open, initialMode, user, llmConfig]);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  async function handleDemoLogin() {
    setBusy(true);
    setErr('');
    try {
      const res = await fetch('/api/auth/demo', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Demo login failed');
      onAuthSuccess();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const endpoint = authSubMode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const payload =
        authSubMode === 'login'
          ? { email, password }
          : { email, password, name, city, address, diet, allergens, budget };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Authentication failed');
      onAuthSuccess();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Auth error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, city, address, diet, allergens, budget }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Update failed');
      onAuthSuccess();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Update error');
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    onAuthSuccess();
    onClose();
  }

  async function handleGeneratePersonalToken() {
    const res = await fetch('/api/profile', { method: 'POST' });
    const data = await res.json();
    if (data.token) {
      setMcpToken(data.token);
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            className="w-full max-w-xl rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-gradient-to-r from-orange-50/70 to-indigo-50/50">
              <div className="flex items-center gap-2">
                {user && (
                  <button
                    onClick={() => setTab('profile')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                      tab === 'profile'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Food Preferences
                  </button>
                )}
                <button
                  onClick={() => setTab('auth')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    tab === 'auth'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {user ? 'Switch Account' : 'Sign In / Sign Up'}
                </button>
                <button
                  onClick={() => setTab('engine')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    tab === 'engine'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  AI Mode
                </button>
              </div>
              <button
                onClick={onClose}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {err && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
                  {err}
                </div>
              )}

              {tab === 'profile' && user && (
                <form onSubmit={handleSaveProfile} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        Name
                      </label>
                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        City
                      </label>
                      <select
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-400"
                      >
                        {CITY_OPTIONS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                      <MapPin className="inline w-3 h-3 mr-1 text-[#FF5A1F]" />
                      Delivery Address
                    </label>
                    <input
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="e.g. 100 Feet Road, Indiranagar, Bengaluru"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-orange-400"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">
                      Dietary Preference
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {DIET_OPTIONS.map((d) => (
                        <button
                          key={d.value}
                          type="button"
                          onClick={() => setDiet(d.value)}
                          className={`p-2 rounded-xl border text-left transition cursor-pointer ${
                            diet === d.value
                              ? 'border-emerald-500 bg-emerald-50 text-emerald-900 shadow-sm'
                              : 'border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="text-xs font-bold">{d.label}</div>
                          <div className="text-[10px] text-slate-500">{d.desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">
                      <ShieldAlert className="inline w-3 h-3 mr-1 text-rose-600" />
                      Allergies &amp; Ingredients to Avoid
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {ALLERGEN_OPTIONS.map((a) => {
                        const active = allergens.includes(a);
                        return (
                          <button
                            key={a}
                            type="button"
                            onClick={() => toggleAllergen(a)}
                            className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition cursor-pointer ${
                              active
                                ? 'bg-rose-600 text-white border-rose-600'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {active ? `✕ ${a}` : a}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] font-bold uppercase text-slate-500 mb-1">
                      <span>Default Budget</span>
                      <span className="font-mono text-slate-900">₹{budget}</span>
                    </div>
                    <input
                      type="range"
                      min={150}
                      max={3000}
                      step={50}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="w-full accent-[#FF5A1F]"
                    />
                  </div>

                  {memory && memory.total_orders > 0 && (
                    <div className="p-3 rounded-2xl bg-indigo-50/70 border border-indigo-200/80 text-xs">
                      <div className="font-bold text-indigo-900 flex items-center gap-1.5 mb-1">
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                        Your Regular Favorites ({memory.total_orders} Past Orders)
                      </div>
                      <div className="text-indigo-800/80">
                        Usual:{' '}
                        {memory.usual_dishes.map((d) => `${d.dish_name} (${d.restaurant_name})`).join(', ') ||
                          'None yet'}
                      </div>
                    </div>
                  )}

                  {/* Personal MCP Token */}
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-[#FF5A1F]" />
                        External Assistant Key (Optional)
                      </span>
                      <button
                        type="button"
                        onClick={handleGeneratePersonalToken}
                        className="text-xs font-semibold text-[#FF5A1F] hover:underline cursor-pointer"
                      >
                        Create Key
                      </button>
                    </div>
                    {mcpToken && (
                      <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
                        <code className="text-[11px] font-mono text-slate-700 truncate flex-1">
                          {mcpToken}
                        </code>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(mcpToken);
                            setCopiedToken(true);
                            setTimeout(() => setCopiedToken(false), 1800);
                          }}
                          className="text-slate-500 hover:text-slate-900 cursor-pointer"
                        >
                          {copiedToken ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#FF5A1F] to-[#FF7828] text-white text-xs font-bold shadow-md shadow-orange-500/20 hover:brightness-105 cursor-pointer disabled:opacity-50"
                    >
                      {busy ? 'Saving...' : 'Save Food Preferences'}
                    </button>
                  </div>
                </form>
              )}

              {tab === 'auth' && (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-2xl bg-gradient-to-r from-orange-50 to-amber-50 border border-orange-200 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        Instant Demo Account (Aarav · Bengaluru)
                      </div>
                      <div className="text-[11px] text-slate-600">
                        Veg · No Peanut · ₹500 budget · Includes past order memory
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleDemoLogin}
                      disabled={busy}
                      className="shrink-0 px-3.5 py-2 rounded-xl bg-[#FF5A1F] text-white text-xs font-bold shadow-sm hover:brightness-105 cursor-pointer"
                    >
                      Try Demo
                    </button>
                  </div>

                  <div className="flex gap-2 border-b border-slate-100 pb-2">
                    <button
                      type="button"
                      onClick={() => setAuthSubMode('login')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                        authSubMode === 'login' ? 'bg-slate-900 text-white' : 'text-slate-500'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthSubMode('signup')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer inline-flex items-center gap-1 ${
                        authSubMode === 'signup' ? 'bg-slate-900 text-white' : 'text-slate-500'
                      }`}
                    >
                      <UserPlus className="w-3 h-3" />
                      Create Account
                    </button>
                  </div>

                  <form onSubmit={handleAuthSubmit} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                          Email
                        </label>
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                          Password
                        </label>
                        <input
                          type="password"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Min 6 chars"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                        />
                      </div>
                    </div>

                    {authSubMode === 'signup' && (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                              Name
                            </label>
                            <input
                              value={name}
                              onChange={(e) => setName(e.target.value)}
                              placeholder="Priya Nair"
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                              City
                            </label>
                            <select
                              value={city}
                              onChange={(e) => setCity(e.target.value)}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
                            >
                              {CITY_OPTIONS.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                              Diet
                            </label>
                            <select
                              value={diet}
                              onChange={(e) => setDiet(e.target.value as Diet)}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
                            >
                              {DIET_OPTIONS.map((d) => (
                                <option key={d.value} value={d.value}>
                                  {d.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                              Budget (₹)
                            </label>
                            <input
                              type="number"
                              value={budget}
                              onChange={(e) => setBudget(Number(e.target.value))}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                            Allergens
                          </label>
                          <div className="flex flex-wrap gap-1.5">
                            {ALLERGEN_OPTIONS.map((a) => (
                              <button
                                key={a}
                                type="button"
                                onClick={() => toggleAllergen(a)}
                                className={`px-2 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                                  allergens.includes(a)
                                    ? 'bg-rose-600 text-white border-rose-600'
                                    : 'bg-slate-50 text-slate-700 border-slate-200'
                                }`}
                              >
                                {a}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                    >
                      {busy
                        ? 'Authenticating...'
                        : authSubMode === 'login'
                          ? 'Sign In'
                          : 'Create Account & Start Ordering'}
                    </button>
                  </form>
                </div>
              )}

              {tab === 'engine' && (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-900">
                    Choose how Genie assists you: <strong>Genie Fast</strong> responds in &lt;0.5s with full allergy &amp; diet checks (or uses cloud AI automatically if configured). Switch to <strong>Private Local AI</strong> or your own <strong>Custom Cloud Key</strong> anytime.
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {[
                      { id: 'auto', title: 'Genie Fast', sub: 'Instant ordering & cloud AI' },
                      { id: 'ollama', title: 'Private Local AI', sub: 'Runs Ollama qwen2.5:3b locally' },
                      { id: 'byok', title: 'Custom API Key', sub: 'Gemini / Groq / OpenAI' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setEngineMode(opt.id as LlmClientConfig['mode'])}
                        className={`p-2.5 rounded-2xl border text-left transition cursor-pointer ${
                          engineMode === opt.id
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-950 shadow-xs'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-extrabold">{opt.title}</div>
                        <div className="text-[10px] text-slate-500 mt-0.5">{opt.sub}</div>
                      </button>
                    ))}
                  </div>

                  {engineMode === 'byok' && (
                    <div className="space-y-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                          Provider
                        </label>
                        <select
                          value={prov}
                          onChange={(e) => setProv(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
                        >
                          <option value="gemini">Google Gemini (gemini-2.5-flash)</option>
                          <option value="groq">Groq (llama-3.3-70b-versatile)</option>
                          <option value="openrouter">OpenRouter</option>
                          <option value="openai">OpenAI (gpt-4o-mini)</option>
                          <option value="gateway">Vercel AI Gateway</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                          API Key (stored in browser session only)
                        </label>
                        <input
                          type="password"
                          value={apiKey}
                          onChange={(e) => setApiKey(e.target.value)}
                          placeholder="Paste API key..."
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                          Model Override (optional)
                        </label>
                        <input
                          value={model}
                          onChange={(e) => setModel(e.target.value)}
                          placeholder="Leave blank for provider default"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                        />
                      </div>
                    </div>
                  )}

                  {engineMode === 'ollama' && (
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        Ollama Model Name
                      </label>
                      <input
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        placeholder="qwen2.5:3b"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono"
                      />
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSaveLlmConfig({ mode: 'auto', provider: 'gemini', apiKey: '', model: '' });
                        setEngineMode('auto');
                        setApiKey('');
                        setModel('');
                        onClose();
                      }}
                      className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                    >
                      Reset to Auto
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSaveLlmConfig({
                          mode: engineMode,
                          provider: prov,
                          apiKey: engineMode === 'byok' ? apiKey : '',
                          model,
                        });
                        onClose();
                      }}
                      className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 cursor-pointer"
                    >
                      Apply Engine Config
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

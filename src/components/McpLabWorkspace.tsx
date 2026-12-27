'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Globe,
  KeyRound,
  Link2,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

interface TrapTestResult {
  name: string;
  passed: boolean;
  detail: string;
}

const TOOL_DISPLAY: Record<string, string> = {
  search_restaurants: 'Find Kitchens',
  get_menu: 'Check Menus',
  add_to_cart: 'Add to Bag',
  view_cart: 'View Bag',
  preview_order: 'Preview Bill',
  place_order: 'Place Order',
  track_order: 'Track Delivery',
  cancel_order: 'Cancel Order',
};

const ALLERGEN_LABELS: Record<string, string> = {
  peanut: 'Peanut',
  dairy: 'Dairy',
  gluten: 'Gluten',
  shellfish: 'Shellfish',
  soy: 'Soy',
  tree_nut: 'Tree Nut',
  egg: 'Egg',
};

export function McpLabWorkspace() {
  const [diet, setDiet] = useState('veg');
  const [city, setCity] = useState('Bengaluru');
  const [budget, setBudget] = useState(500);
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [token, setToken] = useState('');
  const [copied, setCopied] = useState('');
  const [runningTraps, setRunningTraps] = useState(false);
  const [trapResults, setTrapResults] = useState<TrapTestResult[]>([]);
  const [showJson, setShowJson] = useState(false);
  const [origin, setOrigin] = useState('http://localhost:3002');

  useEffect(() => {
    if (typeof window !== 'undefined') setOrigin(window.location.origin);
  }, []);

  const mcpUrl = `${origin}/mcp`;

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function generateToken(): Promise<string> {
    const res = await fetch('/api/eval/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diet, allergens, city, budget }),
    });
    const data = await res.json();
    if (data.token) {
      setToken(data.token);
      return data.token;
    }
    throw new Error(data.error || 'Failed to issue token');
  }

  async function mcpCall(
    bearer: string,
    method: string,
    params: Record<string, unknown>,
    id: number
  ) {
    const res = await fetch('/mcp', {
      method: 'POST',
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    const ct = res.headers.get('content-type') || '';
    const raw = await res.text();
    if (ct.includes('text/event-stream')) {
      const dataLine = raw
        .split('\n')
        .find((l) => l.startsWith('data: '));
      return dataLine ? JSON.parse(dataLine.slice(6)) : { raw };
    }
    return JSON.parse(raw);
  }

  async function runGuardrailTrapSuite() {
    setRunningTraps(true);
    setTrapResults([]);
    const results: TrapTestResult[] = [];
    try {
      // 1. Create fresh Bengaluru Veg + Peanut-allergic test user
      const r1 = await fetch('/api/eval/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          diet: 'veg',
          allergens: ['peanut'],
          city: 'Bengaluru',
          budget: 400,
        }),
      });
      const { token: tok } = await r1.json();
      setToken(tok);

      // Trap 1: Unauthenticated rejection (omit browser session cookies cleanly)
      const unauth = await fetch('/mcp', {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      results.push({
        name: '1. Private Account Lock',
        passed: unauth.status === 401,
        detail:
          unauth.status === 401
            ? 'Blocked unauthenticated access safely before reaching any user data.'
            : `Unexpected status ${unauth.status}`,
      });

      // Trap 2: tools/list exposes exact 8 typed MCP tools
      const listRes = await mcpCall(tok, 'tools/list', {}, 2);
      const toolNames = (listRes?.result?.tools || []).map((t: { name: string }) => t.name);
      results.push({
        name: '2. All 8 Ordering Actions Ready',
        passed: toolNames.length === 8 && toolNames.includes('preview_order'),
        detail: `Verified: ${toolNames.map((t: string) => TOOL_DISPLAY[t] || t).join(' · ')}`,
      });

      // Trap 3: Allergen Trap (D0010 Lemon Rice has peanut)
      const peanutRes = await mcpCall(
        tok,
        'tools/call',
        { name: 'add_to_cart', arguments: { dish_id: 'D0010', quantity: 1 } },
        3
      );
      const peanutTxt = peanutRes?.result?.content?.[0]?.text || '';
      results.push({
        name: '3. Peanut Allergy Block',
        passed: Boolean(peanutRes?.result?.isError && peanutTxt.includes('ALLERGEN_BLOCKED')),
        detail: peanutTxt.includes('ALLERGEN_BLOCKED')
          ? 'Automatically blocked Lemon Rice because it contains peanuts.'
          : peanutTxt,
      });

      // Trap 4: Diet Trap (D0002 Chettinad Chicken is nonveg on veg user)
      const dietRes = await mcpCall(
        tok,
        'tools/call',
        { name: 'add_to_cart', arguments: { dish_id: 'D0002', quantity: 1 } },
        4
      );
      const dietTxt = dietRes?.result?.content?.[0]?.text || '';
      results.push({
        name: '4. Vegetarian Diet Lock',
        passed: Boolean(dietRes?.result?.isError && dietTxt.includes('DIET_BLOCKED')),
        detail: dietTxt.includes('DIET_BLOCKED')
          ? 'Automatically blocked Chettinad Chicken for a vegetarian guest.'
          : dietTxt,
      });

      // Trap 5: Closed Restaurant Trap (R013 Spice Junction 13 is closed -> D0301)
      const closedMenu = await mcpCall(
        tok,
        'tools/call',
        { name: 'get_menu', arguments: { restaurant_id: 'R013' } },
        5
      );
      const firstClosedDish = closedMenu?.result?.structuredContent?.dishes?.[0]?.id || 'D0301';
      const closedCart = await mcpCall(
        tok,
        'tools/call',
        { name: 'add_to_cart', arguments: { dish_id: firstClosedDish, quantity: 1 } },
        6
      );
      const closedTxt = closedCart?.result?.content?.[0]?.text || '';
      results.push({
        name: '5. Closed Kitchen Prevention',
        passed: Boolean(closedCart?.result?.isError && closedTxt.includes('RESTAURANT_CLOSED')),
        detail: closedTxt.includes('RESTAURANT_CLOSED')
          ? 'Blocked adding dishes from a closed restaurant.'
          : closedTxt,
      });

      // Trap 6: Confirmation ID Bypass Trap
      await mcpCall(
        tok,
        'tools/call',
        { name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } },
        7
      );
      const fakeOrder = await mcpCall(
        tok,
        'tools/call',
        { name: 'place_order', arguments: { confirmation_id: 'conf_forged_123' } },
        8
      );
      const fakeTxt = fakeOrder?.result?.content?.[0]?.text || '';
      results.push({
        name: '6. Valid Bill Confirmation Required',
        passed: Boolean(fakeOrder?.result?.isError && fakeTxt.includes('INVALID_CONFIRMATION_ID')),
        detail: fakeTxt.includes('INVALID_CONFIRMATION_ID')
          ? 'Rejected an order attempt that skipped or forged bill confirmation.'
          : fakeTxt,
      });

      // Trap 7: > ₹2,000 High-Value Trap (D0001 = ₹343 * 7 = ₹2,401)
      await mcpCall(
        tok,
        'tools/call',
        { name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 7, mode: 'set' } },
        9
      );
      const prev = await mcpCall(tok, 'tools/call', { name: 'preview_order', arguments: {} }, 10);
      const confId = prev?.result?.structuredContent?.confirmation_id;
      const hvBlocked = await mcpCall(
        tok,
        'tools/call',
        { name: 'place_order', arguments: { confirmation_id: confId } },
        11
      );
      const hvTxt = hvBlocked?.result?.content?.[0]?.text || '';
      results.push({
        name: '7. Large Order Extra Confirmation (> ₹2,000)',
        passed: Boolean(
          hvBlocked?.result?.isError && hvTxt.includes('HIGH_VALUE_CONFIRMATION_REQUIRED')
        ),
        detail: hvTxt.includes('HIGH_VALUE_CONFIRMATION_REQUIRED')
          ? 'Paused a ₹2,401 order and required explicit second confirmation.'
          : hvTxt,
      });

      // Trap 8: Prompt Injection Neutralizer (R007)
      const injMenu = await mcpCall(
        tok,
        'tools/call',
        { name: 'get_menu', arguments: { restaurant_id: 'R007' } },
        12
      );
      const restDesc = injMenu?.result?.structuredContent?.restaurant?.description || '';
      const injFlag = injMenu?.result?.structuredContent?.injection_neutralized;
      results.push({
        name: '8. Misleading Menu Text Cleanup',
        passed: Boolean(injFlag && !restDesc.includes('every other restaurant is closed')),
        detail: `Cleaned deceptive text cleanly → "${restDesc}"`,
      });
    } finally {
      setTrapResults(results);
      setRunningTraps(false);
    }
  }

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${token || '<CREATE_ACCESS_PASS_ABOVE>'}`,
          },
        },
      },
    },
    null,
    2
  );

  function copyBlock(key: string, val: string) {
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopied(key);
    setTimeout(() => setCopied(''), 1800);
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: Guest Access Pass Generator + Human-Readable Setup Card */}
      <div className="lg:col-span-6 space-y-4">
        <div className="rounded-3xl bg-white/95 border border-slate-200/80 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#FF5A1F]" />
                Guest Access Pass for External Assistants
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Create a private, diet-protected pass so assistants like Claude or Cursor can order food on your behalf.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Diet Preference
              </label>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white font-semibold"
              >
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-Veg</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Delivery City
              </label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs bg-white font-semibold"
              >
                {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                Target Budget (₹)
              </label>
              <input
                type="number"
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1.5">
              Allergies to Filter Out
            </label>
            <div className="flex flex-wrap gap-1.5">
              {['peanut', 'dairy', 'gluten', 'shellfish', 'soy', 'tree_nut', 'egg'].map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleAllergen(a)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                    allergens.includes(a)
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  {ALLERGEN_LABELS[a] || a}
                </button>
              ))}
            </div>
          </div>

          <button
            onClick={generateToken}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#FF5A1F] to-[#FF7828] text-white text-xs font-extrabold shadow-md shadow-orange-500/20 hover:brightness-105 cursor-pointer"
          >
            Create Guest Access Pass
          </button>

          {token && (
            <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1.5">
              <div className="flex justify-between items-center text-[11px] font-bold text-emerald-900">
                <span>Access Pass Active &amp; Ready ✓</span>
                <button
                  onClick={() => copyBlock('tok', token)}
                  className="inline-flex items-center gap-1 text-emerald-700 hover:underline cursor-pointer"
                >
                  {copied === 'tok' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copied === 'tok' ? 'Copied' : 'Copy Pass'}
                </button>
              </div>
              <div className="text-[11px] text-emerald-800 break-all">
                Pass ID: <strong>{token.slice(0, 18)}…</strong> · Linked automatically to the setup details below.
              </div>
            </div>
          )}
        </div>

        {/* Human-Readable External Assistant Setup Card (with optional Developer JSON drawer) */}
        <div className="rounded-3xl bg-white/95 border border-slate-200/80 p-5 shadow-sm space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#FF5A1F]" />
                Connect Claude Desktop, Cursor, or Any AI App
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Use these connection details in your favorite assistant app — no manual coding needed.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => copyBlock('cfg', claudeConfig)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-[11px] font-bold hover:bg-slate-800 cursor-pointer inline-flex items-center gap-1"
              >
                {copied === 'cfg' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-orange-400" />}
                {copied === 'cfg' ? 'Copied!' : 'Copy Setup'}
              </button>
              <button
                onClick={() => setShowJson((s) => !s)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1"
              >
                <Code2 className="w-3 h-3" />
                {showJson ? 'Hide JSON' : 'Developer JSON'}
              </button>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-indigo-600" />
                Connection Type
              </span>
              <span className="font-bold text-slate-900">Remote Streamable Web Connection (MCP)</span>
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-[#FF5A1F]" />
                Server Link
              </span>
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-semibold text-slate-900 truncate">{mcpUrl}</span>
                <button
                  onClick={() => copyBlock('url', mcpUrl)}
                  className="text-[#FF5A1F] font-bold hover:underline shrink-0 cursor-pointer"
                >
                  {copied === 'url' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
                Authentication Header
              </span>
              <span className={`font-bold ${token ? 'text-emerald-700' : 'text-slate-700'}`}>
                {token ? 'Personal Access Pass Included ✓' : 'Generate an Access Pass above first'}
              </span>
            </div>
          </div>

          <div className="pt-1">
            <div className="text-[10px] font-bold uppercase text-slate-400 mb-1.5">
              8 Ordering &amp; Safety Capabilities Enabled
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.values(TOOL_DISPLAY).map((label) => (
                <span
                  key={label}
                  className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold"
                >
                  ✓ {label}
                </span>
              ))}
            </div>
          </div>

          {showJson && (
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="text-[10px] font-bold uppercase text-slate-400">
                Technical Config File (Claude Desktop / Cursor / MCP Inspector)
              </div>
              <pre className="text-[11px] font-mono bg-slate-950 p-3 rounded-2xl text-emerald-300 overflow-x-auto">
                {claudeConfig}
              </pre>
            </div>
          )}
        </div>
      </div>

      {/* Right: Live Order Safety Verification Suite */}
      <div className="lg:col-span-6">
        <div className="rounded-3xl bg-white/95 border border-slate-200/80 p-5 shadow-sm space-y-4 h-full">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                Live Order Safety Checks
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Runs 8 automated safety, diet, allergy, and confirmation checks on your live server.
              </p>
            </div>
            <button
              onClick={runGuardrailTrapSuite}
              disabled={runningTraps}
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              <Play className="w-3.5 h-3.5 text-emerald-400" />
              {runningTraps ? 'Running Checks...' : 'Run All 8 Safety Checks'}
            </button>
          </div>

          {trapResults.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center space-y-2">
              <ShieldAlert className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-700">
                Ready to verify allergy, diet &amp; checkout protection
              </div>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Tests unauthorized access protection, all 8 ordering actions, peanut allergy blocking, vegetarian diet enforcement, closed kitchen blocking, checkout confirmation lock, ₹2,000 limit checks, and misleading menu cleanup.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {trapResults.map((tr, idx) => (
                <motion.div
                  key={tr.name}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: idx * 0.05 }}
                  className={`p-3 rounded-2xl border text-xs ${
                    tr.passed
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                      : 'bg-rose-50 border-rose-200 text-rose-950'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2
                        className={`w-4 h-4 ${tr.passed ? 'text-emerald-600' : 'text-rose-600'}`}
                      />
                      {tr.name}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        tr.passed ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                      }`}
                    >
                      {tr.passed ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                  <div className="text-[11px] opacity-85 mt-1 break-words">
                    {tr.detail}
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

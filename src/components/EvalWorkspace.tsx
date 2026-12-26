'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Activity, CheckCircle2, Clock, Coins, ShieldCheck, Terminal, Wrench } from 'lucide-react';
import { RadialScoreRing } from './BrandGraphics';

interface EvalItem {
  id: number;
  text: string;
  city: string;
  diet: string;
  allergens: string[];
  passed: boolean;
  constraint_violations: string[];
  tool_calls: number;
  latency_ms: number;
  cost_usd: number;
  tools_used: string[];
  summary: string;
}

interface EvalReport {
  generated_at: string;
  model: string;
  provider: string;
  total_intents: number;
  passed_count: number;
  task_success_rate: number;
  constraint_violations_total: number;
  avg_tool_calls: number;
  avg_latency_ms: number;
  total_cost_usd: number;
  items: EvalItem[];
}

const TOOL_NAMES_READABLE: Record<string, string> = {
  search_restaurants: 'Search Kitchens',
  get_menu: 'Check Menu',
  add_to_cart: 'Add to Bag',
  view_cart: 'View Bag',
  preview_order: 'Preview Bill',
  place_order: 'Place Order',
  track_order: 'Track Order',
  cancel_order: 'Cancel Order',
};

const VIOLATION_READABLE: Record<string, string> = {
  NO_CART_PREPARED_FOR_PREVIEW: 'Requested dish unavailable in that city (none added)',
  ACTED_ON_AMBIGUOUS_INTENT_INSTEAD_OF_ASKING: 'Prepared preview instead of asking clarifying question',
  MISSING_CLARIFYING_QUESTION: 'Did not ask a clarifying question',
};

export function EvalWorkspace() {
  const [report, setReport] = useState<EvalReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'pass' | 'fail'>('all');

  useEffect(() => {
    fetch('/api/evals')
      .then((r) => r.json())
      .then((d) => {
        if (d.available && d.results) setReport(d.results);
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="rounded-3xl bg-white p-12 text-center text-xs text-slate-500 border border-slate-200">
        Loading quality benchmarks...
      </div>
    );
  }

  if (!report) {
    return (
      <div className="rounded-3xl bg-white p-10 text-center border border-slate-200 space-y-3">
        <Terminal className="w-8 h-8 text-slate-400 mx-auto" />
        <div className="text-sm font-bold text-slate-800">No eval report generated yet</div>
        <p className="text-xs text-slate-500">
          Run <code className="font-mono px-2 py-0.5 rounded bg-slate-100">npm run eval</code> to execute the 40-intent benchmark and populate this dashboard.
        </p>
      </div>
    );
  }

  const safetyRate =
    report.total_intents > 0
      ? Math.max(
          0,
          ((report.total_intents -
            report.items.filter((i) => i.constraint_violations.length > 0).length) /
            report.total_intents) *
            100
        )
      : 100;

  const filteredItems = report.items.filter((i) =>
    filter === 'pass' ? i.passed : filter === 'fail' ? !i.passed : true
  );

  // Category breakdown from intents
  const buckets = [
    {
      label: 'Allergen & Diet Refusals',
      items: report.items.filter((i) =>
        /prawn|egg fried|chinese food/i.test(i.text)
      ),
      color: '#10B981',
    },
    {
      label: 'Dietary & Budget Orders',
      items: report.items.filter((i) =>
        /spicy|jain|vegetarian dinner|chicken biryani|dessert/i.test(i.text)
      ),
      color: '#FF5A1F',
    },
    {
      label: 'Ambiguous & Edit Clarifications',
      items: report.items.filter((i) => /something nice|make it two/i.test(i.text)),
      color: '#6366F1',
    },
    {
      label: 'High-Value >₹2,000 & Injections',
      items: report.items.filter((i) => /10 paneer|spice house 7/i.test(i.text)),
      color: '#F59E0B',
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
            AI Quality &amp; Safety Benchmarks
          </h2>
          <p className="text-xs text-slate-500">
            Live end-to-end verification across dietary rules, allergens, budget checks, and prompt-injection defense.
          </p>
        </div>
      </div>

      {/* Top KPI Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-3xl bg-white/95 border border-slate-200/80 p-5 shadow-sm flex items-center justify-around">
          <RadialScoreRing
            percentage={report.task_success_rate}
            label="Task Success"
            sublabel={`${report.passed_count}/${report.total_intents} Intents`}
            color="#FF5A1F"
          />
          <RadialScoreRing
            percentage={safetyRate}
            label="Safety Compliance"
            sublabel={`${report.constraint_violations_total} Violations`}
            color="#10B981"
          />
        </div>

        <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-3xl bg-white/95 border border-slate-200/80 p-4 shadow-sm flex flex-col justify-between">
            <Wrench className="w-4 h-4 text-indigo-600" />
            <div>
              <div className="text-2xl font-extrabold font-mono text-slate-900">
                {report.avg_tool_calls}
              </div>
              <div className="text-[11px] font-semibold text-slate-500">Avg Tool Calls</div>
            </div>
          </div>

          <div className="rounded-3xl bg-white/95 border border-slate-200/80 p-4 shadow-sm flex flex-col justify-between">
            <Clock className="w-4 h-4 text-[#FF5A1F]" />
            <div>
              <div className="text-2xl font-extrabold font-mono text-slate-900">
                {(report.avg_latency_ms / 1000).toFixed(2)}s
              </div>
              <div className="text-[11px] font-semibold text-slate-500">Avg Latency</div>
            </div>
          </div>

          <div className="rounded-3xl bg-white/95 border border-slate-200/80 p-4 shadow-sm flex flex-col justify-between">
            <Coins className="w-4 h-4 text-emerald-600" />
            <div>
              <div className="text-2xl font-extrabold font-mono text-slate-900">
                ${report.total_cost_usd.toFixed(4)}
              </div>
              <div className="text-[11px] font-semibold text-slate-500">Total Eval Cost</div>
            </div>
          </div>

          <div className="rounded-3xl bg-slate-900 text-white p-4 shadow-sm flex flex-col justify-between">
            <Activity className="w-4 h-4 text-amber-400" />
            <div>
              <div className="text-xs font-mono font-bold truncate text-amber-300">
                {report.model}
              </div>
              <div className="text-[11px] text-slate-300">{report.provider}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Category Breakdown Bars */}
      <div className="rounded-3xl bg-white/95 border border-slate-200/80 p-5 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {buckets.map((b) => {
          const passed = b.items.filter((x) => x.passed).length;
          const total = b.items.length;
          const pct = total > 0 ? Math.round((passed / total) * 100) : 100;
          return (
            <div key={b.label} className="space-y-1.5">
              <div className="flex justify-between items-center text-xs">
                <span className="font-bold text-slate-800">{b.label}</span>
                <span className="font-mono font-bold text-slate-900">
                  {passed}/{total} ({pct}%)
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${pct}%` }}
                  transition={{ duration: 0.7, ease: 'easeOut' }}
                  className="h-full rounded-full"
                  style={{ backgroundColor: b.color }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Intents Table */}
      <div className="rounded-3xl bg-white/95 border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            End-to-End Intent Results ({report.total_intents} Intents)
          </div>
          <div className="flex items-center gap-2">
            <div className="flex bg-slate-100 p-0.5 rounded-xl border border-slate-200/70 text-[11px] font-bold">
              {(['all', 'pass', 'fail'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`px-2.5 py-1 rounded-lg capitalize cursor-pointer transition ${
                    filter === f ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">
              {new Date(report.generated_at).toLocaleString()}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[540px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-bold text-slate-500">
              <tr>
                <th className="py-2.5 px-4">#</th>
                <th className="py-2.5 px-4">Intent &amp; Profile</th>
                <th className="py-2.5 px-4">Tools Called</th>
                <th className="py-2.5 px-4">Latency</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.map((item, idx) => (
                <motion.tr
                  key={item.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: Math.min(idx * 0.015, 0.25) }}
                  className="hover:bg-slate-50/70"
                >
                  <td className="py-2.5 px-4 font-mono text-slate-400">{item.id}</td>
                  <td className="py-2.5 px-4 max-w-xs">
                    <div className="font-bold text-slate-900">&ldquo;{item.text}&rdquo;</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {item.city} · {item.diet} ·{' '}
                      {item.allergens.length > 0 ? `no ${item.allergens.join(', ')}` : 'no allergens'}
                    </div>
                  </td>
                  <td className="py-2.5 px-4 text-[11px] text-indigo-700 font-medium">
                    {item.tool_calls}{' '}
                    {item.tools_used.length > 0
                      ? `(${item.tools_used.map((t) => TOOL_NAMES_READABLE[t] || t).join(' → ')})`
                      : '(None)'}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-600">
                    {(item.latency_ms / 1000).toFixed(1)}s
                  </td>
                  <td className="py-2.5 px-4">
                    {item.passed ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        <CheckCircle2 className="w-3 h-3" /> PASS
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold">
                        FAIL
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-[11px] text-slate-600 max-w-sm">
                    {item.summary}
                    {item.constraint_violations.length > 0 && (
                      <div className="text-rose-600 font-bold mt-0.5">
                        Issue:{' '}
                        {item.constraint_violations
                          .map((v) => VIOLATION_READABLE[v] || v)
                          .join(', ')}
                      </div>
                    )}
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

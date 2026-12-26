'use client';

import { motion } from 'framer-motion';
import { OrderStatus, VegType } from '@/lib/types';

export function GenieLampAvatar({
  thinking = false,
  size = 44,
}: {
  thinking?: boolean;
  size?: number;
}) {
  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      {thinking && (
        <motion.div
          className="absolute inset-0 rounded-2xl border-2 border-dashed border-orange-400/70"
          animate={{ rotate: 360 }}
          transition={{ duration: 4, repeat: Infinity, ease: 'linear' }}
        />
      )}
      <motion.div
        animate={thinking ? { scale: [1, 1.07, 1] } : { y: [0, -2, 0] }}
        transition={{ duration: thinking ? 1.1 : 3.2, repeat: Infinity, ease: 'easeInOut' }}
        className="relative flex items-center justify-center rounded-2xl bg-gradient-to-br from-[#FF5A1F] via-[#FF7828] to-[#FF9F1C] shadow-lg shadow-orange-500/25 w-full h-full"
      >
        <svg viewBox="0 0 40 40" className="w-[72%] h-[72%]" fill="none">
          {/* Magic Steam Swirl */}
          <motion.path
            d="M20 7C22 10 17.5 11.5 20 15"
            stroke="#FFF7ED"
            strokeWidth="2.2"
            strokeLinecap="round"
            animate={{ opacity: [0.5, 1, 0.5], pathLength: [0.7, 1, 0.7] }}
            transition={{ duration: 2, repeat: Infinity }}
          />
          {/* Genie Cloche / Lamp Dome */}
          <path
            d="M11 26C11 20.5 15 16.5 20 16.5C25 16.5 29 20.5 29 26H11Z"
            fill="#FFFFFF"
            fillOpacity="0.95"
          />
          {/* Base Rim */}
          <rect x="8.5" y="27.5" width="23" height="3.2" rx="1.6" fill="#FFF7ED" />
          {/* Sparkle Stars */}
          <motion.circle
            cx="11.5"
            cy="12"
            r="1.4"
            fill="#FEF08A"
            animate={{ scale: [0.8, 1.4, 0.8], opacity: [0.6, 1, 0.6] }}
            transition={{ duration: 1.8, repeat: Infinity }}
          />
          <motion.circle
            cx="29"
            cy="13.5"
            r="1.1"
            fill="#FEF08A"
            animate={{ scale: [1.3, 0.8, 1.3], opacity: [1, 0.5, 1] }}
            transition={{ duration: 2.1, repeat: Infinity }}
          />
        </svg>
      </motion.div>
    </div>
  );
}

export function DietBadgeIcon({
  vegType,
  jainFriendly = false,
}: {
  vegType: VegType;
  jainFriendly?: boolean;
}) {
  const color =
    vegType === 'veg'
      ? { border: 'border-emerald-600', fill: 'bg-emerald-600', label: 'Veg' }
      : vegType === 'egg'
        ? { border: 'border-amber-500', fill: 'bg-amber-500', label: 'Egg' }
        : { border: 'border-rose-600', fill: 'bg-rose-600', label: 'Non-Veg' };

  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        title={color.label}
        className={`inline-flex items-center justify-center w-4 h-4 rounded-[4px] border-[1.5px] ${color.border} bg-white shrink-0`}
      >
        {vegType === 'nonveg' ? (
          <span
            className="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-b-[7px] border-b-rose-600"
          />
        ) : (
          <span className={`w-2 h-2 rounded-full ${color.fill}`} />
        )}
      </span>
      {jainFriendly && (
        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-lime-100 text-lime-800 border border-lime-300">
          JAIN
        </span>
      )}
    </span>
  );
}

export function SpiceFlameMeter({ level }: { level: number }) {
  return (
    <span
      className="inline-flex items-center gap-0.5"
      title={`Spice Level ${level}/5`}
      aria-label={`Spice Level ${level} out of 5`}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <svg
          key={n}
          viewBox="0 0 12 14"
          className={`w-3 h-3.5 ${
            n <= level
              ? level >= 4
                ? 'text-rose-500'
                : level >= 2
                  ? 'text-orange-500'
                  : 'text-amber-400'
              : 'text-slate-200'
          }`}
          fill="currentColor"
        >
          <path d="M6.4 0.8C6.7 3.1 9.8 4.4 9.8 8.1C9.8 10.9 7.9 13 5.8 13C3.5 13 2 11.2 2 8.7C2 6.8 3.1 5.2 4.3 4.1C4.1 5.5 4.9 6.3 5.6 6.3C5.3 4.4 5.7 2.2 6.4 0.8Z" />
        </svg>
      ))}
    </span>
  );
}

const CUISINE_GRADIENTS: Record<string, { bg: string; accent: string; emoji: string }> = {
  'South Indian': { bg: 'from-amber-100 via-orange-50 to-yellow-100', accent: '#D97706', emoji: '🥞' },
  'North Indian': { bg: 'from-orange-100 via-rose-50 to-amber-100', accent: '#EA580C', emoji: '🍛' },
  Biryani: { bg: 'from-yellow-100 via-amber-50 to-orange-100', accent: '#B45309', emoji: '🍲' },
  Chinese: { bg: 'from-rose-100 via-red-50 to-orange-100', accent: '#E11D48', emoji: '🥢' },
  Desserts: { bg: 'from-pink-100 via-fuchsia-50 to-rose-100', accent: '#DB2777', emoji: '🍮' },
  Healthy: { bg: 'from-emerald-100 via-teal-50 to-lime-100', accent: '#059669', emoji: '🥗' },
  'Street Food': { bg: 'from-violet-100 via-amber-50 to-orange-100', accent: '#7C3AED', emoji: '🌮' },
  Seafood: { bg: 'from-sky-100 via-cyan-50 to-blue-100', accent: '#0284C7', emoji: '🍤' },
};

export function CuisineArtwork({
  cuisine,
  size = 'md',
}: {
  cuisine: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const style = CUISINE_GRADIENTS[cuisine] ?? {
    bg: 'from-slate-100 to-orange-50',
    accent: '#FF5A1F',
    emoji: '🍽️',
  };
  const dims =
    size === 'sm' ? 'w-10 h-10 text-lg rounded-xl' : size === 'lg' ? 'w-16 h-16 text-3xl rounded-2xl' : 'w-12 h-12 text-2xl rounded-xl';

  return (
    <div
      className={`relative flex items-center justify-center bg-gradient-to-br ${style.bg} border border-white/80 shadow-inner shrink-0 overflow-hidden ${dims}`}
    >
      <svg className="absolute inset-0 w-full h-full opacity-25" viewBox="0 0 64 64">
        <circle cx="52" cy="14" r="16" fill={style.accent} />
        <circle cx="10" cy="54" r="14" fill={style.accent} />
      </svg>
      <span className="relative z-10 select-none" role="img" aria-label={cuisine}>
        {style.emoji}
      </span>
    </div>
  );
}

const STAGE_PROGRESS: Record<OrderStatus, number> = {
  PLACED: 0.08,
  ACCEPTED: 0.28,
  PREPARING: 0.52,
  OUT_FOR_DELIVERY: 0.78,
  DELIVERED: 1.0,
  CANCELLED: 0,
};

export function DeliveryRouteMapSvg({
  status,
  restaurantName,
  city,
  etaMinutes,
}: {
  status: OrderStatus;
  restaurantName: string;
  city: string;
  etaMinutes: number;
}) {
  const progress = STAGE_PROGRESS[status] ?? 0;
  const cancelled = status === 'CANCELLED';

  // Interpolated point along quadratic curve from (38, 84) -> control (160, 18) -> (282, 84)
  const t = progress;
  const p0 = { x: 38, y: 84 };
  const p1 = { x: 160, y: 18 };
  const p2 = { x: 282, y: 84 };
  const rx = (1 - t) * (1 - t) * p0.x + 2 * (1 - t) * t * p1.x + t * t * p2.x;
  const ry = (1 - t) * (1 - t) * p0.y + 2 * (1 - t) * t * p1.y + t * t * p2.y;

  return (
    <div className="relative rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 p-3 text-white overflow-hidden border border-slate-800 shadow-lg">
      {/* Subtle city grid lines */}
      <svg viewBox="0 0 320 118" className="w-full h-28">
        <defs>
          <linearGradient id="routeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#FF5A1F" />
            <stop offset="100%" stopColor="#10B981" />
          </linearGradient>
        </defs>
        {/* Grid */}
        <g stroke="rgba(255,255,255,0.06)" strokeWidth="1">
          <line x1="0" y1="28" x2="320" y2="28" />
          <line x1="0" y1="58" x2="320" y2="58" />
          <line x1="0" y1="88" x2="320" y2="88" />
          <line x1="64" y1="0" x2="64" y2="118" />
          <line x1="160" y1="0" x2="160" y2="118" />
          <line x1="256" y1="0" x2="256" y2="118" />
        </g>

        {/* Base Route Dashed */}
        <path
          d="M 38 84 Q 160 18 282 84"
          fill="none"
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="3"
          strokeDasharray="5 5"
        />

        {/* Active Animated Route */}
        {!cancelled && (
          <motion.path
            d="M 38 84 Q 160 18 282 84"
            fill="none"
            stroke="url(#routeGrad)"
            strokeWidth="3.5"
            strokeLinecap="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: progress }}
            transition={{ duration: 0.9, ease: 'easeOut' }}
          />
        )}

        {/* Restaurant Pin */}
        <g transform="translate(38, 84)">
          <circle r="10" fill="#FF5A1F" fillOpacity="0.22" />
          <circle r="5.5" fill="#FF5A1F" stroke="#FFF" strokeWidth="1.5" />
          <text x="0" y="20" textAnchor="middle" fill="#CBD5E1" fontSize="8.5" fontWeight="600">
            Kitchen
          </text>
        </g>

        {/* Home Pin */}
        <g transform="translate(282, 84)">
          {status === 'DELIVERED' && (
            <motion.circle
              r="14"
              fill="#10B981"
              initial={{ scale: 0.6, opacity: 0.7 }}
              animate={{ scale: 1.5, opacity: 0 }}
              transition={{ duration: 1.5, repeat: Infinity }}
            />
          )}
          <circle r="10" fill="#10B981" fillOpacity="0.22" />
          <circle r="5.5" fill="#10B981" stroke="#FFF" strokeWidth="1.5" />
          <text x="0" y="20" textAnchor="middle" fill="#CBD5E1" fontSize="8.5" fontWeight="600">
            You ({city})
          </text>
        </g>

        {/* Moving Rider Beacon */}
        {!cancelled && (
          <motion.g
            animate={{ x: rx, y: ry }}
            transition={{ duration: 0.85, ease: 'easeInOut' }}
          >
            <motion.circle
              r="13"
              fill="#FF9F1C"
              animate={{ scale: [0.8, 1.45, 0.8], opacity: [0.45, 0.05, 0.45] }}
              transition={{ duration: 1.6, repeat: Infinity }}
            />
            <circle r="7.5" fill="#FFFFFF" stroke="#FF5A1F" strokeWidth="2.5" />
            <circle r="2.5" fill="#FF5A1F" />
          </motion.g>
        )}
      </svg>

      <div className="flex items-center justify-between text-[11px] text-slate-300 mt-1 px-1">
        <span className="truncate font-medium max-w-[175px]">{restaurantName}</span>
        <span className="font-mono text-emerald-300 font-semibold">
          {cancelled ? 'Cancelled' : status === 'DELIVERED' ? 'Delivered ✓' : `ETA ~${etaMinutes} mins`}
        </span>
      </div>
    </div>
  );
}

export function VoiceWaveformSvg({
  active,
  size = 'sm',
  colorClass,
}: {
  active: boolean;
  size?: 'sm' | 'lg';
  colorClass?: string;
}) {
  const heights =
    size === 'lg'
      ? [0.4, 0.85, 0.55, 1, 0.7, 0.95, 0.45, 0.9, 0.65, 1, 0.5, 0.8]
      : [0.45, 0.85, 0.6, 1, 0.7, 0.95, 0.5, 0.8];
  const maxPx = size === 'lg' ? 28 : 16;
  const minPx = size === 'lg' ? 7 : 5;
  const barWidth = size === 'lg' ? 'w-[3.5px]' : 'w-[2.5px]';
  const containerH = size === 'lg' ? 'h-8 gap-[3.5px] px-1.5' : 'h-4 gap-[2.5px] px-1';
  const barColor = colorClass || (active ? 'bg-white' : 'bg-slate-400');

  return (
    <div className={`inline-flex items-center ${containerH}`}>
      {heights.map((h, idx) => (
        <motion.span
          key={idx}
          className={`${barWidth} rounded-full ${barColor}`}
          animate={
            active
              ? {
                  height: [
                    `${Math.round(h * minPx)}px`,
                    `${Math.round(h * maxPx)}px`,
                    `${Math.round(h * (minPx + 2))}px`,
                  ],
                }
              : { height: size === 'lg' ? '6px' : '4px' }
          }
          transition={{
            duration: 0.55,
            repeat: Infinity,
            delay: idx * 0.06,
            ease: 'easeInOut',
          }}
        />
      ))}
    </div>
  );
}

export function GuardrailShieldGraphic({ active = true }: { active?: boolean }) {
  return (
    <motion.div
      animate={active ? { scale: [1, 1.04, 1] } : {}}
      transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
      className="relative inline-flex items-center justify-center w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-600 border border-emerald-500/30"
    >
      <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2">
        <path
          d="M12 2.5L4.5 5.8V11.5C4.5 16.5 7.7 20.6 12 22C16.3 20.6 19.5 16.5 19.5 11.5V5.8L12 2.5Z"
          strokeLinejoin="round"
        />
        <motion.path
          d="M8.8 12.2L11 14.4L15.4 9.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.8 }}
        />
      </svg>
    </motion.div>
  );
}

export function RadialScoreRing({
  percentage,
  label,
  sublabel,
  color = '#FF5A1F',
}: {
  percentage: number;
  label: string;
  sublabel: string;
  color?: string;
}) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percentage));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div className="flex flex-col items-center">
      <div className="relative w-22 h-22 flex items-center justify-center">
        <svg viewBox="0 0 84 84" className="w-full h-full -rotate-90">
          <circle cx="42" cy="42" r={radius} fill="none" stroke="#E2E8F0" strokeWidth="7" />
          <motion.circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference }}
            animate={{ strokeDashoffset: offset }}
            transition={{ duration: 1.1, ease: 'easeOut' }}
          />
        </svg>
        <span className="absolute text-sm font-extrabold text-slate-900 font-mono">
          {Math.round(clamped)}%
        </span>
      </div>
      <div className="text-xs font-bold text-slate-800 mt-1.5 text-center">{label}</div>
      <div className="text-[11px] text-slate-500 text-center">{sublabel}</div>
    </div>
  );
}

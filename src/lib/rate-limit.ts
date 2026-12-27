interface RateEntry {
  timestamps: number[];
}

const globalForRateLimit = globalThis as unknown as {
  __twiggyRateLimitStore?: Map<string, RateEntry>;
};

const store =
  globalForRateLimit.__twiggyRateLimitStore ?? new Map<string, RateEntry>();
globalForRateLimit.__twiggyRateLimitStore = store;

export function resetRateLimiterForTests(): void {
  store.clear();
}

export function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'local';
}

export function checkRateLimit(opts: {
  key: string;
  max: number;
  windowMs: number;
  now?: number;
}): {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetInSeconds: number;
  headers: Record<string, string>;
} {
  const now = opts.now ?? Date.now();
  const cutoff = now - opts.windowMs;
  const entry = store.get(opts.key) ?? { timestamps: [] };
  const active = entry.timestamps.filter((t) => t > cutoff);

  const allowed = active.length < opts.max;
  if (allowed) {
    active.push(now);
  }
  store.set(opts.key, { timestamps: active });

  // Prevent unbounded growth on long-running servers
  if (store.size > 5000) {
    for (const [k, v] of store) {
      if (v.timestamps.every((t) => t <= cutoff)) {
        store.delete(k);
      }
    }
  }

  const remaining = Math.max(0, opts.max - active.length);
  const oldest = active[0] ?? now;
  const resetInSeconds = Math.max(1, Math.ceil((oldest + opts.windowMs - now) / 1000));

  const headers: Record<string, string> = {
    'X-RateLimit-Limit': String(opts.max),
    'X-RateLimit-Remaining': String(remaining),
    'X-RateLimit-Reset': String(resetInSeconds),
  };
  if (!allowed) {
    headers['Retry-After'] = String(resetInSeconds);
  }

  return {
    allowed,
    limit: opts.max,
    remaining,
    resetInSeconds,
    headers,
  };
}

/**
 * Reusable route guard returning a 429 JSON response when exceeded, or null when permitted.
 */
export function enforceRateLimit(
  req: Request,
  opts: {
    bucket: string;
    max: number;
    windowMs: number;
    userId?: string;
    suffix?: string;
  }
): Response | null {
  const identity = opts.userId ? `u:${opts.userId}` : `ip:${getClientIp(req)}`;
  const key = `${opts.bucket}:${identity}${opts.suffix ? `:${opts.suffix}` : ''}`;
  const result = checkRateLimit({ key, max: opts.max, windowMs: opts.windowMs });
  if (result.allowed) return null;

  return new Response(
    JSON.stringify({
      ok: false,
      error: 'RATE_LIMITED',
      message: `Too many requests — please wait ${result.resetInSeconds}s and try again.`,
      retry_after_seconds: result.resetInSeconds,
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        ...result.headers,
      },
    }
  );
}
